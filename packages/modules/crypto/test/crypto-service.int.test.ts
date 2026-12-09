// Integration test (needs Docker): S05-C1 CryptoService on the REAL stack — LocalStack KMS (R0 LLD §14.5
// `local`, §15.1 tooling) and PostgreSQL 16 with the §6.2.1 roles and migrations 0001..0006, the key
// inventory `control.tenant_keys` written as control_rw and read as platform_ro.
//
// Covers, at the CryptoService level:
//   LLD-R0-TEST-051 key hierarchy: per-tenant KEK-A / KEK-B; Class A only under KEK-A and Class B only
//     under KEK-B; decrypt with the wrong tenant context fails; Class C platform key.
//   LLD-R0-TEST-052 DEK cache limits honoured; KMS throttling → SDK retries, metric, 503 only after a
//     cache miss.
// NOT covered here: PV-01/PV-02 key creation by the provisioning saga (the fixture below creates keys
// the way §5.4.9.1 describes, as test setup only), the 7-day staging run, and real AWS KMS (D-4).
import { readFileSync } from 'node:fs';

import { CreateKeyCommand, KMS } from '@aws-sdk/client-kms';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { isProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { MeterProvider, MetricReader, type ResourceMetrics } from '@opentelemetry/sdk-metrics';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ALGORITHM_SUITE, CryptoError, CryptoService } from '../application/crypto-service.js';
import {
  classCAlias,
  KmsClassCKeyResolver,
  kmsClientProvider,
  KMS_REQUESTS_TOTAL,
  KMS_THROTTLED_TOTAL,
} from '../infrastructure/kms-aws.js';
import { PlatformRoTenantKeySource } from '../infrastructure/platform-ro-tenant-key-source.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
// LocalStack 4.9.2 (community image, KMS needs no auth token), pinned by digest.
const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REGION = 'ap-south-1';
const DR_REGION = 'ap-south-2';
const ENV = 'test';
const CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' }; // LocalStack only

class CollectingReader extends MetricReader {
  protected async onShutdown(): Promise<void> {}
  protected async onForceFlush(): Promise<void> {}
}

const ctx = (tenantId: string): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'USER', id: 'u1' },
    source: 'JWT',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'RESOLVED';
  } catch (e) {
    if (e instanceof CryptoError) return `CryptoError:${e.reason}`;
    if (isProblemError(e)) return `${e.code}:${e.status}`;
    return `${(e as Error).name}`;
  }
}

/**
 * Reads the encrypted data keys of an ESDK message format version 2 header (public AWS ESDK message
 * format): version(1) suite(2) messageId(32) aadLen(2) aad edkCount(2) {providerIdLen(2) providerId
 * providerInfoLen(2) providerInfo edkLen(2) edk}... The KMS keyring stores the wrapping key ARN as
 * providerInfo. Test helper only.
 */
function edkKeyArns(message: Buffer): string[] {
  let o = 1 + 2 + 32;
  const aadLen = message.readUInt16BE(o);
  o += 2 + aadLen;
  const count = message.readUInt16BE(o);
  o += 2;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const idLen = message.readUInt16BE(o);
    const providerId = message.subarray(o + 2, o + 2 + idLen).toString('utf8');
    o += 2 + idLen;
    const infoLen = message.readUInt16BE(o);
    const info = message.subarray(o + 2, o + 2 + infoLen).toString('utf8');
    o += 2 + infoLen;
    o += 2 + message.readUInt16BE(o);
    expect(providerId).toBe('aws-kms');
    out.push(info);
  }
  return out;
}

describe('S05-C1 CryptoService on LocalStack KMS + control.tenant_keys (platform_ro)', () => {
  let postgres: StartedPostgreSqlContainer;
  let localstack: StartedTestContainer;
  let endpoint: string;
  let directUrl: (role: (typeof ROLES)[number]) => string;
  let platformRo: pg.Pool;
  let controlRw: pg.Pool;
  let admin: KMS;
  let reader: CollectingReader;
  let provider: ReturnType<typeof kmsClientProvider>;
  let svc: CryptoService;
  const T1 = uuidv7();
  const T2 = uuidv7();
  const T3 = uuidv7(); // registered, never provisioned
  const keys: Record<string, string> = {};

  async function createKek(tenantId: string, cls: 'a' | 'b'): Promise<string> {
    // Fixture only (not PV-01): multi-Region symmetric key, replica in ap-south-2 (ADR-010), alias,
    // automatic rotation, tags tenant_id / class / env (§5.2.2 PV-01, §5.4.9.1 KMS lifecycle table).
    const out = await admin.send(
      new CreateKeyCommand({
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeySpec: 'SYMMETRIC_DEFAULT',
        Origin: 'AWS_KMS',
        MultiRegion: true,
        Tags: [
          { TagKey: 'tenant_id', TagValue: tenantId },
          { TagKey: 'class', TagValue: cls.toUpperCase() },
          { TagKey: 'env', TagValue: ENV },
        ],
      }),
    );
    const arn = out.KeyMetadata!.Arn!;
    await admin.replicateKey({ KeyId: arn, ReplicaRegion: DR_REGION });
    await admin.createAlias({
      AliasName: `alias/ems/${ENV}/t/${tenantId}/kek-${cls}`,
      TargetKeyId: arn,
    });
    await admin.enableKeyRotation({ KeyId: arn });
    return arn;
  }

  async function addKeyRow(
    tenantId: string,
    purpose: string,
    version: number,
    arn: string,
    status = 'ACTIVE',
  ) {
    await controlRw.query(
      `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn, status) VALUES ($1,$2,$3,$4,$5)`,
      [tenantId, purpose, version, arn, status],
    );
  }

  async function sums(name: string) {
    const { resourceMetrics } = await reader.collect();
    const out: Record<string, number> = {};
    for (const sm of (resourceMetrics as ResourceMetrics).scopeMetrics)
      for (const m of sm.metrics)
        if (m.descriptor.name === name)
          for (const p of m.dataPoints)
            out[Object.values(p.attributes).join('/') || 'total'] = Number(p.value);
    return out;
  }

  function service(overrides: Partial<ConstructorParameters<typeof CryptoService>[0]> = {}) {
    return new CryptoService({
      keys: new PlatformRoTenantKeySource(platformRo),
      classC: new KmsClassCKeyResolver(provider(REGION), ENV),
      kms: provider,
      ...overrides,
    });
  }

  beforeAll(async () => {
    [postgres, localstack] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new GenericContainer(LOCALSTACK_IMAGE)
        .withEnvironment({ SERVICES: 'kms' })
        .withExposedPorts(4566)
        .withWaitStrategy(Wait.forLogMessage('Ready.'))
        .start(),
    ]);
    endpoint = `http://${localstack.getHost()}:${localstack.getMappedPort(4566)}`;

    const passwords = Object.fromEntries(ROLES.map((r) => [r, uuidv7().replace(/-/g, '')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
    } finally {
      await su.end();
    }
    const host = postgres.getHost();
    const port = postgres.getPort();
    const db = postgres.getDatabase();
    directUrl = (role) => `postgres://${role}:${passwords[role]}@${host}:${port}/${db}`;
    await migrateUp(directUrl('migrator'));
    platformRo = new pg.Pool({ connectionString: directUrl('platform_ro'), max: 4 });
    controlRw = new pg.Pool({ connectionString: directUrl('control_rw'), max: 2 });
    for (const [id, slug] of [
      [T1, 'tenant-one'],
      [T2, 'tenant-two'],
      [T3, 'tenant-three'],
    ] as const)
      await controlRw.query(
        `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,$2,$2)`,
        [id, slug],
      );

    admin = new KMS({ region: REGION, endpoint, credentials: CREDENTIALS });
    for (const t of [T1, T2]) {
      keys[`${t}:A`] = await createKek(t, 'a');
      keys[`${t}:B`] = await createKek(t, 'b');
      await addKeyRow(t, 'KEK_A', 1, keys[`${t}:A`]!);
      await addKeyRow(t, 'KEK_B', 1, keys[`${t}:B`]!);
    }
    const c = await admin.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
    keys.C = c.KeyMetadata!.Arn!;
    await admin.createAlias({ AliasName: classCAlias(ENV), TargetKeyId: keys.C });

    reader = new CollectingReader();
    const meterProvider = new MeterProvider({ readers: [reader] });
    provider = kmsClientProvider({
      region: REGION,
      endpoint,
      credentials: CREDENTIALS,
      meter: meterProvider.getMeter('test'),
    });
    svc = service();
  });

  afterAll(async () => {
    admin?.destroy();
    await platformRo?.end();
    await controlRw?.end();
    await Promise.all([postgres?.stop(), localstack?.stop()]);
  });

  it('the fixture keys are multi-Region keys with a replica in ap-south-2 (ADR-010)', async () => {
    const d = await admin.describeKey({ KeyId: keys[`${T1}:A`]! });
    expect(d.KeyMetadata?.MultiRegion).toBe(true);
    expect(d.KeyMetadata?.MultiRegionConfiguration?.PrimaryKey?.Region).toBe(REGION);
    expect(d.KeyMetadata?.MultiRegionConfiguration?.ReplicaKeys?.map((k) => k.Region)).toEqual([
      DR_REGION,
    ]);
  });

  it('LLD-R0-TEST-051 key hierarchy: A under the tenant KEK-A, B under KEK-B, C under the platform key; round trips', async () => {
    const plain = Buffer.from('ABCDE1234F', 'utf8');
    for (const [cls, keyFor] of [
      ['A', (t: string) => keys[`${t}:A`]],
      ['B', (t: string) => keys[`${t}:B`]],
      ['C', () => keys.C],
    ] as const)
      for (const t of [T1, T2]) {
        const msg = await svc.encryptField(ctx(t), cls, 'person_pii.value_enc', plain);
        expect(msg.includes(plain)).toBe(false);
        expect(msg[0]).toBe(0x02); // ESDK message format version 2
        expect(msg.readUInt16BE(1)).toBe(ALGORITHM_SUITE);
        expect(edkKeyArns(msg)).toEqual([keyFor(t)]);
        expect(
          (await svc.decryptField(ctx(t), cls, 'person_pii.value_enc', msg)).toString('utf8'),
        ).toBe('ABCDE1234F');
      }
  });

  it('LLD-R0-TEST-051 decrypt with the wrong tenant context fails; class and purpose are bound too', async () => {
    const msgA = await svc.encryptField(
      ctx(T1),
      'A',
      'person_pii.value_enc',
      Buffer.from('secret-a'),
    );
    const msgB = await svc.encryptField(
      ctx(T1),
      'B',
      'person_pii.value_enc',
      Buffer.from('secret-b'),
    );
    const msgC = await svc.encryptField(ctx(T1), 'C', 'object', Buffer.from('secret-c'));
    expect({
      otherTenantA: await refusal(svc.decryptField(ctx(T2), 'A', 'person_pii.value_enc', msgA)),
      otherTenantB: await refusal(svc.decryptField(ctx(T2), 'B', 'person_pii.value_enc', msgB)),
      // Class C uses one platform key, so only the bound context separates tenants.
      otherTenantC: await refusal(svc.decryptField(ctx(T2), 'C', 'object', msgC)),
      unprovisionedTenant: await refusal(
        svc.decryptField(ctx(T3), 'A', 'person_pii.value_enc', msgA),
      ),
      aReadAsB: await refusal(svc.decryptField(ctx(T1), 'B', 'person_pii.value_enc', msgA)),
      bReadAsA: await refusal(svc.decryptField(ctx(T1), 'A', 'person_pii.value_enc', msgB)),
      otherPurpose: await refusal(svc.decryptField(ctx(T1), 'A', 'user_accounts.email_enc', msgA)),
    }).toEqual({
      otherTenantA: 'CryptoError:DECRYPT_FAILED',
      otherTenantB: 'CryptoError:DECRYPT_FAILED',
      otherTenantC: 'CryptoError:CONTEXT_MISMATCH',
      unprovisionedTenant: 'CryptoError:KEY_NOT_PROVISIONED',
      aReadAsB: 'CryptoError:DECRYPT_FAILED',
      bReadAsA: 'CryptoError:DECRYPT_FAILED',
      otherPurpose: 'CryptoError:CONTEXT_MISMATCH',
    });
    expect(await refusal(svc.encryptField(ctx(T3), 'B', 'object', Buffer.from('x')))).toBe(
      'CryptoError:KEY_NOT_PROVISIONED',
    );
  });

  it('refuses tampered, truncated and foreign ciphertext without returning plaintext', async () => {
    const msg = await svc.encryptField(ctx(T1), 'A', 'object', Buffer.from('integrity'));
    const flipped = Buffer.from(msg);
    const at = flipped.length - 120; // inside the body / signature region
    flipped[at] = (flipped[at] ?? 0) ^ 0x01;
    expect(await refusal(svc.decryptField(ctx(T1), 'A', 'object', flipped))).toBe(
      'CryptoError:DECRYPT_FAILED',
    );
    expect(
      await refusal(svc.decryptField(ctx(T1), 'A', 'object', msg.subarray(0, msg.length - 10))),
    ).toBe('CryptoError:DECRYPT_FAILED');
    expect(
      await refusal(svc.decryptField(ctx(T1), 'A', 'object', Buffer.from('not an esdk message'))),
    ).toBe('CryptoError:DECRYPT_FAILED');
    expect(await refusal(svc.decryptField(ctx(T1), 'A', 'object', Buffer.alloc(0)))).toBe(
      'CryptoError:DECRYPT_FAILED',
    );
  });

  it('KEK rotation by key_version: DECRYPT_ONLY keeps old data readable; SCHEDULED_DELETION refuses it', async () => {
    const T = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'rot-tenant','R')`,
      [T],
    );
    const v1 = await createKek(T, 'a');
    await addKeyRow(T, 'KEK_A', 1, v1);
    const s = service(); // fresh caches
    const old = await s.encryptField(ctx(T), 'A', 'object', Buffer.from('v1-data'));

    // Replacement KMS key (fixture only; §5.4.9.1 step 4: not designed in R0 beyond the key_version row).
    const v2 = (await admin.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true }))
      .KeyMetadata!.Arn!;
    await controlRw.query(
      `UPDATE control.tenant_keys SET status = 'DECRYPT_ONLY' WHERE tenant_id = $1 AND purpose = 'KEK_A' AND key_version = 1`,
      [T],
    );
    await addKeyRow(T, 'KEK_A', 2, v2);
    const s2 = service();
    const fresh = await s2.encryptField(ctx(T), 'A', 'object', Buffer.from('v2-data'));
    expect(edkKeyArns(fresh)).toEqual([v2]);
    expect((await s2.decryptField(ctx(T), 'A', 'object', old)).toString()).toBe('v1-data');
    expect((await s2.decryptField(ctx(T), 'A', 'object', fresh)).toString()).toBe('v2-data');

    await controlRw.query(
      `UPDATE control.tenant_keys SET status = 'SCHEDULED_DELETION' WHERE tenant_id = $1 AND key_version = 1`,
      [T],
    );
    expect(await refusal(service().decryptField(ctx(T), 'A', 'object', old))).toBe(
      'CryptoError:DECRYPT_FAILED',
    );
  });

  it('LLD-R0-TEST-052 DEK cache limits honoured (data keys reused, then renewed at the message limit)', async () => {
    const gdk = async () => (await sums(KMS_REQUESTS_TOTAL))['GenerateDataKey/ok'] ?? 0;
    const s = service({ dekCacheLimits: { maxMessagesEncrypted: 5 } });
    const before = await gdk();
    for (let i = 0; i < 12; i++)
      await s.encryptField(ctx(T1), 'B', 'org_units.note_enc', Buffer.from(`m${i}`));
    // 12 messages with a 5-message limit → data keys for messages 1, 6, 11.
    expect((await gdk()) - before).toBe(3);

    const d = service(); // §5.4.9 defaults: one data key serves many messages
    const before2 = await gdk();
    for (let i = 0; i < 25; i++)
      await d.encryptField(ctx(T1), 'B', 'org_units.code_enc', Buffer.from(`m${i}`));
    expect((await gdk()) - before2).toBe(1);
  });

  it('LLD-R0-TEST-052 KMS throttling: SDK retries, metric, cached data keys keep working, 503 only after a cache miss', async () => {
    const s = service();
    // Warm the cache for one context.
    await s.encryptField(ctx(T2), 'A', 'person_pii.value_enc', Buffer.from('warm'));
    const throttledBefore = (await sums(KMS_THROTTLED_TOTAL)).total ?? 0;
    const client = provider(REGION);
    let attempts = 0;
    client.middlewareStack.add(
      (next, context) => async (args) => {
        if (context.commandName === 'GenerateDataKeyCommand') {
          attempts++;
          throw Object.assign(new Error('Rate exceeded'), {
            name: 'ThrottlingException',
            $fault: 'client',
            $metadata: { httpStatusCode: 400 },
          });
        }
        return next(args);
      },
      { step: 'deserialize', name: 'testThrottle' },
    );
    try {
      // Cached data key: no KMS call, succeeds while KMS is throttling.
      const cached = await s.encryptField(
        ctx(T2),
        'A',
        'person_pii.value_enc',
        Buffer.from('still ok'),
      );
      expect(attempts).toBe(0);
      expect((await s.decryptField(ctx(T2), 'A', 'person_pii.value_enc', cached)).toString()).toBe(
        'still ok',
      );
      // Cache miss (new context) → needs a new data key → retried by the SDK, then 503.
      expect(
        await refusal(s.encryptField(ctx(T2), 'A', 'person_pii.other_enc', Buffer.from('x'))),
      ).toBe('CRYPTO_UNAVAILABLE:503');
      expect(attempts).toBe(3); // standard retry mode, 3 attempts (§11.5)
      expect(((await sums(KMS_THROTTLED_TOTAL)).total ?? 0) - throttledBefore).toBe(1);
      expect((await sums(KMS_REQUESTS_TOTAL))['GenerateDataKey/throttled']).toBeGreaterThanOrEqual(
        1,
      );
    } finally {
      client.middlewareStack.remove('testThrottle');
    }
    // Recovered: new data keys are issued again.
    expect(
      await refusal(s.encryptField(ctx(T2), 'A', 'person_pii.other_enc', Buffer.from('x'))),
    ).toBe('RESOLVED');
  });

  it('KMS unreachable → 503 CRYPTO_UNAVAILABLE (fails closed, nothing returned)', async () => {
    const down = kmsClientProvider({
      region: REGION,
      endpoint: 'http://127.0.0.1:9',
      credentials: CREDENTIALS,
    });
    const s = service({ kms: down, classC: { arn: () => Promise.resolve(keys.C!) } });
    expect(await refusal(s.encryptField(ctx(T1), 'A', 'object', Buffer.from('x')))).toBe(
      'CRYPTO_UNAVAILABLE:503',
    );
    expect(await refusal(s.encryptField(ctx(T1), 'C', 'object', Buffer.from('x')))).toBe(
      'CRYPTO_UNAVAILABLE:503',
    );
  });
});

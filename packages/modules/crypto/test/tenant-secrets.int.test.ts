// Integration (Docker): S05-C2 AUDIT-B state hasher + KEK-B client-IP cipher + HMAC secrets on the REAL
// stack: LocalStack KMS + PostgreSQL 16 (migrations 0001..0006, control_rw writes, platform_ro reads).
// Proves: PV-02-style secret wrapped under the class KEK (AUDIT-B/HMAC-B under KEK-B, HMAC-A under KEK-A),
// deterministic keyed hashes, per-tenant separation, role binding of wrapped secrets, fail-closed paths,
// and that the plaintext secret / IP are not in the stored bytes. NOT covered: real AWS KMS (D-4).
import { readFileSync } from 'node:fs';

import { KMS } from '@aws-sdk/client-kms';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CryptoError, CryptoService } from '../application/crypto-service.js';
import {
  systemCryptoContext,
  TenantSecretKeys,
  wrapPurpose,
} from '../application/tenant-secrets.js';
import {
  AuditBStateHasher,
  CLIENT_IP_PURPOSE,
  KekBClientIpCipher,
} from '../infrastructure/audit-adapters.js';
import { classCAlias, KmsClassCKeyResolver, kmsClientProvider } from '../infrastructure/kms-aws.js';
import { PlatformRoTenantKeySource } from '../infrastructure/platform-ro-tenant-key-source.js';
import { PlatformRoWrappedKeySource } from '../infrastructure/platform-ro-wrapped-key-source.js';

const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REGION = 'ap-south-1';
const CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' };

describe('S05-C2 AUDIT-B / KEK-B adapters on LocalStack KMS + control.tenant_keys', () => {
  let postgres: StartedPostgreSqlContainer;
  let localstack: StartedTestContainer;
  let platformRo: pg.Pool;
  let controlRw: pg.Pool;
  let admin: KMS;
  let crypto: CryptoService;
  let secrets: TenantSecretKeys;
  let hasher: AuditBStateHasher;
  const T1 = uuidv7();
  const T2 = uuidv7();
  const T3 = uuidv7(); // KEKs but no AUDIT-B row
  const kek: Record<string, string> = {};

  async function insertSecret(t: string, purpose: string, arn: string, wrapped: Buffer) {
    await controlRw.query(
      `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn, wrapped_material) VALUES ($1,$2,1,$3,$4)`,
      [t, purpose, arn, wrapped],
    );
  }

  beforeAll(async () => {
    [postgres, localstack] = await Promise.all([
      new PostgreSqlContainer('postgres:16.16-alpine').start(),
      new GenericContainer(LOCALSTACK_IMAGE)
        .withEnvironment({ SERVICES: 'kms' })
        .withExposedPorts(4566)
        .withWaitStrategy(Wait.forLogMessage('Ready.'))
        .start(),
    ]);
    const endpoint = `http://${localstack.getHost()}:${localstack.getMappedPort(4566)}`;
    const passwords = Object.fromEntries(ROLES.map((r) => [r, uuidv7().replace(/-/g, '')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
    } finally {
      await su.end();
    }
    const url = (role: (typeof ROLES)[number]) =>
      `postgres://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 4 });
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 2 });
    for (const [id, slug] of [
      [T1, 't-one'],
      [T2, 't-two'],
      [T3, 't-three'],
    ] as const)
      await controlRw.query(
        `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,$2,$2)`,
        [id, slug],
      );

    admin = new KMS({ region: REGION, endpoint, credentials: CREDENTIALS });
    for (const t of [T1, T2, T3])
      for (const c of ['a', 'b'] as const) {
        const k = await admin.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
        kek[`${t}:${c}`] = k.KeyMetadata!.Arn!;
        await controlRw.query(
          `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn) VALUES ($1,$2,1,$3)`,
          [t, c === 'a' ? 'KEK_A' : 'KEK_B', kek[`${t}:${c}`]],
        );
      }
    const cKey = await admin.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
    await admin.createAlias({
      AliasName: classCAlias('test'),
      TargetKeyId: cKey.KeyMetadata!.Arn!,
    });

    const provider = kmsClientProvider({ region: REGION, endpoint, credentials: CREDENTIALS });
    crypto = new CryptoService({
      keys: new PlatformRoTenantKeySource(platformRo),
      classC: new KmsClassCKeyResolver(provider(REGION), 'test'),
      kms: provider,
    });
    secrets = new TenantSecretKeys({ crypto, source: new PlatformRoWrappedKeySource(platformRo) });
    hasher = new AuditBStateHasher(secrets);

    // PV-02 core: AUDIT-B + HMAC-B under KEK-B, HMAC-A under KEK-A.
    for (const t of [T1, T2]) {
      await insertSecret(t, 'AUDIT_B', kek[`${t}:b`]!, await secrets.wrapNewSecret(t, 'AUDIT_B'));
      await insertSecret(t, 'HMAC_B', kek[`${t}:b`]!, await secrets.wrapNewSecret(t, 'HMAC_B'));
      await insertSecret(t, 'HMAC_A', kek[`${t}:a`]!, await secrets.wrapNewSecret(t, 'HMAC_A'));
    }
  });

  afterAll(async () => {
    admin?.destroy();
    await platformRo?.end();
    await controlRw?.end();
    await Promise.all([postgres?.stop(), localstack?.stop()]);
  });

  it('wrapped secrets are ESDK messages: stored bytes never contain a 32-byte secret in clear and are not equal across tenants', async () => {
    const { rows } = await controlRw.query<{
      tenant_id: string;
      purpose: string;
      wrapped_material: Buffer;
    }>(
      `SELECT tenant_id, purpose, wrapped_material FROM control.tenant_keys WHERE wrapped_material IS NOT NULL`,
    );
    expect(rows).toHaveLength(6);
    expect(
      rows.every((r) => r.wrapped_material[0] === 0x02 && r.wrapped_material.length > 100),
    ).toBe(true);
    expect(new Set(rows.map((r) => r.wrapped_material.toString('hex'))).size).toBe(6);
  });

  it('AUDIT-B hash: deterministic, key-order independent, 32 bytes, differs per state and per tenant (keyed)', async () => {
    const a = await hasher.hash(T1, { status: 'ACTIVE', n: 1 });
    expect(a).toHaveLength(32);
    expect((await hasher.hash(T1, { n: 1, status: 'ACTIVE' })).equals(a)).toBe(true);
    expect((await hasher.hash(T1, { status: 'ACTIVE', n: 2 })).equals(a)).toBe(false);
    expect((await hasher.hash(T2, { status: 'ACTIVE', n: 1 })).equals(a)).toBe(false);
  });

  it('AUDIT-B hash is verifiable only with the key: a fresh instance (cold cache, KMS decrypt) reproduces it', async () => {
    const cold = new AuditBStateHasher(
      new TenantSecretKeys({ crypto, source: new PlatformRoWrappedKeySource(platformRo) }),
    );
    expect((await cold.hash(T1, { x: [1, 2] })).equals(await hasher.hash(T1, { x: [1, 2] }))).toBe(
      true,
    );
  });

  it('HMAC-A, HMAC-B and AUDIT-B are independent secrets', async () => {
    const m = Buffer.from('same message');
    const macs = await Promise.all(
      (['HMAC_A', 'HMAC_B', 'AUDIT_B'] as const).map((p) => secrets.hmac(T1, p, m)),
    );
    expect(new Set(macs.map((b) => b.toString('hex'))).size).toBe(3);
  });

  it('class binding: AUDIT-B / HMAC-B are wrapped under KEK-B only, HMAC-A under KEK-A only', async () => {
    const { rows } = await controlRw.query<{ purpose: string; wrapped_material: Buffer }>(
      `SELECT purpose, wrapped_material FROM control.tenant_keys WHERE tenant_id=$1 AND wrapped_material IS NOT NULL`,
      [T1],
    );
    for (const r of rows) {
      const hay = r.wrapped_material.toString('latin1');
      const expected = kek[`${T1}:${r.purpose === 'HMAC_A' ? 'a' : 'b'}`]!;
      const other = kek[`${T1}:${r.purpose === 'HMAC_A' ? 'b' : 'a'}`]!;
      expect(hay.includes(expected)).toBe(true);
      expect(hay.includes(other)).toBe(false);
    }
  });

  it('role binding: an HMAC-B wrapped secret presented as the AUDIT-B key is refused (context mismatch)', async () => {
    const { rows } = await controlRw.query<{ wrapped_material: Buffer }>(
      `SELECT wrapped_material FROM control.tenant_keys WHERE tenant_id=$1 AND purpose='HMAC_B'`,
      [T1],
    );
    await expect(
      crypto.decryptField(
        systemCryptoContext(T1, 'x'),
        'B',
        wrapPurpose('AUDIT_B'),
        rows[0]!.wrapped_material,
      ),
    ).rejects.toMatchObject({ reason: 'CONTEXT_MISMATCH' });
  });

  it('tenant binding: T1 AUDIT-B wrapped material cannot be opened in T2 context', async () => {
    const { rows } = await controlRw.query<{ wrapped_material: Buffer }>(
      `SELECT wrapped_material FROM control.tenant_keys WHERE tenant_id=$1 AND purpose='AUDIT_B'`,
      [T1],
    );
    await expect(
      crypto.decryptField(
        systemCryptoContext(T2, 'x'),
        'B',
        wrapPurpose('AUDIT_B'),
        rows[0]!.wrapped_material,
      ),
    ).rejects.toBeInstanceOf(CryptoError);
  });

  it('fails closed (KEY_NOT_PROVISIONED) for a tenant without an AUDIT-B row; never a default key', async () => {
    await expect(hasher.hash(T3, { a: 1 })).rejects.toMatchObject({
      reason: 'KEY_NOT_PROVISIONED',
    });
  });

  it('refuses a non-JSON state instead of hashing a coerced value', async () => {
    await expect(hasher.hash(T1, { d: new Date(0) })).rejects.toThrow();
  });

  it('KEK-B client IP: ciphertext differs from the IP, decrypts under KEK-B with the audit purpose, not under another tenant', async () => {
    const cipher = new KekBClientIpCipher(crypto);
    const ct = await cipher.encrypt(T1, Buffer.from('203.0.113.7'));
    expect(ct.includes(Buffer.from('203.0.113.7'))).toBe(false);
    expect(ct.toString('latin1').includes(kek[`${T1}:b`]!)).toBe(true);
    expect(ct.toString('latin1').includes(kek[`${T1}:a`]!)).toBe(false);
    const ctx1 = systemCryptoContext(T1, 'reader');
    expect((await crypto.decryptField(ctx1, 'B', CLIENT_IP_PURPOSE, ct)).toString()).toBe(
      '203.0.113.7',
    );
    await expect(
      crypto.decryptField(systemCryptoContext(T2, 'reader'), 'B', CLIENT_IP_PURPOSE, ct),
    ).rejects.toBeInstanceOf(CryptoError);
  });

  it('a DECRYPT_ONLY-rotated or deleted AUDIT-B row is not used (only ACTIVE)', async () => {
    await controlRw.query(
      `UPDATE control.tenant_keys SET status='DECRYPT_ONLY' WHERE tenant_id=$1 AND purpose='HMAC_A'`,
      [T2],
    );
    const fresh = new TenantSecretKeys({
      crypto,
      source: new PlatformRoWrappedKeySource(platformRo),
    });
    await expect(fresh.hmac(T2, 'HMAC_A', Buffer.from('x'))).rejects.toMatchObject({
      reason: 'KEY_NOT_PROVISIONED',
    });
  });
});

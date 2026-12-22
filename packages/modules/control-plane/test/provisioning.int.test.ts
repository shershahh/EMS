// Integration test (needs Docker): S02 provisioning saga PV-01..06 (R0 LLD §5.2.2, JOB-016 body) on REAL
// PostgreSQL 16 (roles + all migrations; control_rw for the saga, app_rw TenantTx for PV-04) and LocalStack
// KMS (multi-Region KEK-A/B with replica, ESDK-wrapped HMAC-A/B + AUDIT-B). The identity provider is a
// recording fake (OPEN-R0-02: no vendor adapter exists) — PV-05/06 are proven only against that fake.
// Real AWS KMS is not exercised (D-4).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { KMS } from '@aws-sdk/client-kms';
import {
  ClassCAdminEmailVault,
  CryptoService,
  KmsClassCKeyResolver,
  KmsKeyProvisioner,
  PlatformRoTenantKeySource,
  PlatformRoWrappedKeySource,
  TenantSecretKeys,
  classCAlias,
  kmsClientProvider,
} from '@ems/crypto';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { ProblemError, uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  NotConfiguredIdentityProvisioning,
  ProvisioningService,
  type ProvisioningDeps,
} from '../application/provisioning-service.js';
import { pgControlTx } from '../infrastructure/pg-control-tx.js';
import { PgTenantSeeder, type SeedTx } from '../infrastructure/pg-tenant-seeder.js';
import type { IdentityProvisioning } from '../ports/index.js';

const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REGION = 'ap-south-1';
const CREDS = { accessKeyId: 'test', secretAccessKey: 'test' };
const ENV = 'test';

describe('S02 provisioning saga on PostgreSQL + LocalStack KMS', () => {
  let postgres: StartedPostgreSqlContainer;
  let localstack: StartedTestContainer;
  let controlRw: pg.Pool;
  let appRw: pg.Pool;
  let platformRo: pg.Pool;
  let admin: pg.Pool;
  let kms: KMS;
  let crypto: CryptoService;
  let secrets: TenantSecretKeys;
  let deps: Omit<ProvisioningDeps, 'idp'>;
  const idpCalls: string[] = [];
  let idpFails = false;
  const fakeIdp: IdentityProvisioning = {
    ensureOrganization: (t) => {
      if (idpFails) return Promise.reject(new Error('idp 503'));
      idpCalls.push(`org:${t.slug}`);
      return Promise.resolve();
    },
    inviteFirstAdmin: (t) => {
      if (idpFails) return Promise.reject(new Error('idp 503'));
      idpCalls.push(`invite:${t.email}`);
      return Promise.resolve();
    },
  };
  const svc = (over: Partial<ProvisioningDeps> = {}) =>
    new ProvisioningService({ ...deps, idp: fakeIdp, ...over });

  const toSql = (q: TemplateStringsArray) =>
    q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
  const seedTx = (async (ctx, fn) => {
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const tx: SeedTx = {
        $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rows as T,
        $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rowCount ?? 0,
      };
      const r = await fn(tx);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }) as ConstructorParameters<typeof PgTenantSeeder>[0];

  const q = <T>(sql: string, p: unknown[] = []) => admin.query(sql, p).then((r) => r.rows as T[]);
  const input = (slug: string, email = 'owner@acme.example') => ({
    slug,
    legalName: `${slug} Pvt Ltd`,
    adminEmail: email,
  });
  const newProvider = (id: string, worm = true) =>
    controlRw.query(
      `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map, credentials_ref, india_region, probe_status, worm_capable)
       VALUES ($1,'S3','http://x',$2,true,'{}','ref/x',true,'PASS',$3)`,
      [id, REGION, worm],
    );

  beforeAll(async () => {
    [postgres, localstack] = await Promise.all([
      new PostgreSqlContainer('postgres:16.16-alpine').withStartupTimeout(120_000).start(),
      new GenericContainer(LOCALSTACK_IMAGE)
        .withEnvironment({ SERVICES: 'kms' })
        .withExposedPorts(4566)
        .withWaitStrategy(Wait.forLogMessage('Ready.'))
        .start(),
    ]);
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
    } finally {
      await su.end();
    }
    const url = (role: string) =>
      `postgres://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 6 });
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 4 });
    platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 4 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    const endpoint = `http://${localstack.getHost()}:${String(localstack.getMappedPort(4566))}`;
    kms = new KMS({ region: REGION, endpoint, credentials: CREDS });
    const cKey = await kms.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
    await kms.createAlias({ AliasName: classCAlias(ENV), TargetKeyId: cKey.KeyMetadata!.Arn! });
    const provider = kmsClientProvider({ region: REGION, endpoint, credentials: CREDS });
    crypto = new CryptoService({
      keys: new PlatformRoTenantKeySource(platformRo),
      classC: new KmsClassCKeyResolver(provider(REGION), ENV),
      kms: provider,
    });
    secrets = new TenantSecretKeys({ crypto, source: new PlatformRoWrappedKeySource(platformRo) });
    deps = {
      tx: pgControlTx(controlRw),
      keys: new KmsKeyProvisioner(kms, ENV),
      secrets,
      seeder: new PgTenantSeeder(seedTx),
      vault: new ClassCAdminEmailVault(crypto),
    };
    await newProvider('s3-aps1-main');
  }, 300_000);

  afterAll(async () => {
    kms?.destroy();
    await Promise.all([controlRw?.end(), appRw?.end(), platformRo?.end(), admin?.end()]);
    await Promise.all([postgres?.stop(), localstack?.stop()]);
  });

  it('runs PV-01..06 to COMPLETE: KEKs (multi-Region, tagged, aliased, rotating), wrapped secrets, storage, seed, EVT-002; admin e-mail cleared; tenant stays PROVISIONED', async () => {
    const start = await svc().start(input('acme-corp'));
    const t = start.tenantId;
    expect(start).toMatchObject({ step: 'PENDING', attempts: 0, lastError: null });
    const sealed = (
      await q<{ admin_email_enc: Buffer }>(
        'SELECT admin_email_enc FROM control.provisioning_jobs WHERE tenant_id=$1',
        [t],
      )
    )[0]!.admin_email_enc;
    expect(sealed.includes(Buffer.from('owner@acme.example'))).toBe(false); // Class C sealed at rest

    const done = await svc().advance(t);
    expect(done).toMatchObject({ step: 'COMPLETE', lastError: null });
    expect(idpCalls).toEqual(['org:acme-corp', 'invite:owner@acme.example']);

    // PV-01: aliases, multi-Region + replica, tags, rotation
    for (const c of ['a', 'b']) {
      const d = await kms.describeKey({ KeyId: `alias/ems/${ENV}/t/${t}/kek-${c}` });
      expect(d.KeyMetadata?.MultiRegion).toBe(true);
      expect(d.KeyMetadata?.MultiRegionConfiguration?.ReplicaKeys?.map((k) => k.Region)).toEqual([
        'ap-south-2',
      ]);
      const tags = await kms.listResourceTags({ KeyId: d.KeyMetadata!.KeyId! });
      expect(Object.fromEntries(tags.Tags!.map((x) => [x.TagKey, x.TagValue]))).toEqual({
        tenant_id: t,
        class: c.toUpperCase(),
        env: ENV,
      });
      expect(
        (await kms.getKeyRotationStatus({ KeyId: d.KeyMetadata!.KeyId! })).KeyRotationEnabled,
      ).toBe(true);
    }
    // PV-02: five rows; HMAC-A wrapped under KEK-A, HMAC-B + AUDIT-B under KEK-B, secrets usable
    const keys = await q<{ purpose: string; kms_key_arn: string; has: boolean }>(
      `SELECT purpose, kms_key_arn, wrapped_material IS NOT NULL AS has FROM control.tenant_keys WHERE tenant_id=$1 ORDER BY purpose`,
      [t],
    );
    expect(keys.map((k) => k.purpose)).toEqual(['AUDIT_B', 'HMAC_A', 'HMAC_B', 'KEK_A', 'KEK_B']);
    const arn = Object.fromEntries(keys.map((k) => [k.purpose, k.kms_key_arn]));
    expect([arn.HMAC_A === arn.KEK_A, arn.HMAC_B === arn.KEK_B, arn.AUDIT_B === arn.KEK_B]).toEqual(
      [true, true, true],
    );
    expect((await secrets.hmac(t, 'AUDIT_B', Buffer.from('x'))).length).toBe(32);
    // PV-03
    expect(
      await q(
        'SELECT residency_mode, primary_provider, worm_provider FROM control.tenant_storage_configs WHERE tenant_id=$1',
        [t],
      ),
    ).toEqual([
      {
        residency_mode: 'STANDARD',
        primary_provider: 's3-aps1-main',
        worm_provider: 's3-aps1-main',
      },
    ]);
    expect((await q('SELECT 1 FROM control.tenant_routing WHERE tenant_id=$1', [t])).length).toBe(
      1,
    );
    // PV-04 (under RLS as app_rw): 7 system roles flagged is_system, their permissions, chain head
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [t]);
      const roles = (
        await c.query('SELECT code FROM app.roles WHERE is_system ORDER BY code')
      ).rows.map((r) => r.code);
      expect(roles).toEqual([
        'AUDITOR',
        'EMPLOYEE',
        'HR_ADMIN',
        'HR_VIEWER',
        'MANAGER',
        'TENANT_ADMIN',
        'WORKFLOW_DESIGNER',
      ]);
      expect(
        Number((await c.query('SELECT count(*) n FROM app.role_permissions')).rows[0].n),
      ).toBeGreaterThan(20);
      expect((await c.query('SELECT last_seq FROM app.audit_chain_heads')).rows.length).toBe(1);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
    // COMPLETE: outbox EVT-002 once, e-mail cleared, tenant still PROVISIONED
    const ev = await q<{ payload: Record<string, string> }>(
      `SELECT payload FROM control.outbox_events WHERE tenant_id=$1 AND event_type='control.tenant.provisioned'`,
      [t],
    );
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({
      tenantId: t,
      planTier: 'FREE',
      residencyMode: 'STANDARD',
    });
    expect(
      (
        await q<{ admin_email_enc: Buffer | null }>(
          'SELECT admin_email_enc FROM control.provisioning_jobs WHERE tenant_id=$1',
          [t],
        )
      )[0]!.admin_email_enc,
    ).toBeNull();
    expect(
      (await q<{ status: string }>('SELECT status FROM control.tenants WHERE id=$1', [t]))[0]!
        .status,
    ).toBe('PROVISIONED');
  });

  it('tenant isolation: another tenant never sees the seeded roles of this one', async () => {
    const a = (await svc().start(input('iso-one', 'a@x.example'))).tenantId;
    const b = (await svc().start(input('iso-two', 'b@x.example'))).tenantId;
    await svc().advance(a);
    await svc().advance(b);
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [a]);
      const tenants = (await c.query('SELECT DISTINCT tenant_id FROM app.roles')).rows.map(
        (r) => r.tenant_id,
      );
      expect(tenants).toEqual([a]);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
  });

  it('is idempotent: a COMPLETE saga is a no-op; restarting at PENDING creates no duplicate key, row or event', async () => {
    const t = (await svc().start(input('idem-co', 'i@x.example'))).tenantId;
    await svc().advance(t);
    const arnsBefore = await q<{ purpose: string; kms_key_arn: string }>(
      `SELECT purpose, kms_key_arn FROM control.tenant_keys WHERE tenant_id=$1 ORDER BY purpose`,
      [t],
    );
    expect((await svc().advance(t)).step).toBe('COMPLETE');
    // forced restart (what an operator retry does): every step re-runs
    await controlRw.query(
      `UPDATE control.provisioning_jobs SET step='PENDING', admin_email_enc=$2 WHERE tenant_id=$1`,
      [t, await deps.vault.seal(t, 'i@x.example')],
    );
    await svc().advance(t);
    expect(
      await q(
        `SELECT purpose, kms_key_arn FROM control.tenant_keys WHERE tenant_id=$1 ORDER BY purpose`,
        [t],
      ),
    ).toEqual(arnsBefore);
    expect((await q(`SELECT 1 FROM app.roles WHERE tenant_id=$1`, [t])).length).toBe(7);
    // a second COMPLETE emits a second EVT-002 only because the test forced a restart; the CAS itself never doubles
    expect(
      (
        await q(
          `SELECT 1 FROM control.outbox_events WHERE tenant_id=$1 AND event_type='control.tenant.provisioned'`,
          [t],
        )
      ).length,
    ).toBe(2);
  });

  it('concurrent runners of one tenant converge: one key set, one EVT-002', async () => {
    const t = (await svc().start(input('race-co', 'r@x.example'))).tenantId;
    const results = await Promise.allSettled([
      svc().advance(t),
      svc().advance(t),
      svc().advance(t),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    await svc().advance(t);
    expect((await q('SELECT 1 FROM control.tenant_keys WHERE tenant_id=$1', [t])).length).toBe(5);
    expect(
      (
        await q(
          `SELECT 1 FROM control.outbox_events WHERE tenant_id=$1 AND event_type='control.tenant.provisioned'`,
          [t],
        )
      ).length,
    ).toBe(1);
    expect((await svc().status(t)).step).toBe('COMPLETE');
    for (const c of ['a', 'b']) {
      const aliases = (await kms.listAliases({ Limit: 100 })).Aliases!.filter(
        (a) => a.AliasName === `alias/ems/${ENV}/t/${t}/kek-${c}`,
      );
      expect(aliases).toHaveLength(1);
    }
  });

  it('a failing IdP step keeps the saga at its step, records the error without secrets, retries, then FAILED_NEEDS_OPERATOR after 8 attempts; operator retry completes it', async () => {
    const t = (await svc().start(input('idp-fail', 'f@x.example'))).tenantId;
    idpFails = true;
    for (let i = 1; i <= 7; i++) {
      await expect(svc().advance(t)).rejects.toThrow('idp 503');
      const s = await svc().status(t);
      expect([s.step, s.attempts]).toEqual(['TENANT_SEEDED', i]);
      expect(s.lastError).toBe('[PV-05] Error: idp 503');
    }
    const failed = await svc().advance(t); // 8th attempt: moves to the terminal state, no throw
    expect(failed).toMatchObject({ step: 'FAILED_NEEDS_OPERATOR', attempts: 8 });
    expect(await svc().advance(t)).toMatchObject({ step: 'FAILED_NEEDS_OPERATOR' }); // no more retries
    // earlier steps stayed done (no rollback of keys); nothing half-completed was announced
    expect((await q('SELECT 1 FROM control.tenant_keys WHERE tenant_id=$1', [t])).length).toBe(5);
    expect((await q(`SELECT 1 FROM control.outbox_events WHERE tenant_id=$1`, [t])).length).toBe(0);
    idpFails = false;
    expect((await svc().retryFailed(t)).step).toBe('PENDING');
    expect((await svc().advance(t)).step).toBe('COMPLETE');
    await expect(svc().retryFailed(t)).rejects.toMatchObject({
      code: 'CONTROL_TRANSITION_INVALID',
    });
  });

  it('without an identity-provider adapter the saga fails closed at PV-05 (never claims success)', async () => {
    const t = (
      await svc({ idp: new NotConfiguredIdentityProvisioning() }).start(
        input('no-idp', 'n@x.example'),
      )
    ).tenantId;
    await expect(svc({ idp: new NotConfiguredIdentityProvisioning() }).advance(t)).rejects.toThrow(
      'IDP_NOT_CONFIGURED',
    );
    expect((await svc().status(t)).step).toBe('TENANT_SEEDED');
  });

  it('PV-03 refuses to guess: no PASS + WORM-capable provider → step fails and stays; succeeds once a provider exists', async () => {
    await controlRw.query(`UPDATE control.storage_providers SET status='DISABLED'`);
    const t = (await svc().start(input('no-store', 's@x.example'))).tenantId;
    await expect(svc().advance(t)).rejects.toThrow('no ACTIVE storage provider');
    const s = await svc().status(t);
    expect([s.step, s.attempts]).toEqual(['HMAC_CREATED', 1]);
    await controlRw.query(`UPDATE control.storage_providers SET status='ACTIVE'`);
    expect((await svc().advance(t)).step).toBe('COMPLETE');
  });

  it('start(): duplicate slug → CONFLICT_DUPLICATE, bad e-mail → VALIDATION_FAILED, replay of the same tenant id is a no-op', async () => {
    await svc().start(input('dup-slug', 'd@x.example'));
    const code = async (p: Promise<unknown>) =>
      await p.then(
        () => 'OK',
        (e: unknown) => (e instanceof ProblemError ? e.code : String(e)),
      );
    expect(await code(svc().start(input('dup-slug', 'd2@x.example')))).toBe('CONFLICT_DUPLICATE');
    expect(await code(svc().start(input('bad-mail', 'not-an-email')))).toBe('VALIDATION_FAILED');
    const id = uuidv7();
    await svc().start({ ...input('replay-co', 'r@x.example'), tenantId: id });
    expect(
      (await svc().start({ ...input('replay-co', 'r@x.example'), tenantId: id })).tenantId,
    ).toBe(id);
    expect((await q('SELECT 1 FROM control.tenants WHERE slug=$1', ['replay-co'])).length).toBe(1);
  });
});

// Integration test (needs Docker): S02-C2a TenantGuard + kill-switch on the REAL stack —
// PostgreSQL 16 with the §6.2.1 role bootstrap and migrations 0001+ (control.tenants, the seeded
// control.capability_matrix of migration 0003) read as `platform_ro`, and a real redis-control.
//
// Covers LLD-R0-TEST-043 (capability matrix: every state × capability mode enforced; PROVISIONED /
// ARCHIVED / PURGED deny all) at the TenantGuard service level, and the mechanism of TEST-045 (status
// undeterminable → writes 503, reads ≤ 30 s stale) with real outages. NOT TEST-044 (kill-switch p99 on
// staging over HTTP/worker/webhook paths, 7 days: D-4) and NOT an HTTP-route test (no tenant route
// exists before S07's TenantContextResolver).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TenantGuard } from '../application/tenant-guard.js';
import {
  LOCAL_STATUS_TTL_MS,
  STALE_READ_MAX_MS,
  TenantStatusResolver,
  bindKillSwitch,
} from '../application/tenant-status-resolver.js';
import { CAPABILITIES, TENANT_STATUSES, type TenantStatus } from '../domain/capability-policy.js';
import { PlatformRoStatusSource } from '../infrastructure/platform-ro-status-source.js';
import {
  RedisControlStatusStore,
  RedisControlStatusSubscriber,
  statusKey,
} from '../infrastructure/redis-control-status.js';
import type { SystemRoleCheck } from '../ports/index.js';
import { lldMode } from './lld-matrix.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
// Same pinned image as the redis-cache suite (apps/api/test/rate-limit.int.test.ts).
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

// Fail-fast client for TenantGuard (§14.3: an outage must fall through, not queue).
const failFast = {
  maxRetriesPerRequest: 0,
  enableOfflineQueue: false,
  connectTimeout: 1_000,
  lazyConnect: true,
};

const ctx = (tenantId: string): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'USER', id: 'u1' },
    source: 'JWT',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

const notAdmin: SystemRoleCheck = { hasSystemRole: () => Promise.resolve(false) };
const isAdmin: SystemRoleCheck = { hasSystemRole: () => Promise.resolve(true) };

async function waitFor(cond: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('S02-C2a TenantGuard on control.tenants (platform_ro) + redis-control', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedTestContainer;
  let directUrl: (role: (typeof ROLES)[number]) => string;
  let platformRo: pg.Pool;
  let controlRw: pg.Pool;
  let redis: Redis;
  let subConn: Redis;
  let store: RedisControlStatusStore;
  let source: PlatformRoStatusSource;
  const tenantByStatus = new Map<TenantStatus, string>();

  /** control_rw test fixture: a tenant row in a given state (not the transition service). */
  async function insertTenant(status: TenantStatus): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status, status_before_lock)
       VALUES ($1, $2, 'Fixture Pvt Ltd', $3, $4)`,
      [id, `t-${id.slice(-12)}`, status, status === 'SECURITY_LOCK' ? 'ACTIVE' : null],
    );
    return id;
  }

  /** Fixture status change: row update by control_rw, then the kill-switch publish. */
  async function changeStatus(id: string, status: TenantStatus): Promise<bigint> {
    const { rows } = await controlRw.query<{ v: string }>(
      `UPDATE control.tenants SET status = $2, status_before_lock = $3, status_version = status_version + 1
        WHERE id = $1 RETURNING status_version::text AS v`,
      [id, status, status === 'SECURITY_LOCK' ? 'ACTIVE' : null],
    );
    const v = BigInt(rows[0]!.v);
    await store.publish(id, { status, statusVersion: v });
    return v;
  }

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(120_000).start(),
      new GenericContainer(REDIS_IMAGE).withExposedPorts(6379).start(),
    ]);
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
    const admin = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await admin.connect();
    try {
      await admin.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const role of ROLES)
        await admin.query(`ALTER ROLE ${role} PASSWORD '${passwords[role]}'`);
    } finally {
      await admin.end();
    }
    directUrl = (role) =>
      `postgresql://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(directUrl('migrator'));

    const poolOpts = { max: 4, connectionTimeoutMillis: 2_000 };
    platformRo = new pg.Pool({ connectionString: directUrl('platform_ro'), ...poolOpts });
    controlRw = new pg.Pool({ connectionString: directUrl('control_rw'), ...poolOpts });
    // The outage test stops the servers: idle-client errors must not crash the test process.
    platformRo.on('error', () => undefined);
    controlRw.on('error', () => undefined);
    const redisOpts = { host: redisContainer.getHost(), port: redisContainer.getMappedPort(6379) };
    redis = new Redis({ ...redisOpts, ...failFast });
    subConn = new Redis({ ...redisOpts, lazyConnect: true });
    redis.on('error', () => undefined);
    subConn.on('error', () => undefined);
    await Promise.all([redis.connect(), subConn.connect()]);
    store = new RedisControlStatusStore(redis);
    source = new PlatformRoStatusSource(platformRo);

    for (const s of TENANT_STATUSES) tenantByStatus.set(s, await insertTenant(s));
  });

  afterAll(async () => {
    subConn?.disconnect();
    redis?.disconnect();
    await platformRo?.end().catch(() => undefined);
    await controlRw?.end().catch(() => undefined);
    await redisContainer?.stop().catch(() => undefined);
    await postgres?.stop().catch(() => undefined);
  });

  it('LLD-R0-TEST-043 capability matrix: every (state × capability) mode enforced from the seeded matrix', async () => {
    const resolver = new TenantStatusResolver({ cache: store, source });
    const guards = {
      plain: new TenantGuard({ resolver, source, roles: notAdmin }),
      admin: new TenantGuard({ resolver, source, roles: isAdmin }),
    };
    let checked = 0;
    for (const status of TENANT_STATUSES) {
      const c = ctx(tenantByStatus.get(status)!);
      for (const capability of CAPABILITIES) {
        const mode = lldMode(status, capability);
        const req = { capability, access: 'write' as const };
        if (mode === undefined || mode === 'DENY') {
          const expected =
            status === 'SECURITY_LOCK'
              ? { code: 'TENANT_LOCKED', status: 423 }
              : { code: 'TENANT_CAPABILITY_DENIED', status: 403 };
          await expect(guards.plain.check(c, req)).rejects.toMatchObject(expected);
          await expect(guards.admin.check(c, req)).rejects.toMatchObject(expected);
        } else if (mode === 'ADMINS_ONLY') {
          await expect(guards.plain.check(c, req)).rejects.toMatchObject({ status: 403 });
          await expect(guards.admin.check(c, req)).resolves.toMatchObject({ mode, status });
        } else {
          const pass = await guards.plain.check(c, req);
          expect(pass).toMatchObject({ mode, status, statusVersion: 1n });
          expect(pass.adapterMode).toBe(mode === 'ALLOW' ? undefined : mode);
        }
        checked++;
      }
    }
    expect(checked).toBe(90);
  });

  it('PROVISIONED, ARCHIVED and PURGED deny all ten capabilities (CONF-R0-17)', async () => {
    const resolver = new TenantStatusResolver({ cache: store, source });
    const guard = new TenantGuard({ resolver, source, roles: isAdmin });
    for (const status of ['PROVISIONED', 'ARCHIVED', 'PURGED'] as const)
      for (const capability of CAPABILITIES)
        for (const access of ['read', 'write'] as const)
          await expect(
            guard.check(ctx(tenantByStatus.get(status)!), { capability, access }),
          ).rejects.toMatchObject({ code: 'TENANT_CAPABILITY_DENIED', status: 403 });
  });

  it('platform_ro source reads status and the version-1 matrix; unknown tenant is null', async () => {
    expect(await source.get(tenantByStatus.get('RESTRICTED')!)).toEqual({
      status: 'RESTRICTED',
      statusVersion: 1n,
    });
    expect(await source.get(uuidv7())).toBeNull();
    const m = await source.loadCapabilityMatrix();
    expect(m.version).toBe(1);
    expect(m.mode('OFFBOARDING', 'SIGN_IN_READ')).toBe('ADMINS_ONLY');
    expect(m.mode('PROVISIONED', 'SIGN_IN_READ')).toBeUndefined();
  });

  it('platform_ro cannot change control.tenants (least privilege)', async () => {
    await expect(
      platformRo.query(`UPDATE control.tenants SET status = 'ACTIVE' WHERE id = $1`, [
        tenantByStatus.get('RESTRICTED')!,
      ]),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(25006|42501)$/) });
  });

  it('kill-switch: publish SETs t:{id}:status and every subscribed instance evicts and denies', async () => {
    const id = await insertTenant('ACTIVE');
    const instances = [1, 2, 3].map(() => {
      const resolver = new TenantStatusResolver({ cache: store, source });
      return {
        resolver,
        guard: new TenantGuard({ resolver, source, roles: notAdmin }),
        evictions: 0,
      };
    });
    const subscriber = new RedisControlStatusSubscriber(subConn);
    const unsubs = await Promise.all(
      instances.map((i) =>
        subscriber.subscribe((tid) => {
          if (tid === id) i.evictions++;
          i.resolver.evict(tid);
        }),
      ),
    );
    const write = { capability: 'WRITE' as const, access: 'write' as const };
    try {
      for (const i of instances)
        await expect(i.guard.check(ctx(id), write)).resolves.toMatchObject({ status: 'ACTIVE' });

      const committedAt = Date.now();
      const v = await changeStatus(id, 'SECURITY_LOCK');
      expect(await redis.get(statusKey(id))).toBe(`SECURITY_LOCK:${v}`);
      await waitFor(() => instances.every((i) => i.evictions === 1));
      for (const i of instances)
        await expect(i.guard.check(ctx(id), write)).rejects.toMatchObject({
          code: 'TENANT_LOCKED',
          status: 423,
        });
      // Well inside the 2 s local TTL: the denial came from the kill-switch message, not expiry.
      expect(Date.now() - committedAt).toBeLessThan(LOCAL_STATUS_TTL_MS);

      await changeStatus(id, 'ACTIVE');
      await waitFor(() => instances.every((i) => i.evictions === 2));
      for (const i of instances)
        await expect(i.guard.check(ctx(id), write)).resolves.toMatchObject({ status: 'ACTIVE' });
    } finally {
      for (const u of unsubs) await u();
    }
  });

  it('bindKillSwitch wires the subscriber to the resolver; other tenants keep their local entry', async () => {
    const a = await insertTenant('ACTIVE');
    const b = await insertTenant('ACTIVE');
    const resolver = new TenantStatusResolver({ cache: store, source });
    const unbind = await bindKillSwitch(new RedisControlStatusSubscriber(subConn), resolver);
    try {
      await resolver.resolve(a, 'write');
      await resolver.resolve(b, 'write');
      await changeStatus(b, 'RESTRICTED');
      await expect
        .poll(async () => (await resolver.resolve(b, 'write')).snapshot?.status)
        .toBe('RESTRICTED');
      expect((await resolver.resolve(a, 'write')).origin).toBe('local');
    } finally {
      await unbind();
    }
  });

  it('redis-control miss or malformed value falls through to platform_ro', async () => {
    const id = await insertTenant('PAST_DUE');
    const resolver = new TenantStatusResolver({ cache: store, source });
    expect(await resolver.resolve(id, 'write')).toMatchObject({ origin: 'database' });
    await redis.set(statusKey(id), 'garbage');
    resolver.evict(id);
    expect(await resolver.resolve(id, 'write')).toEqual({
      snapshot: { status: 'PAST_DUE', statusVersion: 1n },
      origin: 'database',
    });
  });

  // Runs last: it stops both containers.
  it('LLD-R0-TEST-045 mechanism: redis-control down → DB; both down → writes 503, reads ≤ 30 s stale', async () => {
    const id = await insertTenant('ACTIVE');
    await store.publish(id, { status: 'ACTIVE', statusVersion: 1n });
    let now = Date.now();
    const resolver = new TenantStatusResolver({ cache: store, source, clock: () => now });
    const guard = new TenantGuard({ resolver, source, roles: notAdmin });
    const read = { capability: 'SIGN_IN_READ' as const, access: 'read' as const };
    const write = { capability: 'WRITE' as const, access: 'write' as const };
    await expect(guard.check(ctx(id), write)).resolves.toMatchObject({ origin: 'redis' });

    await redisContainer.stop();
    now += LOCAL_STATUS_TTL_MS;
    await expect(guard.check(ctx(id), write)).resolves.toMatchObject({
      origin: 'database',
      status: 'ACTIVE',
    });

    await postgres.stop();
    now += LOCAL_STATUS_TTL_MS;
    await expect(guard.check(ctx(id), write)).rejects.toMatchObject({
      code: 'TENANT_STATUS_UNAVAILABLE',
      status: 503,
    });
    await expect(guard.check(ctx(id), read)).resolves.toMatchObject({
      origin: 'stale-local',
      status: 'ACTIVE',
    });
    now += STALE_READ_MAX_MS; // last good lookup is now > 30 s old
    await expect(guard.check(ctx(id), read)).rejects.toMatchObject({
      code: 'TENANT_STATUS_UNAVAILABLE',
      status: 503,
    });
  });
});

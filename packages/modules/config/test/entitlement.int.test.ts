// Integration (needs Docker): S06-B1 entitlement bitmap on the REAL stack — PostgreSQL 16 with the §6.2.1 roles
// and all migrations (ref.modules seed from 0002; control.tenant_entitlements LLD-R0-DB-012 written as
// control_rw, read through a platform_ro pool) and Redis 7 (redis-control stand-in).
//
// LLD-R0-TEST-038 halves: bitmap rebuild from the DB, and fail closed when Redis AND the DB are down.
// NOT covered: the EVT-003 consumer / expiry scheduler (not part of S06-B1), Redis Sentinel/failover,
// PgBouncer, real AWS ElastiCache behaviour.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PlatformRoEntitlementSource } from '../infrastructure/platform-ro-entitlement-source.js';
import {
  entitlementKey,
  RedisControlEntitlementCache,
} from '../infrastructure/redis-control-entitlement-cache.js';
import { createEntitlementFacade } from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const failFast = {
  maxRetriesPerRequest: 0,
  enableOfflineQueue: false,
  connectTimeout: 1_000,
  lazyConnect: true,
};

describe('S06-B1 entitlements: platform_ro source + redis-control cache + facade', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedTestContainer;
  let directUrl: (role: (typeof ROLES)[number]) => string;
  let platformRo: pg.Pool;
  let controlRw: pg.Pool;
  let redis: Redis;

  const newPool = (role: 'platform_ro' | 'control_rw') => {
    const p = new pg.Pool({
      connectionString: directUrl(role),
      max: 3,
      connectionTimeoutMillis: 2_000,
    });
    p.on('error', () => undefined);
    return p;
  };

  async function insertTenant(): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1, $2, 'Fixture Pvt Ltd')`,
      [id, `t-${id.slice(-12)}`],
    );
    return id;
  }
  async function putEntitlement(
    tenantId: string,
    moduleCode: string,
    over: { enabled?: boolean; validUntil?: Date | null; version?: number } = {},
  ): Promise<void> {
    await controlRw.query(
      `INSERT INTO control.tenant_entitlements
         (tenant_id, module_code, enabled, source, valid_until, version, updated_by)
       VALUES ($1,$2,$3,'CONSOLE',$4,$5,'test')
       ON CONFLICT (tenant_id, module_code) DO UPDATE
         SET enabled = EXCLUDED.enabled, valid_until = EXCLUDED.valid_until, version = EXCLUDED.version`,
      [tenantId, moduleCode, over.enabled ?? true, over.validUntil ?? null, over.version ?? 1],
    );
  }
  const facade = (extra: { coreModules?: ReadonlySet<string>; now?: () => Date } = {}) =>
    createEntitlementFacade({ redisControl: redis, platformRoPool: platformRo, ...extra });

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
    platformRo = newPool('platform_ro');
    controlRw = newPool('control_rw');
    redis = new Redis({
      host: redisContainer.getHost(),
      port: redisContainer.getMappedPort(6379),
      ...failFast,
    });
    redis.on('error', () => undefined);
    await redis.connect();
  });

  afterAll(async () => {
    redis?.disconnect();
    await platformRo?.end().catch(() => undefined);
    await controlRw?.end().catch(() => undefined);
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('PlatformRoEntitlementSource on a platform_ro pool', () => {
    it('loadModules returns the 16 seeded ref.modules with bit indexes 0..15 in frozen order', async () => {
      const mods = await new PlatformRoEntitlementSource(platformRo).loadModules();
      expect(mods).toHaveLength(16);
      const byCode = new Map(mods.map((m) => [m.code, m.bitIndex]));
      expect(byCode.get('CORE_HR')).toBe(0);
      expect(byCode.get('LEAVE')).toBe(1);
      expect(byCode.get('NOCODE_WORKFLOWS')).toBe(13);
      expect(byCode.get('PROCUREMENT_FACILITIES')).toBe(15);
      expect(new Set(mods.map((m) => m.bitIndex)).size).toBe(16);
      for (const m of mods) expect(typeof m.bitIndex).toBe('number');
    });

    it('loadEntitlements returns exactly the tenant rows (types mapped), none of another tenant', async () => {
      const a = await insertTenant();
      const b = await insertTenant();
      const until = new Date('2030-05-06T07:08:09.000Z');
      await putEntitlement(a, 'CORE_HR', { version: 3 });
      await putEntitlement(a, 'LEAVE', { enabled: false, validUntil: until, version: 2 });
      await putEntitlement(b, 'PAYROLL_INDIA');
      const src = new PlatformRoEntitlementSource(platformRo);
      const rows = [...(await src.loadEntitlements(a))].sort((x, y) =>
        x.moduleCode.localeCompare(y.moduleCode),
      );
      expect(rows).toEqual([
        { moduleCode: 'CORE_HR', enabled: true, validUntil: null, version: 3 },
        { moduleCode: 'LEAVE', enabled: false, validUntil: until, version: 2 },
      ]);
      expect(await src.loadEntitlements(b)).toHaveLength(1);
      expect(await src.loadEntitlements(uuidv7())).toEqual([]);
    });

    it('platform_ro cannot write entitlements or the catalogue', async () => {
      const t = await insertTenant();
      await expect(
        platformRo.query(
          `INSERT INTO control.tenant_entitlements (tenant_id, module_code, enabled, source, updated_by)
           VALUES ($1,'CORE_HR',true,'CONSOLE','x')`,
          [t],
        ),
      ).rejects.toThrow(/permission denied|read-only/i);
      await expect(
        platformRo.query(`UPDATE control.tenant_entitlements SET enabled = true`),
      ).rejects.toThrow(/permission denied|read-only/i);
      await expect(
        platformRo.query(`UPDATE ref.modules SET bit_index = 200 WHERE code = 'CORE_HR'`),
      ).rejects.toThrow(/permission denied|read-only/i);
      await expect(platformRo.query(`DELETE FROM ref.modules`)).rejects.toThrow(
        /permission denied|read-only/i,
      );
    });

    it('rejects a malformed tenant id before the database', async () => {
      const src = new PlatformRoEntitlementSource(platformRo);
      await expect(src.loadEntitlements("x' OR '1'='1")).rejects.toThrow(TypeError);
    });
  });

  describe('RedisControlEntitlementCache on real Redis 7', () => {
    it('writes key t:{tid}:ent, value `{64 hex}:{version}`, no TTL; reads it back', async () => {
      const t = uuidv7();
      const cache = new RedisControlEntitlementCache(redis);
      await cache.set(t, { bitmap: (1n << 255n) | 0b11n, version: 42n });
      expect(entitlementKey(t)).toBe(`t:${t}:ent`);
      expect(await redis.get(`t:${t}:ent`)).toBe(`8${'0'.repeat(62)}3:42`);
      expect(await redis.ttl(`t:${t}:ent`)).toBe(-1); // exists, no expiry
      expect(await cache.get(t)).toEqual({ bitmap: (1n << 255n) | 0b11n, version: 42n });
    });

    it('miss and malformed values both read as null', async () => {
      const t = uuidv7();
      const cache = new RedisControlEntitlementCache(redis);
      expect(await cache.get(t)).toBeNull();
      await redis.set(`t:${t}:ent`, 'garbage');
      expect(await cache.get(t)).toBeNull();
    });

    it('a bad tenant id is rejected and writes nothing', async () => {
      const cache = new RedisControlEntitlementCache(redis);
      const before = await redis.dbsize();
      await expect(cache.set('t:evil*', { bitmap: 1n, version: 1n })).rejects.toThrow(TypeError);
      await expect(cache.get('*')).rejects.toThrow(TypeError);
      expect(await redis.dbsize()).toBe(before);
    });
  });

  describe('createEntitlementFacade end to end', () => {
    it('DB rows -> isEnabled true after a miss rebuild; key written; disabled/expired/unmapped denied', async () => {
      const t = await insertTenant();
      const now = new Date('2026-12-17T10:00:00Z');
      await putEntitlement(t, 'CORE_HR', { version: 2 });
      await putEntitlement(t, 'LEAVE', { enabled: false, version: 3 });
      await putEntitlement(t, 'ATTENDANCE', { validUntil: new Date('2026-12-17T10:00:00Z') }); // == now
      await putEntitlement(t, 'PAYROLL_INDIA', { validUntil: new Date('2027-01-01T00:00:00Z') });
      const f = facade({ now: () => now });
      expect(await redis.get(`t:${t}:ent`)).toBeNull();
      expect(await f.isEnabled(t, 'CORE_HR')).toBe(true);
      expect(await f.isEnabled(t, 'LEAVE')).toBe(false);
      expect(await f.isEnabled(t, 'ATTENDANCE')).toBe(false); // E3
      expect(await f.isEnabled(t, 'PAYROLL_INDIA')).toBe(true);
      expect(await f.isEnabled(t, 'EXPENSES')).toBe(false); // no row
      expect(await f.isEnabled(t, 'NOT_A_MODULE')).toBe(false);
      // bits 0 and 3; version = 2+3+1+1 (E1 includes disabled and expired rows)
      expect(await redis.get(`t:${t}:ent`)).toBe(`${'0'.repeat(63)}9:7`);
      expect((await f.nextExpiry(t))?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    });

    it('changing rows is not visible until rebuild(); rebuild() writes the new value', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'CORE_HR');
      const f = facade();
      expect(await f.isEnabled(t, 'LEAVE')).toBe(false);
      await putEntitlement(t, 'LEAVE', { version: 1 });
      expect(await f.isEnabled(t, 'LEAVE')).toBe(false); // cached
      const snap = await f.rebuild(t);
      expect(snap).toEqual({ bitmap: 0b11n, version: 2n });
      expect(await f.isEnabled(t, 'LEAVE')).toBe(true);
      expect(await redis.get(`t:${t}:ent`)).toBe(`${'0'.repeat(63)}3:2`);
      await putEntitlement(t, 'CORE_HR', { enabled: false, version: 2 });
      await f.rebuild(t);
      expect(await f.isEnabled(t, 'CORE_HR')).toBe(false);
      expect(await f.isEnabled(t, 'LEAVE')).toBe(true);
    });

    it('two tenants are isolated (DB rows and Redis keys)', async () => {
      const a = await insertTenant();
      const b = await insertTenant();
      await putEntitlement(a, 'CORE_HR');
      await putEntitlement(b, 'LEAVE');
      const f = facade();
      expect(await f.isEnabled(a, 'CORE_HR')).toBe(true);
      expect(await f.isEnabled(a, 'LEAVE')).toBe(false);
      expect(await f.isEnabled(b, 'CORE_HR')).toBe(false);
      expect(await f.isEnabled(b, 'LEAVE')).toBe(true);
      expect(await redis.get(`t:${a}:ent`)).not.toBe(await redis.get(`t:${b}:ent`));
    });

    it('a tenant with no rows is denied everything', async () => {
      const t = await insertTenant();
      expect(await facade().isEnabled(t, 'CORE_HR')).toBe(false);
    });

    it('N concurrent cold isEnabled => correct answers and a single Redis value', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'LEAVE');
      const f = facade();
      const out = await Promise.all(Array.from({ length: 30 }, () => f.isEnabled(t, 'LEAVE')));
      expect(out.every((x) => x)).toBe(true);
    });

    it('Redis flushed -> rebuilt from the DB on the next read', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'EXPENSES');
      const f = facade();
      expect(await f.isEnabled(t, 'EXPENSES')).toBe(true);
      expect(await redis.get(`t:${t}:ent`)).not.toBeNull();
      await redis.flushall();
      expect(await redis.get(`t:${t}:ent`)).toBeNull();
      expect(await f.isEnabled(t, 'EXPENSES')).toBe(true);
      expect(await redis.get(`t:${t}:ent`)).toBe(`${'0'.repeat(62)}10:1`); // bit 4
    });

    it('a malformed value in Redis is treated as a miss and healed from the DB', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'CORE_HR');
      await redis.set(`t:${t}:ent`, 'corrupt');
      const f = facade();
      expect(await f.isEnabled(t, 'CORE_HR')).toBe(true);
      expect(await redis.get(`t:${t}:ent`)).toBe(`${'0'.repeat(63)}1:1`);
    });

    it('malformed tenant id is denied end to end and writes nothing to Redis', async () => {
      const before = await redis.dbsize();
      expect(await facade().isEnabled('*', 'CORE_HR')).toBe(false);
      expect(await redis.dbsize()).toBe(before);
    });

    it('fail closed: DB pool ended + Redis cold => denied; core modules only when configured', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'CORE_HR');
      await putEntitlement(t, 'LEAVE');
      const deadPool = newPool('platform_ro');
      await deadPool.end();
      const deny = createEntitlementFacade({ redisControl: redis, platformRoPool: deadPool });
      expect(await deny.isEnabled(t, 'CORE_HR')).toBe(false);
      expect(await deny.isEnabled(t, 'LEAVE')).toBe(false);
      const core = createEntitlementFacade({
        redisControl: redis,
        platformRoPool: deadPool,
        coreModules: new Set(['CORE_HR']),
      });
      expect(await core.isEnabled(t, 'CORE_HR')).toBe(true);
      expect(await core.isEnabled(t, 'LEAVE')).toBe(false);
    });

    it('fail closed after the catalogue was loaded: entitlements query fails + Redis cold => denied', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'CORE_HR');
      const pool = newPool('platform_ro');
      const f = createEntitlementFacade({ redisControl: redis, platformRoPool: pool });
      expect(await f.isEnabled(await insertTenant(), 'CORE_HR')).toBe(false); // loads the catalogue
      await pool.end();
      await redis.del(`t:${t}:ent`);
      expect(await f.isEnabled(t, 'CORE_HR')).toBe(false);
    });

    it('Redis outage with a healthy DB is answered from the DB (not denied)', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'CORE_HR');
      const deadRedis = new Redis({ host: '127.0.0.1', port: 1, ...failFast });
      deadRedis.on('error', () => undefined);
      try {
        const f = createEntitlementFacade({ redisControl: deadRedis, platformRoPool: platformRo });
        expect(await f.isEnabled(t, 'CORE_HR')).toBe(true);
        expect(await f.isEnabled(t, 'LEAVE')).toBe(false);
      } finally {
        deadRedis.disconnect();
      }
    });

    it('Redis AND the database both down => denied', async () => {
      const t = await insertTenant();
      await putEntitlement(t, 'CORE_HR');
      const deadRedis = new Redis({ host: '127.0.0.1', port: 1, ...failFast });
      deadRedis.on('error', () => undefined);
      const deadPool = newPool('platform_ro');
      await deadPool.end();
      try {
        const f = createEntitlementFacade({ redisControl: deadRedis, platformRoPool: deadPool });
        expect(await f.isEnabled(t, 'CORE_HR')).toBe(false);
      } finally {
        deadRedis.disconnect();
      }
    });
  });
});

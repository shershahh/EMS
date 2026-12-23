// Integration test (needs Docker): JOB-018 `crypto.hmac.reindex` and LLD-R0-TEST-053 ("HMAC key rotation + reindex
// keeps lookups working") against real PostgreSQL 16 (roles, RLS, every migration). The tenant secrets are the real
// `TenantSecretKeys` + `TenantSecretBlindIndexer` over a rotating key source; field encryption is an identity
// stand-in (KMS has its own suites), so the test isolates the blind-index logic and the SQL.
import { randomBytes } from 'node:crypto';

import { TenantSecretBlindIndexer, TenantSecretKeys } from '@ems/crypto';
import type { EventingTenantTx, EventingTx } from '@ems/eventing';
import { EnqueueService, StaticEnvelopeKeyring, uuidv7, type TenantContext } from '@ems/kernel';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  HMAC_REINDEX_JOB,
  enqueueHmacReindex,
  hmacReindexHandler,
  reindexTenantHmacA,
  type HmacReindexResult,
} from '../src/jobs/crypto/hmac-reindex-job.js';
import { startPg, type PgInfra } from './support/infra.js';

const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
const toSql = (q: TemplateStringsArray) =>
  q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${String(i)}${part}`), '');

describe('JOB-018 crypto.hmac.reindex + TEST-053', () => {
  let infra: PgInfra;
  let appRw: pg.Pool;
  const seeds = { 1: randomBytes(32), 2: randomBytes(32) };
  let version: 1 | 2 = 1;
  const identity = {
    encryptField: (_c: unknown, _k: unknown, _p: string, b: Buffer) => Promise.resolve(b),
    decryptField: (_c: unknown, _k: unknown, _p: string, b: Buffer) => Promise.resolve(b),
    scheduleClassShred: () => Promise.reject(new Error('n/a')),
  };
  const secrets = new TenantSecretKeys({
    crypto: identity as never,
    source: {
      activeWrapped: () => Promise.resolve({ wrapped: seeds[version], version }),
    } as never,
  });
  const blind = new TenantSecretBlindIndexer(secrets);
  const rotateTo = (v: 1 | 2, tenantId: string) => {
    version = v;
    secrets.evictTenant(tenantId);
  };

  const tenantTx: EventingTenantTx = async (ctx: TenantContext, fn) => {
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const tx = {
        $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rows as T,
        $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rowCount ?? 0,
        afterCommit: () => undefined,
      } satisfies EventingTx;
      const r = await fn(tx);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  };

  const T1 = uuidv7();
  const T2 = uuidv7();
  const people = [0, 1, 2, 3, 4].map((i) => ({
    personId: uuidv7(),
    userId: uuidv7(),
    email: `user${String(i)}@acme.example.test`,
    phone: i % 2 === 0 ? `+9199000000${String(i)}0` : undefined,
  }));

  async function seed(tenantId: string, who: typeof people, v: 1 | 2): Promise<void> {
    rotateTo(v, tenantId);
    for (const p of who) {
      await infra.admin.query(
        `INSERT INTO app.persons (tenant_id, id, display_name_enc, locale) VALUES ($1,$2,$3,'en')`,
        [tenantId, p.personId, Buffer.from('name')],
      );
      const e = await blind.index(tenantId, 'email', p.email);
      await infra.admin.query(
        `INSERT INTO app.person_pii (tenant_id, person_id, field_key, data_class, value_enc, value_bidx, bidx_key_version)
         VALUES ($1,$2,'email','A',$3,$4,$5)`,
        [tenantId, p.personId, Buffer.from(p.email), e.bidx, e.keyVersion],
      );
      if (p.phone) {
        const ph = await blind.index(tenantId, 'phone', p.phone);
        await infra.admin.query(
          `INSERT INTO app.person_pii (tenant_id, person_id, field_key, data_class, value_enc, value_bidx, bidx_key_version)
           VALUES ($1,$2,'phone','A',$3,$4,$5)`,
          [tenantId, p.personId, Buffer.from(p.phone), ph.bidx, ph.keyVersion],
        );
      }
      await infra.admin.query(
        `INSERT INTO app.user_accounts (tenant_id, id, person_id, idp_subject, login_email_bidx, bidx_key_version, status, source)
         VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE','INVITE')`,
        [tenantId, p.userId, p.personId, `sub-${p.userId}`, e.bidx, e.keyVersion],
      );
    }
  }

  /** What a login / lookup does: the index under the ACTIVE key, matched in the tenant. */
  async function lookupUser(tenantId: string, email: string): Promise<string | undefined> {
    const idx = await blind.index(tenantId, 'email', email);
    const r = await infra.admin.query<{ id: string }>(
      `SELECT id FROM app.user_accounts WHERE tenant_id = $1 AND login_email_bidx = $2`,
      [tenantId, idx.bidx],
    );
    return r.rows[0]?.id;
  }
  async function lookupPerson(tenantId: string, field: string, value: string) {
    const idx = await blind.index(tenantId, field, value);
    const r = await infra.admin.query<{ person_id: string }>(
      `SELECT person_id FROM app.person_pii WHERE tenant_id = $1 AND field_key = $2 AND value_bidx = $3`,
      [tenantId, field, idx.bidx],
    );
    return r.rows[0]?.person_id;
  }

  beforeAll(async () => {
    infra = await startPg();
    appRw = infra.pool('app_rw', 6);
    await seed(T1, people, 1);
  }, 180_000);
  afterAll(async () => {
    await infra?.stop();
  });

  it('before rotation lookups work; after rotation the old indexes are not found (the problem JOB-018 solves)', async () => {
    expect(await lookupUser(T1, people[0]!.email)).toBe(people[0]!.userId);
    rotateTo(2, T1);
    expect(await lookupUser(T1, people[0]!.email)).toBeUndefined();
    expect(await lookupPerson(T1, 'phone', people[0]!.phone!)).toBeUndefined();
  });

  it('reindexes every e-mail, phone and login index to the ACTIVE version (batches of 2), lookups work again', async () => {
    const r = await reindexTenantHmacA(
      { tenantTx, crypto: identity as never, secrets, blind, batchSize: 2 },
      T1,
    );
    expect(r).toEqual({
      tenantId: T1,
      activeVersion: 2,
      personRowsReindexed: 5 + 3,
      loginRowsReindexed: 5,
      loginRowsUnresolved: 0,
    });
    for (const p of people) {
      expect(await lookupUser(T1, p.email)).toBe(p.userId);
      expect(await lookupPerson(T1, 'email', p.email)).toBe(p.personId);
      if (p.phone) expect(await lookupPerson(T1, 'phone', p.phone)).toBe(p.personId);
    }
    const stale = await infra.admin.query(
      `SELECT (SELECT count(*) FROM app.person_pii WHERE bidx_key_version <> 2)
            + (SELECT count(*) FROM app.user_accounts WHERE bidx_key_version <> 2) AS n`,
    );
    expect(Number((stale.rows[0] as { n: string }).n)).toBe(0);
  });

  it('is idempotent: a second run changes nothing', async () => {
    const r = await reindexTenantHmacA({ tenantTx, crypto: identity as never, secrets, blind }, T1);
    expect(r).toMatchObject({
      personRowsReindexed: 0,
      loginRowsReindexed: 0,
      loginRowsUnresolved: 0,
    });
  });

  it('touches only the signed tenant (RLS): another tenant stays on its own version', async () => {
    const other = people.map((p) => ({
      ...p,
      personId: uuidv7(),
      userId: uuidv7(),
      email: `o-${p.email}`,
    }));
    await seed(T2, other.slice(0, 2), 1); // T2 on v1 while v2 is ACTIVE for everyone else
    rotateTo(2, T2);
    await reindexTenantHmacA({ tenantTx, crypto: identity as never, secrets, blind }, T1);
    const t2 = await infra.admin.query(
      `SELECT count(*)::int AS n FROM app.person_pii WHERE tenant_id = $1 AND bidx_key_version = 1`,
      [T2],
    );
    expect((t2.rows[0] as { n: number }).n).toBe(3); // 2 e-mail rows + 1 phone row, untouched by the T1 run
    await reindexTenantHmacA({ tenantTx, crypto: identity as never, secrets, blind }, T2);
    expect(await lookupUser(T2, other[1]!.email)).toBe(other[1]!.userId);
  });

  it('fails the job (retry) if the ACTIVE key rotates while reindexing', async () => {
    const T3 = uuidv7();
    await seed(
      T3,
      [people[0]!].map((p) => ({ ...p, personId: uuidv7(), userId: uuidv7() })),
      1,
    );
    rotateTo(2, T3);
    let first = true;
    const flipping = {
      index: async (t: string, f: string, v: string) => {
        if (first) {
          first = false;
          version = 1; // the source now reports an older version than `active` read at job start
          secrets.evictTenant(t);
        }
        return blind.index(t, f, v);
      },
    };
    await expect(
      reindexTenantHmacA({ tenantTx, crypto: identity as never, secrets, blind: flipping }, T3),
    ).rejects.toThrow(/rotated while reindexing/);
    rotateTo(2, T3);
  });

  it('handler: verifies the signed envelope (TEST-017) and reports the result; enqueue is tenant-bound and de-duplicated per minute', async () => {
    const added: { name: string; data: unknown; jobId: string }[] = [];
    const enqueue = new EnqueueService({
      keyring,
      port: {
        add: (_q, name, data, o) => {
          added.push({ name, data, jobId: o.jobId });
          return Promise.resolve();
        },
      },
    });
    const now = () => Date.parse('2026-12-23T10:15:30Z');
    await enqueueHmacReindex(enqueue, T1, now);
    await enqueueHmacReindex(enqueue, T1, now);
    expect(added[0]!.name).toBe(HMAC_REINDEX_JOB);
    expect(added[0]!.jobId).toBe(added[1]!.jobId); // same minute -> BullMQ de-duplicates
    expect(added[0]!.jobId).toBe(`hmacreindex__${T1}__202612231015`);

    const results: HmacReindexResult[] = [];
    const handler = hmacReindexHandler({
      keyring,
      tenantTx,
      crypto: identity as never,
      secrets,
      blind,
      onResult: (r) => results.push(r),
    });
    await handler({ data: added[0]!.data });
    expect(results[0]).toMatchObject({ tenantId: T1, activeVersion: 2 });
    await expect(handler({ data: { payload: { tenantId: T2 } } })).rejects.toThrow();
  });
});

// Integration support (needs Docker): PostgreSQL 16 + all migrations, and an OrgFacade wired to the REAL
// schema as the RUNTIME role `app_rw` (RLS is forced; the tenant context is the same transaction-local
// `app.current_tenant` the kernel TenantTx sets). The kernel TenantTx itself is Prisma-backed, so this file
// provides a pg-backed `OrgTenantTx` with identical semantics: BEGIN; set_config(..., true); fn; COMMIT.
// Outbox and audit ports are test doubles that write/record inside the same transaction so atomicity,
// rollback and ordering are observable.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

import {
  OrgFacade,
  type OrgAddressCipher,
  type OrgAuditEntry,
  type OrgDeps,
  type OrgSensitiveReadEntry,
  type OrgTx,
} from '../../public/index.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

/** 2026-06-15 in Asia/Kolkata. All "today" logic in the module is driven by this clock. */
export const NOW = new Date('2026-06-15T06:00:00Z');
export const TODAY = '2026-06-15';

export interface OutboxRow {
  aggregate_type: string;
  aggregate_id: string;
  seq: string;
  event_type: string;
  event_version: number;
  payload: Record<string, unknown>;
  correlation_id: string;
}

export interface RecordedAudit {
  kind: 'write' | 'sensitive-read';
  tenantId: string;
  entry: OrgAuditEntry | OrgSensitiveReadEntry;
}

export interface OrgStack {
  postgres: StartedPostgreSqlContainer;
  appPool: pg.Pool;
  admin: pg.Pool;
  facade: OrgFacade;
  deps: OrgDeps;
  /** Committed audit records (a rolled-back transaction records nothing). */
  audits: RecordedAudit[];
  cipherCalls: { op: 'encrypt' | 'decrypt'; tenantId: string; insideTx: boolean }[];
  txState: { open: number };
  ctx(tenantId?: string, over?: Partial<Parameters<typeof tenantContext>[0]>): TenantContext;
  /** Run SQL as app_rw with the tenant context set (RLS applies). */
  asTenant<T>(tenantId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T>;
  outbox(tenantId: string, aggregateId?: string): Promise<OutboxRow[]>;
  seedPerson(tenantId: string): Promise<string>;
  stop(): Promise<void>;
}

/** Reversible stand-in for the ESDK adapter: bound to the tenant (wrong tenant cannot decrypt). */
function fakeCipher(stack: {
  cipherCalls: OrgStack['cipherCalls'];
  txState: { open: number };
}): OrgAddressCipher {
  const tag = (t: string) => Buffer.from(`KEK-A:${t}:`, 'utf8');
  return {
    encrypt: (tenantId, plaintext) => {
      stack.cipherCalls.push({ op: 'encrypt', tenantId, insideTx: stack.txState.open > 0 });
      const mixed = Buffer.from(plaintext).map((b) => b ^ 0x5a);
      return Promise.resolve(Buffer.concat([tag(tenantId), mixed]));
    },
    decrypt: (tenantId, ciphertext) => {
      stack.cipherCalls.push({ op: 'decrypt', tenantId, insideTx: stack.txState.open > 0 });
      const t = tag(tenantId);
      if (!ciphertext.subarray(0, t.length).equals(t))
        return Promise.reject(new Error('cipher: ciphertext is bound to another tenant'));
      return Promise.resolve(Buffer.from(ciphertext.subarray(t.length).map((b) => b ^ 0x5a)));
    },
  };
}

export async function startOrgStack(): Promise<OrgStack> {
  const postgres = await new PostgreSqlContainer('postgres:16.16-alpine')
    .withStartupTimeout(120_000)
    .start();
  const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
  const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
  await su.connect();
  try {
    await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const role of ROLES) await su.query(`ALTER ROLE ${role} PASSWORD '${passwords[role]}'`);
  } finally {
    await su.end();
  }
  const url = (role: string) =>
    `postgresql://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
  await migrateUp(url('migrator'));
  const appPool = new pg.Pool({ connectionString: url('app_rw'), max: 12 });
  const admin = new pg.Pool({ connectionString: url('migrator'), max: 2 });

  const audits: RecordedAudit[] = [];
  const cipherCalls: OrgStack['cipherCalls'] = [];
  const txState = { open: 0 };

  const toTx = (client: pg.PoolClient, after: (() => void | Promise<void>)[]): OrgTx => {
    const build = (strings: TemplateStringsArray, values: unknown[]) => {
      let text = strings[0] ?? '';
      for (let i = 0; i < values.length; i += 1) text += `$${String(i + 1)}${strings[i + 1] ?? ''}`;
      return text;
    };
    return {
      $queryRaw: (async (strings: TemplateStringsArray, ...values: unknown[]) =>
        (await client.query(build(strings, values), values)).rows) as OrgTx['$queryRaw'],
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) =>
        (await client.query(build(strings, values), values)).rowCount ?? 0,
      afterCommit: (hook) => {
        after.push(hook);
      },
    };
  };

  const tenantTx: OrgDeps['tenantTx'] = async (ctx, fn, opts) => {
    const client = await appPool.connect();
    const after: (() => void | Promise<void>)[] = [];
    txState.open += 1;
    try {
      await client.query(opts?.readOnly === true ? 'BEGIN READ ONLY' : 'BEGIN');
      let out: Awaited<ReturnType<typeof fn>>;
      try {
        await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [ctx.tenantId]);
        out = await fn(toTx(client, after));
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      }
      for (const h of after) await h();
      return out;
    } finally {
      txState.open -= 1;
      client.release();
    }
  };

  const deps: OrgDeps = {
    tenantTx,
    audit: {
      record: (tx, ctx, entry) => {
        tx.afterCommit(() => {
          audits.push({ kind: 'write', tenantId: ctx.tenantId, entry });
        });
        return Promise.resolve(uuidv7());
      },
      recordSensitiveRead: (ctx, entry) => {
        audits.push({ kind: 'sensitive-read', tenantId: ctx.tenantId, entry });
        return Promise.resolve(uuidv7());
      },
    },
    outbox: {
      append: async (tx, c, e) => {
        const id = uuidv7();
        await tx.$executeRaw`
          INSERT INTO app.outbox_events
            (tenant_id, id, aggregate_type, aggregate_id, seq, event_type, event_version, payload, correlation_id)
          VALUES (${c.tenantId}::uuid, ${id}::uuid, ${e.aggregateType}, ${e.aggregateId}::uuid,
                  (SELECT coalesce(max(seq), 0) + 1 FROM app.outbox_events
                    WHERE tenant_id = ${c.tenantId}::uuid AND aggregate_type = ${e.aggregateType}
                      AND aggregate_id = ${e.aggregateId}::uuid),
                  ${e.eventType}, ${e.eventVersion}::smallint, ${JSON.stringify(e.payload)}::jsonb,
                  ${c.correlationId})`;
        return id;
      },
    },
    now: () => NOW,
  };
  const stack = { cipherCalls, txState };
  const full: OrgDeps = { ...deps, addressCipher: fakeCipher(stack) };

  const asTenant: OrgStack['asTenant'] = async (tenantId, fn) => {
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  };

  return {
    postgres,
    appPool,
    admin,
    facade: new OrgFacade(full),
    deps: full,
    audits,
    cipherCalls,
    txState,
    ctx: (tenantId = uuidv7(), over = {}) =>
      tenantContext({
        tenantId,
        actor: { type: 'USER', id: 'user-1' },
        source: 'JWT',
        correlationId: `corr-${randomBytes(4).toString('hex')}`,
        requestId: `req-${randomBytes(4).toString('hex')}`,
        ...over,
      }),
    asTenant,
    outbox: (tenantId, aggregateId) =>
      asTenant(
        tenantId,
        async (c) =>
          (
            await c.query<OutboxRow>(
              `SELECT aggregate_type, aggregate_id::text, seq::text, event_type, event_version::int AS event_version,
                    payload, correlation_id
               FROM app.outbox_events
              WHERE ($1::uuid IS NULL OR aggregate_id = $1::uuid)
              ORDER BY created_at, seq`,
              [aggregateId ?? null],
            )
          ).rows,
      ),
    seedPerson: async (tenantId) => {
      const id = uuidv7();
      await asTenant(tenantId, (c) =>
        c.query(
          `INSERT INTO app.persons (tenant_id, id, display_name_enc) VALUES ($1, $2, '\\x01'::bytea)`,
          [tenantId, id],
        ),
      );
      return id;
    },
    stop: async () => {
      await Promise.all([appPool.end(), admin.end()]);
      await postgres.stop();
    },
  };
}

export async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
  }
  return 'NO_ERROR';
}

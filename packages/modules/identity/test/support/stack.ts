// Integration stack: Testcontainers PostgreSQL 16, the §6.2.1 roles, migrations 0001..latest, and the identity
// services wired over real SQL (app_rw pool inside tenant transactions, control_rw pool for control tables).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

import { PersonStore } from '../../application/person-store.js';
import { PgCredentialStore } from '../../infrastructure/pg-credential-store.js';
import { SqlRoleAssignments } from '../../infrastructure/sql-role-assignments.js';
import type { IdentityDeps } from '../../application/deps.js';
import type { IdentityTenantTx, IdentityTx } from '../../ports/index.js';
import {
  FakeIdp,
  FakeBlindIndexer,
  FakeCrypto,
  RecordingAudit,
  RecordingOutbox,
  makeCtx,
} from './fakes.js';

const IMAGE = 'postgres:16.16-alpine';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

const toSql = (q: TemplateStringsArray) =>
  q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${String(i)}${part}`), '');

export interface Stack {
  readonly container: StartedPostgreSqlContainer;
  readonly appRw: pg.Pool;
  readonly controlRw: pg.Pool;
  readonly admin: pg.Pool;
  readonly tenantTx: IdentityTenantTx;
  readonly audit: RecordingAudit;
  readonly outbox: RecordingOutbox;
  readonly idp: FakeIdp;
  readonly persons: PersonStore;
  readonly roles: SqlRoleAssignments;
  readonly credentials: PgCredentialStore;
  readonly errors: { what: string; e: unknown }[];
  readonly deps: IdentityDeps;
  /** Runs SQL as the migrator (owner) — fixtures only. */
  q<T = Record<string, unknown>>(sql: string, p?: unknown[]): Promise<T[]>;
  /** Reads / writes app tables as app_rw under the tenant context (RLS is FORCEd, so the owner sees nothing). */
  qt<T = Record<string, unknown>>(tenantId: string, sql: string, p?: unknown[]): Promise<T[]>;
  /** Runs `fn` as app_rw with the tenant context set (RLS applies). */
  inTenant<T>(tenantId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T>;
  seedTenant(slug: string): Promise<{ tenantId: string; orgId: string }>;
  seedRole(
    tenantId: string,
    code: string,
    o?: { system?: boolean; status?: 'ACTIVE' | 'ARCHIVED' },
  ): Promise<string>;
  seedUser(
    tenantId: string,
    o: {
      email: string;
      status?: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
      subject?: string;
      source?: 'INVITE' | 'SCIM' | 'PROVISIONING';
      displayName?: string;
      scimExternalId?: string;
      withPerson?: boolean;
    },
  ): Promise<string>;
  ctxFor(tenantId: string, actorId?: string): TenantContext;
  stop(): Promise<void>;
}

export async function startStack(): Promise<Stack> {
  const container = await new PostgreSqlContainer(IMAGE).start();
  const passwords = Object.fromEntries(ROLES.map((r) => [r, randomUUID().replace(/-/g, '')]));
  const su = new pg.Client({ connectionString: container.getConnectionUri() });
  await su.connect();
  try {
    await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r] ?? ''}'`);
  } finally {
    await su.end();
  }
  const url = (role: string) =>
    `postgres://${role}:${passwords[role] ?? ''}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
  await migrateUp(url('migrator'));
  const appRw = new pg.Pool({ connectionString: url('app_rw'), max: 10 });
  const controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 4 });
  const admin = new pg.Pool({ connectionString: url('migrator'), max: 4 });

  const tenantTx: IdentityTenantTx = async (ctx, fn) => {
    const c = await appRw.connect();
    const hooks: (() => void | Promise<void>)[] = [];
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const tx: IdentityTx = {
        $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rows as T,
        $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rowCount ?? 0,
        afterCommit: (h) => {
          hooks.push(h);
        },
      };
      const r = await fn(tx);
      await c.query('COMMIT');
      for (const h of hooks) await h();
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  };

  const audit = new RecordingAudit();
  const outbox = new RecordingOutbox();
  const idp = new FakeIdp();
  const persons = new PersonStore({ crypto: new FakeCrypto(), blind: new FakeBlindIndexer() });
  const roles = new SqlRoleAssignments();
  const credentials = new PgCredentialStore(controlRw);
  const errors: { what: string; e: unknown }[] = [];
  const deps: IdentityDeps = {
    tenantTx,
    persons,
    audit,
    outbox,
    roles,
    idp,
    credentials,
    inviteRedirectUri: 'https://app.test/welcome',
    onBackgroundError: (what, e) => errors.push({ what, e }),
  };

  const q = async <T>(sql: string, p: unknown[] = []) => (await admin.query(sql, p)).rows as T[];
  const inTenant = async <T>(tenantId: string, fn: (c: pg.PoolClient) => Promise<T>) => {
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [tenantId]);
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  };

  return {
    container,
    appRw,
    controlRw,
    admin,
    tenantTx,
    audit,
    outbox,
    idp,
    persons,
    roles,
    credentials,
    errors,
    deps,
    q,
    qt: (tenantId, sql, p = []) =>
      inTenant(tenantId, async (c) => (await c.query(sql, p)).rows as never[]),
    inTenant,
    ctxFor: (tenantId, actorId) => makeCtx(tenantId, { type: 'USER', id: actorId ?? uuidv7() }),
    async seedTenant(slug) {
      const tenantId = uuidv7();
      const orgId = `org_${slug}`;
      await q(`INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1, $2, $3)`, [
        tenantId,
        slug,
        slug,
      ]);
      await controlRw.query(
        `INSERT INTO control.webhook_mappings (provider, external_id, tenant_id) VALUES ('idp', $1, $2)`,
        [orgId, tenantId],
      );
      return { tenantId, orgId };
    },
    async seedRole(tenantId, code, o = {}) {
      const id = uuidv7();
      await inTenant(tenantId, (c) =>
        c.query(
          `INSERT INTO app.roles (tenant_id, id, code, name, is_system, status) VALUES ($1,$2,$3,$3,$4,$5)`,
          [tenantId, id, code, o.system ?? false, o.status ?? 'ACTIVE'],
        ),
      );
      return id;
    },
    async seedUser(tenantId, o) {
      const ctx = makeCtx(tenantId);
      const status = o.status ?? 'ACTIVE';
      const withPerson = o.withPerson ?? true;
      const person = await persons.prepare(ctx, {
        displayName: o.displayName ?? 'Seed User',
        email: o.email,
        locale: 'en',
      });
      const id = uuidv7();
      const subject =
        o.subject ?? (status === 'INVITED' && !withPerson ? undefined : `sub-${id.slice(-8)}`);
      await tenantTx(ctx, async (tx) => {
        if (withPerson) await persons.insert(tx, tenantId, person);
        await tx.$executeRaw`
          INSERT INTO app.user_accounts
            (tenant_id, id, person_id, idp_subject, login_email_bidx, bidx_key_version, status, source, scim_external_id)
          VALUES (${tenantId}::uuid, ${id}::uuid, ${withPerson ? person.personId : null}::uuid,
                  ${status === 'INVITED' ? (o.subject ?? null) : (subject ?? null)}, ${person.emailBidx},
                  ${person.emailKeyVersion}::smallint, ${status}, ${o.source ?? 'INVITE'}, ${o.scimExternalId ?? null})`;
      });
      return id;
    },
    async stop() {
      await Promise.allSettled([appRw.end(), controlRw.end(), admin.end()]);
      await container.stop();
    },
  };
}

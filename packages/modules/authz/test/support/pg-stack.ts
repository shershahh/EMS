// Integration support: PostgreSQL 16 (Testcontainers) with the §6.2.1 roles and ALL migrations applied, an
// `app_rw` pool (RLS-bound: no BYPASSRLS), and a tenantTx that mirrors @ems/kernel TenantTx semantics
// (BEGIN; set_config('app.current_tenant', tenant, true); fn; COMMIT/ROLLBACK; afterCommit hooks).
// The tagged-template `$queryRaw`/`$executeRaw` surface (AuthzTx) is translated to parameterised pg queries
// exactly as Prisma would bind them ($1.. placeholders), so the adapter SQL runs unmodified.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { toTenantId, uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

import type { AuthzTenantTx, AuthzTx } from '../../ports/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

export interface Stack {
  readonly container: StartedPostgreSqlContainer;
  readonly appRw: pg.Pool;
  readonly tenantTx: AuthzTenantTx;
  stop(): Promise<void>;
}

function bind(
  strings: TemplateStringsArray,
  values: unknown[],
): { text: string; values: unknown[] } {
  let text = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) text += `$${String(i + 1)}${strings[i + 1] ?? ''}`;
  return { text, values };
}

export async function startStack(): Promise<Stack> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withStartupTimeout(120_000)
    .start();
  const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
  const admin = new pg.Client({ connectionString: container.getConnectionUri() });
  await admin.connect();
  try {
    await admin.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const role of ROLES) await admin.query(`ALTER ROLE ${role} PASSWORD '${passwords[role]}'`);
  } finally {
    await admin.end();
  }
  const url = (role: (typeof ROLES)[number]) =>
    `postgresql://${role}:${passwords[role]}@${container.getHost()}:${container.getPort()}/${container.getDatabase()}`;
  await migrateUp(url('migrator'));
  const appRw = new pg.Pool({ connectionString: url('app_rw'), max: 4 });
  appRw.on('error', () => undefined);

  const tenantTx: AuthzTenantTx = async (ctx, fn) => {
    const client = await appRw.connect();
    const hooks: Array<() => void | Promise<void>> = [];
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [ctx.tenantId]);
      const tx: AuthzTx = {
        $queryRaw: <T>(s: TemplateStringsArray, ...v: unknown[]) => {
          const q = bind(s, v);
          return client.query(q.text, q.values).then((r) => r.rows as T);
        },
        $executeRaw: (s: TemplateStringsArray, ...v: unknown[]) => {
          const q = bind(s, v);
          return client.query(q.text, q.values).then((r) => r.rowCount ?? 0);
        },
        afterCommit: (h) => {
          hooks.push(h);
        },
      };
      const out = await fn(tx);
      await client.query('COMMIT');
      for (const h of hooks) await h();
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  };

  return {
    container,
    appRw,
    tenantTx,
    stop: async () => {
      await appRw.end().catch(() => undefined);
      await container.stop();
    },
  };
}

export const newCtx = (actorId: string = uuidv7(), tenantId: string = uuidv7()): TenantContext => ({
  tenantId: toTenantId(tenantId),
  actor: { type: 'USER', id: actorId },
  source: 'JWT',
  correlationId: uuidv7(),
  requestId: uuidv7(),
});

/** Fixture writer: runs raw SQL as app_rw inside the tenant's RLS context. */
export class Seeder {
  constructor(
    private readonly stack: Stack,
    readonly tenantId: string,
  ) {}

  private run<T>(fn: (tx: AuthzTx) => PromiseLike<T>): Promise<T> {
    return this.stack.tenantTx(newCtx(uuidv7(), this.tenantId), async (tx) => await fn(tx));
  }

  async user(
    status: 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'DEACTIVATED' = 'ACTIVE',
  ): Promise<string> {
    const id = uuidv7();
    const personId = uuidv7();
    const bidx = randomBytes(32);
    await this.run(async (tx) => {
      if (status !== 'INVITED') {
        await tx.$executeRaw`INSERT INTO app.persons (tenant_id, id, display_name_enc)
          VALUES (${this.tenantId}::uuid, ${personId}::uuid, ${Buffer.from('x')})`;
        await tx.$executeRaw`INSERT INTO app.user_accounts
          (tenant_id, id, person_id, idp_subject, login_email_bidx, bidx_key_version, status, source)
          VALUES (${this.tenantId}::uuid, ${id}::uuid, ${personId}::uuid, ${`sub-${id}`}, ${bidx}, 1, ${status}, 'INVITE')`;
      } else {
        await tx.$executeRaw`INSERT INTO app.user_accounts
          (tenant_id, id, login_email_bidx, bidx_key_version, status, source)
          VALUES (${this.tenantId}::uuid, ${id}::uuid, ${bidx}, 1, 'INVITED', 'INVITE')`;
      }
    });
    return id;
  }

  /** Role row (system or custom) with explicit permissions; returns its id. */
  async role(
    code: string,
    permissions: readonly string[],
    opts: { system?: boolean; status?: 'ACTIVE' | 'ARCHIVED' } = {},
  ): Promise<string> {
    const id = uuidv7();
    await this.run(async (tx) => {
      await tx.$executeRaw`INSERT INTO app.roles (tenant_id, id, code, name, is_system, status)
        VALUES (${this.tenantId}::uuid, ${id}::uuid, ${code}, ${code}, ${opts.system ?? false}, ${opts.status ?? 'ACTIVE'})`;
      if (permissions.length > 0)
        await tx.$executeRaw`INSERT INTO app.role_permissions (tenant_id, role_id, permission_key)
          SELECT ${this.tenantId}::uuid, ${id}::uuid, unnest(${[...permissions]}::text[])`;
    });
    return id;
  }

  /** Copy of a ref.system_roles template (PV-04 equivalent). */
  async systemRole(code: string): Promise<string> {
    const id = uuidv7();
    await this.run(async (tx) => {
      await tx.$executeRaw`INSERT INTO app.roles (tenant_id, id, code, name, is_system)
        VALUES (${this.tenantId}::uuid, ${id}::uuid, ${code}, ${code}, true)`;
      await tx.$executeRaw`INSERT INTO app.role_permissions (tenant_id, role_id, permission_key)
        SELECT ${this.tenantId}::uuid, ${id}::uuid, permission_key
          FROM ref.system_role_permissions WHERE role_code = ${code}`;
    });
    return id;
  }

  async assignment(a: {
    userId: string;
    roleId: string;
    scopeType?: string;
    scopeId?: string | null;
    from?: string;
    to?: string | null;
    grantedBy?: string;
  }): Promise<string> {
    const id = uuidv7();
    await this.run(async (tx) => {
      await tx.$executeRaw`INSERT INTO app.role_assignments
        (tenant_id, id, user_account_id, role_id, scope_type, scope_id, effective_from, effective_to, granted_by, source)
        VALUES (${this.tenantId}::uuid, ${id}::uuid, ${a.userId}::uuid, ${a.roleId}::uuid, ${a.scopeType ?? 'TENANT'},
                ${a.scopeId ?? null}::uuid, ${a.from ?? '2026-01-01'}::date, ${a.to ?? null}::date,
                ${a.grantedBy ?? 'SYSTEM'}, 'PROVISIONING')`;
    });
    return id;
  }

  async legalEntity(code = `LE${randomBytes(3).toString('hex')}`): Promise<string> {
    const id = uuidv7();
    await this.run(
      (tx) =>
        tx.$executeRaw`INSERT INTO app.legal_entities (tenant_id, id, code, legal_name, effective_from)
          VALUES (${this.tenantId}::uuid, ${id}::uuid, ${code}, 'Fixture Pvt Ltd', '2020-01-01'::date)`,
    );
    return id;
  }
  async orgUnit(legalEntityId: string): Promise<string> {
    const id = uuidv7();
    await this.run(
      (tx) =>
        tx.$executeRaw`INSERT INTO app.org_units (tenant_id, id, legal_entity_id, kind, code, name, effective_from)
          VALUES (${this.tenantId}::uuid, ${id}::uuid, ${legalEntityId}::uuid, 'DEPARTMENT',
                  ${`OU${randomBytes(4).toString('hex')}`}, 'Unit', '2020-01-01'::date)`,
    );
    return id;
  }
  async orgParent(
    childId: string,
    parentId: string,
    from = '2020-01-01',
    to: string | null = null,
  ): Promise<void> {
    await this.run(
      (tx) =>
        tx.$executeRaw`INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from, effective_to)
          VALUES (${this.tenantId}::uuid, ${childId}::uuid, ${parentId}::uuid, ${from}::date, ${to}::date)`,
    );
  }
  async location(legalEntityId: string): Promise<string> {
    const id = uuidv7();
    await this.run(
      (tx) =>
        tx.$executeRaw`INSERT INTO app.locations (tenant_id, id, legal_entity_id, code, name, effective_from)
          VALUES (${this.tenantId}::uuid, ${id}::uuid, ${legalEntityId}::uuid, ${`L${randomBytes(4).toString('hex')}`}, 'Loc', '2020-01-01'::date)`,
    );
    return id;
  }
  async costCentre(legalEntityId: string): Promise<string> {
    const id = uuidv7();
    await this.run(
      (tx) =>
        tx.$executeRaw`INSERT INTO app.cost_centres (tenant_id, id, legal_entity_id, code, name, effective_from)
          VALUES (${this.tenantId}::uuid, ${id}::uuid, ${legalEntityId}::uuid, ${`C${randomBytes(4).toString('hex')}`}, 'CC', '2020-01-01'::date)`,
    );
    return id;
  }
}

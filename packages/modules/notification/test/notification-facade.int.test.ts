// Integration test (needs Docker): S11-C2a NotificationFacade.request on PostgreSQL 16 with the §6.2.1
// roles and migrations 0001..0012, run as the RUNTIME role app_rw inside a transaction with the tenant
// context set (the TenantTx contract, §5.4.1). The tx adapter below maps Prisma-style tagged templates
// `$queryRaw` / `$executeRaw` onto parameterised pg queries (test seam only).
//
// Fixture: ref.notification_templates rows are inserted by `migrator` as TEST SETUP ONLY — R0 specifies
// no template keys or bodies (OPEN-DECISION N1); `test.*` keys are not product templates.
// Covers the request half of LLD-R0-TEST-036 (dedupe); retry/backoff, FAILED on 4xx and capability
// suppression happen at dispatch (JOB-013) and stay OPEN. Variables use a labelled TEST cipher; the
// real KEK-A encryption is CryptoFacade (S05-C1, TEST-051).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  NotificationFacade,
  type NotificationPreferencePort,
  type NotificationRequestError,
  type NotificationTx,
  type TemplateError,
} from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const A = '0193e0a0-0000-7000-8000-00000000000a';
const B = '0193e0a0-0000-7000-8000-00000000000b';
const PERSON_HI = '0193e0a0-0000-7000-8000-0000000000a1';
const USER_HI = '0193e0a0-0000-7000-8000-0000000000a2';
const USER_NO_PERSON = '0193e0a0-0000-7000-8000-0000000000a3';
const TEST_CIPHER_PREFIX = Buffer.from('TEST-CIPHER:');

function txAdapter(client: pg.PoolClient): NotificationTx {
  const toSql = (q: TemplateStringsArray) =>
    q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
  return {
    $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
      (await client.query(toSql(q), v)).rows as T,
    $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
      (await client.query(toSql(q), v)).rowCount ?? 0,
  };
}

describe('S11-C2a NotificationFacade.request (PostgreSQL, app_rw in a tenant transaction)', () => {
  let postgres: StartedPostgreSqlContainer;
  let appRw: pg.Pool;
  let migrator: pg.Pool;
  const tenantDefaults = new Map<string, string | null>();
  let prefs: NotificationPreferencePort = { allows: async () => true };
  const facade = () =>
    new NotificationFacade({
      cipher: {
        encryptVariables: async (_t, p) => Buffer.concat([TEST_CIPHER_PREFIX, Buffer.from(p)]),
      },
      tenantLocale: { defaultLocale: async (t) => tenantDefaults.get(t) ?? null },
      preferences: { allows: (...a) => prefs.allows(...a) },
    });
  async function inTenant<T>(
    tenantId: string,
    fn: (tx: NotificationTx) => PromiseLike<T>,
  ): Promise<T> {
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [tenantId]);
      const r = await fn(txAdapter(c));
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  const reason = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as NotificationRequestError | TemplateError).reason ?? String(e);
    }
    return 'OK';
  };
  const rows = (tenantId: string, dedupe: string) =>
    inTenant(
      tenantId,
      async (tx) =>
        tx.$queryRaw<Record<string, unknown>[]>`
        SELECT channel, status, suppress_reason, locale, template_version, category, critical,
               convert_from(substring(variables_enc from 13), 'UTF8') AS vars
          FROM app.notifications WHERE dedupe_key = ${dedupe} ORDER BY channel`,
    );

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomUUID().replace(/-/g, '')]));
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
    await migrateUp(url('migrator'), { target: 12 });
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 2 });
    migrator = new pg.Pool({ connectionString: url('migrator'), max: 1 });
    // TEST SETUP ONLY (N1): two versions of an en+hi EMAIL template, an en-only IN_APP template and a
    // critical security template.
    await migrator.query(`
      INSERT INTO ref.notification_templates (key, version, channel, locale, subject, body, category, critical, variables) VALUES
        ('test.leave_approved', 1, 'EMAIL',  'en', 'Old', 'old {{name}}', 'WORKFLOW', false, '{name}'),
        ('test.leave_approved', 2, 'EMAIL',  'en', 'Approved, {{name}}', '<p>{{name}}: {{days}} days</p>', 'WORKFLOW', false, '{name,days}'),
        ('test.leave_approved', 2, 'EMAIL',  'hi', 'स्वीकृत', '<p>{{name}}: {{days}} दिन</p>', 'WORKFLOW', false, '{name,days}'),
        ('test.leave_approved', 2, 'IN_APP', 'en', NULL, '{{name}} approved {{days}} days', 'WORKFLOW', false, '{name,days}'),
        ('test.security_alert', 1, 'EMAIL',  'en', 'Alert', 'New sign-in', 'SECURITY', true, '{}')`);
    for (const t of [A, B])
      await inTenant(t, async (tx) => {
        await tx.$executeRaw`INSERT INTO app.persons (tenant_id, id, display_name_enc, locale)
                             VALUES (${t}::uuid, ${PERSON_HI}::uuid, '\\x01'::bytea, 'hi')`;
        await tx.$executeRaw`INSERT INTO app.user_accounts (tenant_id, id, person_id, login_email_bidx, bidx_key_version, source)
                             VALUES (${t}::uuid, ${USER_HI}::uuid, ${PERSON_HI}::uuid, ${Buffer.alloc(32, 1)}, 1, 'INVITE')`;
        await tx.$executeRaw`INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
                             VALUES (${t}::uuid, ${USER_NO_PERSON}::uuid, ${Buffer.alloc(32, 2)}, 1, 'INVITE')`;
      });
  });
  afterAll(async () => {
    await appRw?.end();
    await migrator?.end();
    await postgres?.stop();
  });

  it('inserts one QUEUED row per channel with the newest ref version, recipient locale and encrypted variables', async () => {
    const out = await inTenant(A, (tx) =>
      facade().request(tx, A, {
        recipientUserId: USER_HI,
        templateKey: 'test.leave_approved',
        variables: { name: 'Asha', days: '2' },
        dedupeKey: 'task-1',
        critical: false,
      }),
    );
    expect(out.map((d) => [d.channel, d.status, d.locale])).toEqual([
      ['EMAIL', 'QUEUED', 'hi'],
      ['IN_APP', 'QUEUED', 'en'], // no hi IN_APP template → en (TEST-037 fallback)
    ]);
    expect(await rows(A, 'task-1')).toEqual([
      {
        channel: 'EMAIL',
        status: 'QUEUED',
        suppress_reason: null,
        locale: 'hi',
        template_version: 2,
        category: 'WORKFLOW',
        critical: false,
        vars: '{"name":"Asha","days":"2"}',
      },
      {
        channel: 'IN_APP',
        status: 'QUEUED',
        suppress_reason: null,
        locale: 'en',
        template_version: 2,
        category: 'WORKFLOW',
        critical: false,
        vars: '{"name":"Asha","days":"2"}',
      },
    ]);
  });

  it('LLD-R0-TEST-036 dedupe: the same request again is a no-op per channel; another tenant is independent', async () => {
    const req = {
      recipientUserId: USER_HI,
      templateKey: 'test.leave_approved',
      variables: { name: 'Asha', days: '2' },
      dedupeKey: 'task-1',
      critical: false,
    };
    const again = await inTenant(A, (tx) => facade().request(tx, A, req));
    expect(again.map((d) => [d.channel, d.status, d.id])).toEqual([
      ['EMAIL', 'DUPLICATE', null],
      ['IN_APP', 'DUPLICATE', null],
    ]);
    expect(await rows(A, 'task-1')).toHaveLength(2);
    const inB = await inTenant(B, (tx) => facade().request(tx, B, req));
    expect(inB.every((d) => d.status === 'QUEUED')).toBe(true);
  });

  it('tenant override wins for its (key, channel, locale); no person → tenant default → en', async () => {
    tenantDefaults.set(A, 'en');
    await inTenant(A, async (tx) => {
      await tx.$executeRaw`INSERT INTO app.notification_template_overrides
          (tenant_id, template_key, channel, locale, subject, body, based_on_version, updated_by)
        VALUES (${A}::uuid, 'test.leave_approved', 'EMAIL', 'en', 'Custom {{name}}', '<b>{{days}}</b>', 2, ${USER_HI}::uuid)`;
    });
    const out = await inTenant(A, (tx) =>
      facade().request(tx, A, {
        recipientUserId: USER_NO_PERSON,
        templateKey: 'test.leave_approved',
        variables: { name: 'Ravi', days: '1' },
        channels: ['EMAIL'],
        dedupeKey: 'task-2',
        critical: false,
      }),
    );
    expect(out).toEqual([
      expect.objectContaining({ channel: 'EMAIL', status: 'QUEUED', locale: 'en' }),
    ]);
    expect((await rows(A, 'task-2'))[0]).toMatchObject({ template_version: 2, locale: 'en' });
  });

  it('preferences suppress non-critical channels only; a disabled channel is SUPPRESSED', async () => {
    prefs = { allows: async () => false };
    try {
      await inTenant(A, (tx) =>
        facade().request(tx, A, {
          recipientUserId: USER_HI,
          templateKey: 'test.leave_approved',
          variables: { name: 'A', days: '3' },
          dedupeKey: 'task-3',
          critical: false,
        }),
      );
      await inTenant(A, (tx) =>
        facade().request(tx, A, {
          recipientUserId: USER_HI,
          templateKey: 'test.security_alert',
          variables: {},
          dedupeKey: 'signin-1',
          critical: false, // the template itself is critical
        }),
      );
    } finally {
      prefs = { allows: async () => true };
    }
    expect((await rows(A, 'task-3')).map((r) => [r.channel, r.status, r.suppress_reason])).toEqual([
      ['EMAIL', 'SUPPRESSED', 'PREFERENCE'],
      ['IN_APP', 'SUPPRESSED', 'PREFERENCE'],
    ]);
    expect((await rows(A, 'signin-1')).map((r) => [r.status, r.critical, r.locale])).toEqual([
      ['QUEUED', true, 'en'],
    ]);
    await inTenant(
      B,
      (tx) =>
        tx.$executeRaw`INSERT INTO app.notification_channel_configs (tenant_id, channel, enabled) VALUES (${B}::uuid, 'IN_APP', false)`,
    );
    await inTenant(B, (tx) =>
      facade().request(tx, B, {
        recipientUserId: USER_HI,
        templateKey: 'test.leave_approved',
        variables: { name: 'A', days: '3' },
        dedupeKey: 'task-4',
        critical: true,
      }),
    );
    expect((await rows(B, 'task-4')).map((r) => [r.channel, r.status, r.suppress_reason])).toEqual([
      ['EMAIL', 'QUEUED', null],
      ['IN_APP', 'SUPPRESSED', 'CHANNEL_DISABLED'],
    ]);
  });

  it('refuses undeclared variables, unknown templates / recipients / channels and long dedupe keys — and writes nothing', async () => {
    const base = {
      recipientUserId: USER_HI,
      templateKey: 'test.leave_approved',
      variables: { name: 'A', days: '1' } as Record<string, unknown>,
      dedupeKey: 'task-9',
      critical: false,
    };
    const run = (over: Partial<typeof base> & { channels?: string[] }) =>
      reason(inTenant(A, (tx) => facade().request(tx, A, { ...base, ...over } as never)));
    expect(await run({ variables: { name: 'A', salary: '9' } })).toBe('UNKNOWN_VARIABLE');
    expect(await run({ templateKey: 'test.none' })).toBe('UNKNOWN_TEMPLATE');
    expect(await run({ channels: ['PUSH_WEB'] })).toBe('UNKNOWN_TEMPLATE');
    expect(await run({ channels: ['SMS'] })).toBe('INVALID_REQUEST');
    expect(await run({ recipientUserId: '0193e0a0-0000-7000-8000-0000000000ff' })).toBe(
      'UNKNOWN_RECIPIENT',
    );
    expect(await run({ dedupeKey: 'd'.repeat(201) })).toBe('INVALID_REQUEST');
    expect(await rows(A, 'task-9')).toEqual([]);
  });

  it('a recipient from another tenant is not found (RLS through the caller tenant context)', async () => {
    await inTenant(B, async (tx) => {
      await tx.$executeRaw`INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
                           VALUES (${B}::uuid, '0193e0a0-0000-7000-8000-0000000000b9'::uuid, ${Buffer.alloc(32, 9)}, 1, 'INVITE')`;
    });
    expect(
      await reason(
        inTenant(A, (tx) =>
          facade().request(tx, A, {
            recipientUserId: '0193e0a0-0000-7000-8000-0000000000b9',
            templateKey: 'test.leave_approved',
            variables: {},
            dedupeKey: 'x-tenant',
            critical: false,
          }),
        ),
      ),
    ).toBe('UNKNOWN_RECIPIENT');
  });
});

// Integration (Docker): UserAdminService API-005 list, API-006 invite, API-007 detail, API-008 patch on PostgreSQL 16
// with the real migrations, RLS (app_rw + tenant context), SqlRoleAssignments and PgCredentialStore.
import { isProblemError, uuidv7 } from '@ems/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { UserAdminService } from '../application/user-admin-service.js';
import { startStack, type Stack } from './support/stack.js';

const META = { sourceChannel: 'API' as const, clientIp: '203.0.113.9', userAgent: 'vitest' };
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return isProblemError(e) ? e.code : `non-problem:${String(e)}`;
  }
  return 'NO_ERROR';
};

describe('UserAdminService on PostgreSQL', () => {
  let s: Stack;
  let svc: UserAdminService;
  let A: string;
  let B: string;
  let orgA: string;
  let adminRoleA: string;
  let viewerA: string;
  let adminA: string; // ACTIVE TENANT_ADMIN of A
  const ctxA = () => s.ctxFor(A, adminA);
  /** Tenant-scoped read as app_rw; the tenant is always `$1`. */
  const aq = <T = Record<string, unknown>>(sql: string, p: unknown[]) =>
    s.qt<T>(p[0] as string, sql, p);

  const dbUser = async (tenantId: string, id: string) =>
    (
      await aq<{
        status: string;
        version: number;
        person_id: string | null;
        idp_subject: string | null;
      }>(
        `SELECT status, version, person_id, idp_subject FROM app.user_accounts WHERE tenant_id=$1 AND id=$2`,
        [tenantId, id],
      )
    )[0];
  const openAssignments = async (tenantId: string, userId: string) =>
    Number(
      (
        await aq<{ n: number }>(
          `SELECT count(*)::int AS n FROM app.role_assignments WHERE tenant_id=$1 AND user_account_id=$2
              AND (effective_to IS NULL OR effective_to > CURRENT_DATE)`,
          [tenantId, userId],
        )
      )[0]?.n ?? 0,
    );
  const grant = (tenantId: string, userId: string, roleId: string) =>
    s.tenantTx(s.ctxFor(tenantId), (tx) =>
      s.roles.grant(
        tx,
        tenantId,
        userId,
        { roleId, scopeType: 'TENANT' },
        { grantedBy: 'SYSTEM', source: 'ADMIN' },
      ),
    );

  beforeAll(async () => {
    s = await startStack();
    svc = new UserAdminService(s.deps);
    ({ tenantId: A, orgId: orgA } = await s.seedTenant('acme'));
    ({ tenantId: B } = await s.seedTenant('beta'));
    adminRoleA = await s.seedRole(A, 'TENANT_ADMIN', { system: true });
    viewerA = await s.seedRole(A, 'VIEWER');
    adminA = await s.seedUser(A, { email: 'admin@acme.test', displayName: 'Ada Admin' });
    await grant(A, adminA, adminRoleA);
  });
  afterAll(async () => {
    await s?.stop();
  });
  beforeEach(() => {
    s.audit.entries.length = 0;
    s.outbox.events.length = 0;
    s.errors.length = 0;
    s.idp.calls.invitations.length = 0;
    s.idp.calls.blocked.clear();
    s.idp.calls.revokedUsers.length = 0;
    s.idp.failInvite = false;
  });

  describe('API-006 invite', () => {
    it('creates an INVITED user + person + encrypted e-mail, audits, emits EVT-005, invites at the IdP after commit', async () => {
      const u = await svc.invite(
        ctxA(),
        {
          email: 'New.Hire@Acme.test',
          displayName: '  New Hire ',
          locale: 'hi',
          roleAssignments: [{ roleId: viewerA, scopeType: 'TENANT' }],
        },
        META,
      );
      expect(u).toMatchObject({
        status: 'INVITED',
        source: 'INVITE',
        locale: 'hi',
        displayName: 'New Hire',
        version: 1,
      });
      expect(u.email).toBe('n***@acme.test'); // masked (no data.class_a.read)
      const row = await dbUser(A, u.id);
      expect(row).toMatchObject({ status: 'INVITED', idp_subject: null });
      expect(row?.person_id).toBeTruthy();
      // PII is ciphertext in the DB, never the plaintext e-mail.
      const pii = await aq<{ value_enc: Buffer; value_bidx: Buffer | null }>(
        `SELECT value_enc, value_bidx FROM app.person_pii WHERE tenant_id=$1 AND person_id=$2 AND field_key='email'`,
        [A, row?.person_id],
      );
      expect(pii).toHaveLength(1);
      // fake crypto embeds plaintext, so assert the stored form is the NORMALISED e-mail (lower-case)
      expect(pii[0]?.value_enc.toString()).toContain('new.hire@acme.test');
      expect(s.audit.entries.map((e) => [e.entry.action, e.entry.resourceId, e.actorId])).toEqual([
        ['identity.user.invite', u.id, adminA],
      ]);
      expect(s.audit.entries[0]?.entry).toMatchObject({
        sourceChannel: 'API',
        clientIp: '203.0.113.9',
        userAgent: 'vitest',
      });
      expect(s.outbox.types()).toEqual(['authz.role_assignment.changed', 'identity.user.invited']);
      expect(s.outbox.events[1]?.payload).toMatchObject({ userId: u.id, source: 'INVITE' });
      expect(s.outbox.events.every((e) => e.tenantId === A)).toBe(true);
      expect(s.idp.calls.invitations).toEqual([
        {
          orgExternalId: orgA,
          email: 'New.Hire@Acme.test',
          locale: 'hi',
          redirectUri: 'https://app.test/welcome',
        },
      ]);
      expect(await openAssignments(A, u.id)).toBe(1);
    });

    it('rejects a duplicate e-mail (case-insensitive) with CONFLICT_DUPLICATE and writes nothing', async () => {
      await svc.invite(ctxA(), { email: 'dup@acme.test', displayName: 'D', locale: 'en' }, META);
      s.outbox.events.length = 0;
      const before = Number(
        (
          await aq<{ n: number }>(`SELECT count(*)::int n FROM app.persons WHERE tenant_id=$1`, [A])
        )[0]?.n,
      );
      expect(
        await code(
          svc.invite(ctxA(), { email: 'DUP@acme.test', displayName: 'D2', locale: 'en' }, META),
        ),
      ).toBe('CONFLICT_DUPLICATE');
      expect(
        Number(
          (
            await aq<{ n: number }>(`SELECT count(*)::int n FROM app.persons WHERE tenant_id=$1`, [
              A,
            ])
          )[0]?.n,
        ),
      ).toBe(before);
      expect(s.outbox.events).toEqual([]);
    });

    it('allows the same e-mail in another tenant (uniqueness is per tenant)', async () => {
      await svc.invite(ctxA(), { email: 'shared@x.test', displayName: 'S', locale: 'en' }, META);
      const other = await svc.invite(
        s.ctxFor(B),
        { email: 'shared@x.test', displayName: 'S', locale: 'en' },
        META,
      );
      expect(other.status).toBe('INVITED');
      expect(s.idp.calls.invitations.at(-1)?.orgExternalId).toBe('org_beta');
    });

    it('an unknown / archived / other-tenant role fails the whole invite (no user, no person left behind)', async () => {
      const archived = await s.seedRole(A, 'OLD_ROLE', { status: 'ARCHIVED' });
      const foreign = await s.seedRole(B, 'B_ONLY');
      const count = async () =>
        Number(
          (
            await aq<{ n: number }>(
              `SELECT count(*)::int n FROM app.user_accounts WHERE tenant_id=$1`,
              [A],
            )
          )[0]?.n,
        );
      const persons = async () =>
        Number(
          (
            await aq<{ n: number }>(`SELECT count(*)::int n FROM app.persons WHERE tenant_id=$1`, [
              A,
            ])
          )[0]?.n,
        );
      const [u0, p0] = [await count(), await persons()];
      for (const roleId of [uuidv7(), archived, foreign]) {
        const email = `role-${roleId.slice(-6)}@acme.test`;
        expect(
          await code(
            svc.invite(
              ctxA(),
              {
                email,
                displayName: 'R',
                locale: 'en',
                roleAssignments: [{ roleId, scopeType: 'TENANT' }],
              },
              META,
            ),
          ),
          roleId,
        ).toBe('VALIDATION_FAILED');
      }
      expect([await count(), await persons()]).toEqual([u0, p0]);
      expect(s.outbox.events).toEqual([]);
      expect(s.idp.calls.invitations).toEqual([]);
    });

    it('is atomic: an audit failure rolls back user, person, assignments and outbox, and the IdP is never called', async () => {
      s.audit.failNext = true;
      const email = 'atomic@acme.test';
      await expect(
        svc.invite(
          ctxA(),
          {
            email,
            displayName: 'At',
            locale: 'en',
            roleAssignments: [{ roleId: viewerA, scopeType: 'TENANT' }],
          },
          META,
        ),
      ).rejects.toThrow('audit down');
      expect(
        await aq(
          `SELECT 1 FROM app.person_pii WHERE tenant_id=$1 AND convert_from(value_enc,'UTF8') LIKE '%atomic@acme.test'`,
          [A],
        ),
      ).toEqual([]);
      expect(s.idp.calls.invitations).toEqual([]);
    });

    it('an IdP invitation failure after commit is reported, not propagated; the user stays INVITED', async () => {
      s.idp.failInvite = true;
      const u = await svc.invite(
        ctxA(),
        { email: 'idpdown@acme.test', displayName: 'I', locale: 'en' },
        META,
      );
      expect(u.status).toBe('INVITED');
      expect(s.errors.map((e) => e.what)).toEqual(['idp.inviteUser']);
    });

    it('a tenant without an IdP organization still commits the invite and skips the IdP', async () => {
      const { tenantId: C } = await s.seedTenant('gamma');
      await s.controlRw.query(
        `UPDATE control.webhook_mappings SET status='REVOKED' WHERE tenant_id=$1`,
        [C],
      );
      const u = await svc.invite(
        s.ctxFor(C),
        { email: 'n@c.test', displayName: 'N', locale: 'en' },
        META,
      );
      expect(u.status).toBe('INVITED');
      expect(s.idp.calls.invitations).toEqual([]);
    });

    it('a re-invite of a revoked (DEACTIVATED, never-linked) address succeeds (migration 0016 + partial unique index)', async () => {
      const first = await svc.invite(
        ctxA(),
        { email: 'again@acme.test', displayName: 'Again', locale: 'en' },
        META,
      );
      const v = first.version;
      const revoked = await svc.patch(ctxA(), first.id, { status: 'DEACTIVATED' }, [v], META);
      expect(revoked.status).toBe('DEACTIVATED');
      const second = await svc.invite(
        ctxA(),
        { email: 'again@acme.test', displayName: 'Again', locale: 'en' },
        META,
      );
      expect(second.id).not.toBe(first.id);
      expect(second.status).toBe('INVITED');
    });

    it('grants are idempotent per identical open assignment and EVT-008 fires once per created assignment', async () => {
      const u = await svc.invite(
        ctxA(),
        {
          email: 'twice@acme.test',
          displayName: 'T',
          locale: 'en',
          roleAssignments: [
            { roleId: viewerA, scopeType: 'TENANT' },
            { roleId: viewerA, scopeType: 'TENANT' },
          ],
        },
        META,
      );
      expect(await openAssignments(A, u.id)).toBe(1);
      expect(s.outbox.types().filter((t) => t === 'authz.role_assignment.changed')).toHaveLength(1);
    });
  });

  describe('API-005 list / API-007 detail', () => {
    it('lists only the caller tenant, keyset-paginates in id order, filters by status, masks e-mail unless allowed', async () => {
      const { tenantId: L } = await s.seedTenant('lister');
      const ids: string[] = [];
      for (let i = 0; i < 5; i++)
        ids.push(
          await s.seedUser(L, {
            email: `u${String(i)}@l.test`,
            status: i % 2 ? 'SUSPENDED' : 'ACTIVE',
          }),
        );
      await s.seedUser(A, { email: 'other-tenant-row@acme.test' });
      const ctx = s.ctxFor(L);
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const p = await svc.list(ctx, { limit: 2, cursor }, false);
        seen.push(...p.items.map((i) => i.id));
        expect(p.items.every((i) => /^[a-z]\*\*\*@l\.test$/.test(i.email ?? ''))).toBe(true);
        expect(p.unmaskedCount).toBe(0);
        cursor = p.nextCursor ?? undefined;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(seen).toEqual([...ids].sort());
      const susp = await svc.list(ctx, { status: 'SUSPENDED' }, true);
      expect(susp.items).toHaveLength(2);
      expect(
        susp.items.every((i) => i.status === 'SUSPENDED' && /^u\d@l\.test$/.test(i.email ?? '')),
      ).toBe(true);
      expect(susp.unmaskedCount).toBe(2);
    });

    it('clamps the page size to 1..200 and rejects a forged cursor', async () => {
      const ctx = ctxA();
      expect((await svc.list(ctx, { limit: 0 }, false)).items.length).toBeGreaterThanOrEqual(1);
      expect(
        await code(svc.list(ctx, { cursor: Buffer.from('x').toString('base64url') }, false)),
      ).toBe('VALIDATION_FAILED');
    });

    it('detail is tenant scoped: another tenant gets NOT_FOUND_RESOURCE, and a missing id likewise', async () => {
      expect((await svc.get(ctxA(), adminA, true)).email).toBe('admin@acme.test');
      expect((await svc.get(ctxA(), adminA, false)).email).toBe('a***@acme.test');
      expect(await code(svc.get(s.ctxFor(B), adminA, true))).toBe('NOT_FOUND_RESOURCE');
      expect(await code(svc.get(ctxA(), uuidv7(), true))).toBe('NOT_FOUND_RESOURCE');
    });

    it('a never-linked INVITED row without a person (provisioned shape) renders null name/e-mail', async () => {
      const id = await s.seedUser(A, {
        email: 'noperson@acme.test',
        status: 'INVITED',
        withPerson: false,
      });
      const d = await svc.get(ctxA(), id, true);
      expect(d).toMatchObject({ personId: null, email: null, displayName: null, locale: null });
    });
  });

  describe('API-008 patch', () => {
    const fresh = async (status: 'ACTIVE' | 'SUSPENDED' | 'INVITED' = 'ACTIVE') => {
      const id = await s.seedUser(A, { email: `p-${uuidv7().slice(-10)}@acme.test`, status });
      return { id, v: (await dbUser(A, id))?.version as number };
    };

    it('ACTIVE -> SUSPENDED: CAS version bump, audit with reason, EVT-007, no assignment change', async () => {
      const { id, v } = await fresh();
      await grant(A, id, viewerA);
      const u = await svc.patch(ctxA(), id, { status: 'SUSPENDED' }, [v], META);
      expect(u).toMatchObject({ status: 'SUSPENDED', version: v + 1 });
      expect(s.audit.entries.map((e) => [e.entry.action, e.entry.reason])).toEqual([
        ['identity.user.update', 'status ACTIVE to SUSPENDED'],
      ]);
      expect(s.outbox.events.map((e) => [e.eventType, e.payload['newStatus']])).toEqual([
        ['identity.user.deactivated', 'SUSPENDED'],
      ]);
      expect(await openAssignments(A, id)).toBe(1); // only DEACTIVATED ends assignments (§5.2.8)
    });

    it('If-Match: stale version -> CONFLICT_VERSION_MISMATCH and nothing changes; any listed version is accepted', async () => {
      const { id, v } = await fresh();
      expect(await code(svc.patch(ctxA(), id, { status: 'SUSPENDED' }, [v + 5], META))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      expect((await dbUser(A, id))?.status).toBe('ACTIVE');
      expect(s.outbox.events).toEqual([]);
      const u = await svc.patch(ctxA(), id, { status: 'SUSPENDED' }, [v + 5, v], META);
      expect(u.status).toBe('SUSPENDED');
    });

    it('two concurrent patches with the same If-Match: exactly one wins (row lock + CAS)', async () => {
      const { id, v } = await fresh();
      const r = await Promise.allSettled([
        svc.patch(ctxA(), id, { status: 'SUSPENDED' }, [v], META),
        svc.patch(ctxA(), id, { status: 'DEACTIVATED' }, [v], META),
      ]);
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const lost = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
      expect((lost.reason as { code: string }).code).toBe('CONFLICT_VERSION_MISMATCH');
      expect((await dbUser(A, id))?.version).toBe(v + 1);
    });

    it('SUSPENDED -> ACTIVE unblocks the subject at the IdP after commit', async () => {
      const { id, v } = await fresh('SUSPENDED');
      const sub = (await dbUser(A, id))?.idp_subject as string;
      const u = await svc.patch(ctxA(), id, { status: 'ACTIVE' }, [v], META);
      expect(u.status).toBe('ACTIVE');
      expect(s.idp.calls.blocked.get(sub)).toBe(false);
      expect(s.outbox.events).toEqual([]); // no EVT-007 for re-activation
    });

    it('DEACTIVATED ends every role assignment of the user (§5.2.8), emits EVT-007', async () => {
      const { id, v } = await fresh();
      await grant(A, id, viewerA);
      expect(await openAssignments(A, id)).toBe(1);
      await svc.patch(ctxA(), id, { status: 'DEACTIVATED' }, [v], META);
      expect(s.outbox.types()).toContain('identity.user.deactivated');
      // DB CHECK (DB-030) requires effective_to > effective_from, so an assignment that started today can only be
      // ended at effective_from + 1 (CONF-IMPL-R0-27). It is closed (effective_to set), never left open-ended; the
      // deactivated account cannot authenticate, so no principal is resolved from it.
      const rows = await aq<{ ok: boolean; open_ended: boolean }>(
        `SELECT (effective_to = effective_from + 1) AS ok, (effective_to IS NULL) AS open_ended
           FROM app.role_assignments WHERE tenant_id=$1 AND user_account_id=$2`,
        [A, id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.open_ended).toBe(false);
      expect(rows[0]?.ok).toBe(true);
    });

    it('illegal transitions: INVITED->ACTIVE and anything out of DEACTIVATED are CONFLICT_STATE', async () => {
      const inv = await fresh('INVITED');
      expect(await code(svc.patch(ctxA(), inv.id, { status: 'ACTIVE' }, [inv.v], META))).toBe(
        'CONFLICT_STATE',
      );
      const act = await fresh();
      const d = await svc.patch(ctxA(), act.id, { status: 'DEACTIVATED' }, [act.v], META);
      expect(await code(svc.patch(ctxA(), act.id, { status: 'ACTIVE' }, [d.version], META))).toBe(
        'CONFLICT_STATE',
      );
      expect(
        await code(svc.patch(ctxA(), act.id, { status: 'SUSPENDED' }, [d.version], META)),
      ).toBe('CONFLICT_STATE');
    });

    it('revoking an INVITED account that never linked an IdP subject/person works (D-05, migration 0016)', async () => {
      const id = await s.seedUser(A, {
        email: `rv-${uuidv7().slice(-8)}@acme.test`,
        status: 'INVITED',
      });
      const v = (await dbUser(A, id))?.version as number;
      const u = await svc.patch(ctxA(), id, { status: 'DEACTIVATED' }, [v], META);
      expect(u.status).toBe('DEACTIVATED');
      expect((await dbUser(A, id))?.idp_subject).toBeNull();
    });

    it('the last ACTIVE TENANT_ADMIN cannot be suspended or deactivated (DOMAIN_LAST_ADMIN); with a second admin it can', async () => {
      const { tenantId: T2 } = await s.seedTenant('lastadmin');
      const role = await s.seedRole(T2, 'TENANT_ADMIN', { system: true });
      const a1 = await s.seedUser(T2, { email: 'a1@t2.test' });
      await grant(T2, a1, role);
      const v1 = (await dbUser(T2, a1))?.version as number;
      const ctx = s.ctxFor(T2, a1);
      expect(await code(svc.patch(ctx, a1, { status: 'SUSPENDED' }, [v1], META))).toBe(
        'DOMAIN_LAST_ADMIN',
      );
      expect(await code(svc.patch(ctx, a1, { status: 'DEACTIVATED' }, [v1], META))).toBe(
        'DOMAIN_LAST_ADMIN',
      );
      expect((await dbUser(T2, a1))?.status).toBe('ACTIVE');
      const a2 = await s.seedUser(T2, { email: 'a2@t2.test' });
      await grant(T2, a2, role);
      expect((await svc.patch(ctx, a1, { status: 'SUSPENDED' }, [v1], META)).status).toBe(
        'SUSPENDED',
      );
      // a1 is now SUSPENDED so a2 is the last ACTIVE admin
      const v2 = (await dbUser(T2, a2))?.version as number;
      expect(await code(svc.patch(ctx, a2, { status: 'DEACTIVATED' }, [v2], META))).toBe(
        'DOMAIN_LAST_ADMIN',
      );
    });

    it('locale patch updates persons.locale and bumps the user version; audits without a status reason', async () => {
      const { id, v } = await fresh();
      const u = await svc.patch(ctxA(), id, { locale: 'hi' }, [v], META);
      expect(u).toMatchObject({ locale: 'hi', version: v + 1, status: 'ACTIVE' });
      expect(s.audit.entries.map((e) => [e.entry.action, e.entry.reason])).toEqual([
        ['identity.user.update', undefined],
      ]);
      expect(s.outbox.events).toEqual([]);
    });

    it('status + locale in one patch applies both with a single version bump', async () => {
      const { id, v } = await fresh();
      const u = await svc.patch(ctxA(), id, { status: 'SUSPENDED', locale: 'hi' }, [v], META);
      expect(u).toMatchObject({ status: 'SUSPENDED', locale: 'hi', version: v + 1 });
    });

    it('a no-op status (same status) does not bump the version or emit events', async () => {
      const { id, v } = await fresh();
      const u = await svc.patch(ctxA(), id, { status: 'ACTIVE' }, [v], META);
      expect(u.version).toBe(v);
      expect(s.audit.entries).toEqual([]);
      expect(s.outbox.events).toEqual([]);
    });

    it("tenant isolation: tenant B cannot patch tenant A's user (NOT_FOUND) and A's row is untouched", async () => {
      const { id, v } = await fresh();
      expect(await code(svc.patch(s.ctxFor(B), id, { status: 'SUSPENDED' }, [v], META))).toBe(
        'NOT_FOUND_RESOURCE',
      );
      expect((await dbUser(A, id))?.status).toBe('ACTIVE');
    });

    it('a failed audit rolls the status change back', async () => {
      const { id, v } = await fresh();
      s.audit.failNext = true;
      await expect(svc.patch(ctxA(), id, { status: 'SUSPENDED' }, [v], META)).rejects.toThrow(
        'audit down',
      );
      expect(await dbUser(A, id)).toMatchObject({ status: 'ACTIVE', version: v });
    });
  });

  describe('JOB-020 revokeUserSessions', () => {
    it('no-ops for a user without an IdP subject; revokes sessions and blocks a SUSPENDED/DEACTIVATED user; only revokes for ACTIVE', async () => {
      const inv = await s.seedUser(A, {
        email: `j1-${uuidv7().slice(-8)}@acme.test`,
        status: 'INVITED',
      });
      await svc.revokeUserSessions(ctxA(), inv);
      expect(s.idp.calls.revokedUsers).toEqual([]);

      const act = await s.seedUser(A, {
        email: `j2-${uuidv7().slice(-8)}@acme.test`,
        subject: 'sub-j2',
      });
      await svc.revokeUserSessions(ctxA(), act);
      expect(s.idp.calls.revokedUsers).toEqual([{ orgExternalId: orgA, subject: 'sub-j2' }]);
      expect(s.idp.calls.blocked.has('sub-j2')).toBe(false);

      const sus = await s.seedUser(A, {
        email: `j3-${uuidv7().slice(-8)}@acme.test`,
        subject: 'sub-j3',
        status: 'SUSPENDED',
      });
      await svc.revokeUserSessions(ctxA(), sus);
      expect(s.idp.calls.blocked.get('sub-j3')).toBe(true);
    });

    it("cannot revoke another tenant's user", async () => {
      expect(await code(svc.revokeUserSessions(s.ctxFor(B), adminA))).toBe('NOT_FOUND_RESOURCE');
    });
  });
});

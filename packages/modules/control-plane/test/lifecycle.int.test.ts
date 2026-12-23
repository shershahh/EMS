// Integration test (needs Docker): S02-C2b tenant lifecycle + two-person approvals on PostgreSQL 16 with
// the §6.2.1 roles and all migrations, as `control_rw` (LLD-R0-TEST-042 service half, TEST-046).
// Asserts the atomic fan-out of a transition (tenant row, history, platform audit chain, EVT-001 outbox),
// optimistic concurrency, the two-person rules, emergency lock + post-hoc review, expiry, and rollback.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { verifyChain, type ChainLink, type PlatformAuditRow } from '@ems/audit';
import { EVENT_CATALOG } from '@ems/contracts';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { ProblemError, uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  LifecycleService,
  type DecisionRequest,
  type TransitionRequest,
} from '../application/lifecycle-service.js';
import type { TenantStatus } from '../domain/capability-policy.js';
import { pgControlTx } from '../infrastructure/pg-control-tx.js';
import type { TenantStatusPublisher } from '../ports/index.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

describe('S02-C2b LifecycleService on control.* (control_rw)', () => {
  let postgres: StartedPostgreSqlContainer;
  let controlRw: pg.Pool;
  let admin: pg.Pool;
  let svc: LifecycleService;
  const published: { tenantId: string; status: string; version: bigint }[] = [];
  let publisherFails = false;
  const publisher: TenantStatusPublisher = {
    publish: (tenantId, s) => {
      if (publisherFails) return Promise.reject(new Error('redis down'));
      published.push({ tenantId, status: s.status, version: s.statusVersion });
      return Promise.resolve();
    },
  };
  let op1: string;
  let op2: string;
  let sre: string;

  const code = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
    }
    return 'NO_ERROR';
  };

  async function operator(roles: string[], status = 'ACTIVE'): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status)
       VALUES ($1, $2, 'Op', $3, $4)`,
      [id, `sub-${id}`, roles, status],
    );
    return id;
  }

  async function tenant(
    status: TenantStatus,
    o: { before?: TenantStatus; complete?: boolean; entity?: boolean } = {},
  ): Promise<string> {
    const id = uuidv7();
    const entity = o.entity ?? true;
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status, status_before_lock, verified_entity_type, verified_entity_ref)
       VALUES ($1, $2, 'Fixture Pvt Ltd', $3, $4, $5, $6)`,
      [
        id,
        `t-${id.slice(-12)}`,
        status,
        status === 'SECURITY_LOCK' ? (o.before ?? 'ACTIVE') : null,
        entity ? 'DOMAIN' : null,
        entity ? `${id}.example.test` : null,
      ],
    );
    if (o.complete ?? true)
      await controlRw.query(
        `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ($1, 'COMPLETE')`,
        [id],
      );
    return id;
  }

  const req = (
    tenantId: string,
    target: TenantStatus,
    o: Partial<TransitionRequest> & { v?: number } = {},
  ): TransitionRequest => {
    const { v, ...rest } = o;
    return {
      tenantId,
      target,
      reason: 'because the contract says so',
      expectedStatusVersion: v ?? 1,
      actor: { type: 'PLATFORM_OPERATOR', id: op1 },
      correlationId: `corr-${randomBytes(4).toString('hex')}`,
      ...rest,
    };
  };
  const dec = (
    approvalId: string,
    operatorId: string,
    o: Partial<DecisionRequest> = {},
  ): DecisionRequest => ({
    approvalId,
    operatorId,
    decision: 'APPROVE',
    comment: 'ok',
    expectedVersion: 1,
    correlationId: 'c',
    ...o,
  });
  const needApproval = async (p: Promise<{ kind: string }>) => {
    const out = (await p) as Awaited<ReturnType<LifecycleService['requestTransition']>>;
    if (out.kind !== 'APPROVAL_REQUIRED') throw new Error('expected an approval request');
    return out.approval;
  };

  const row = async (id: string) =>
    (
      await admin.query<{ status: string; before: string | null; v: string }>(
        `SELECT status, status_before_lock AS before, status_version::text AS v FROM control.tenants WHERE id = $1`,
        [id],
      )
    ).rows[0]!;
  const count = async (sql: string, p: unknown[]) =>
    Number((await admin.query<{ n: string }>(sql, p)).rows[0]!.n);
  const historyCount = (t: string) =>
    count(`SELECT count(*) n FROM control.tenant_status_history WHERE tenant_id = $1`, [t]);

  async function chainOk(): Promise<number> {
    const { rows } = await admin.query<Record<string, unknown>>(
      `SELECT seq::int AS seq, actor_type, actor_id, action, target_tenant_id, resource_type, resource_id, detail,
              correlation_id, host(source_ip) AS source_ip,
              to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
              encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
         FROM control.platform_audit_events ORDER BY seq`,
    );
    const links = rows.map((r) => {
      const { prev_hash, hash, ...rest } = r;
      return { row: rest, prev_hash, hash } as unknown as ChainLink<PlatformAuditRow>;
    });
    const v = verifyChain(links);
    expect(v.ok, JSON.stringify(v)).toBe(true);
    return links.length;
  }

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer('postgres:16.16-alpine')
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
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 8 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    svc = new LifecycleService({ tx: pgControlTx(controlRw), publisher });
    [op1, op2, sre] = await Promise.all([
      operator(['SUPER_ADMIN']),
      operator(['SUPER_ADMIN']),
      operator(['PLATFORM_SRE']),
    ]);
  }, 180_000);

  afterAll(async () => {
    await controlRw?.end();
    await admin?.end();
    await postgres?.stop();
  });

  describe('immediate transitions', () => {
    it('TL-01 writes tenant, history, platform audit and an EVT-001 outbox row atomically, then publishes the kill-switch', async () => {
      const t = await tenant('PROVISIONED');
      const out = await svc.requestTransition(req(t, 'ACTIVE'));
      expect(out).toMatchObject({
        kind: 'APPLIED',
        tenant: { status: 'ACTIVE', statusVersion: 2n },
      });
      expect(await row(t)).toMatchObject({ status: 'ACTIVE', before: null, v: '2' });
      const h = await admin.query(
        `SELECT * FROM control.tenant_status_history WHERE tenant_id = $1`,
        [t],
      );
      expect(h.rows).toHaveLength(1);
      expect(h.rows[0]).toMatchObject({
        from_status: 'PROVISIONED', to_status: 'ACTIVE', status_version: '2', transition_id: 'TL-01',
        actor_type: 'PLATFORM_OPERATOR', actor_id: op1, approval_id: null, emergency: false,
      }); // prettier-ignore
      const a = await admin.query(
        `SELECT action, actor_id FROM control.platform_audit_events WHERE target_tenant_id = $1`,
        [t],
      );
      expect(a.rows).toEqual([{ action: 'tenant.transition.TL-01', actor_id: op1 }]);
      const o = await admin.query(
        `SELECT event_type, event_version, seq::int AS seq, payload, published_at FROM control.outbox_events WHERE tenant_id = $1`,
        [t],
      );
      expect(o.rows).toHaveLength(1);
      expect(o.rows[0]).toMatchObject({
        event_type: 'control.tenant.status_changed', event_version: 1, seq: 1, published_at: null,
        payload: { tenantId: t, fromStatus: 'PROVISIONED', toStatus: 'ACTIVE', statusVersion: 2, transitionId: 'TL-01', emergency: false },
      }); // prettier-ignore
      expect(published.at(-1)).toEqual({ tenantId: t, status: 'ACTIVE', version: 2n });
      await chainOk();
    });

    it('the stored EVT-001 payload parses against the frozen catalog schema', async () => {
      const t = await tenant('TRIAL');
      await svc.requestTransition(req(t, 'ACTIVE'));
      const { rows } = await admin.query<{ payload: unknown }>(
        `SELECT payload FROM control.outbox_events WHERE tenant_id = $1`,
        [t],
      );
      const def = EVENT_CATALOG.find((e) => e.eventType === 'control.tenant.status_changed')!;
      expect(() => def.schema.parse(rows[0]!.payload)).not.toThrow();
    });

    it('outbox seq increases per tenant aggregate across transitions', async () => {
      const t = await tenant('TRIAL');
      await svc.requestTransition(req(t, 'ACTIVE', { v: 1 }));
      await svc.requestTransition(req(t, 'OFFBOARDING', { v: 2 }));
      const { rows } = await admin.query<{ seq: number }>(
        `SELECT seq::int AS seq FROM control.outbox_events WHERE tenant_id = $1 ORDER BY seq`,
        [t],
      );
      expect(rows.map((r) => r.seq)).toEqual([1, 2]);
    });

    it('TL-01 guard: needs a COMPLETE provisioning job and a verified entity (nothing written on refusal)', async () => {
      const noJob = await tenant('PROVISIONED', { complete: false });
      expect(await code(svc.requestTransition(req(noJob, 'ACTIVE')))).toBe(
        'CONTROL_TRANSITION_INVALID',
      );
      const noEntity = await tenant('PROVISIONED', { entity: false });
      expect(await code(svc.requestTransition(req(noEntity, 'TRIAL')))).toBe(
        'CONTROL_TRANSITION_INVALID',
      );
      expect(await row(noJob)).toMatchObject({ status: 'PROVISIONED', v: '1' });
      expect(
        await count(`SELECT count(*) n FROM control.outbox_events WHERE tenant_id = $1`, [noJob]),
      ).toBe(0);
    });

    it('stale expectedStatusVersion → CONFLICT_VERSION_MISMATCH; unknown tenant → NOT_FOUND_RESOURCE', async () => {
      const t = await tenant('TRIAL');
      expect(await code(svc.requestTransition(req(t, 'ACTIVE', { v: 7 })))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      expect(await code(svc.requestTransition(req(uuidv7(), 'ACTIVE')))).toBe('NOT_FOUND_RESOURCE');
      expect(await row(t)).toMatchObject({ status: 'TRIAL', v: '1' });
    });

    it('operators: PLATFORM_SRE, DISABLED and unknown operators are refused (AUTHZ_FORBIDDEN)', async () => {
      const t = await tenant('TRIAL');
      const disabled = await operator(['SUPER_ADMIN'], 'DISABLED');
      for (const id of [sre, disabled, uuidv7()])
        expect(
          await code(
            svc.requestTransition(req(t, 'ACTIVE', { actor: { type: 'PLATFORM_OPERATOR', id } })),
          ),
        ).toBe('AUTHZ_FORBIDDEN');
      expect(await row(t)).toMatchObject({ status: 'TRIAL' });
    });

    it('rule errors and bad input never touch the row', async () => {
      const t = await tenant('ACTIVE');
      expect(await code(svc.requestTransition(req(t, 'TRIAL')))).toBe('CONTROL_TRANSITION_INVALID');
      expect(await code(svc.requestTransition(req(t, 'PAST_DUE')))).toBe(
        'CONTROL_TRANSITION_NOT_AVAILABLE',
      );
      expect(await code(svc.requestTransition(req(t, 'OFFBOARDING', { reason: 'ab' })))).toBe(
        'VALIDATION_FAILED',
      );
      expect(await code(svc.requestTransition(req(t, 'OFFBOARDING', { v: 0 })))).toBe(
        'VALIDATION_FAILED',
      );
      expect(await row(t)).toMatchObject({ status: 'ACTIVE', v: '1' });
    });

    it('a billing actor drives TL-03 and TL-04 (history actor_type BILLING, SYSTEM in the platform audit)', async () => {
      const t = await tenant('ACTIVE');
      const b = { type: 'BILLING' as const, id: 'invoice-1' };
      await svc.requestTransition(req(t, 'PAST_DUE', { v: 1, actor: b }));
      await svc.requestTransition(req(t, 'ACTIVE', { v: 2, actor: b }));
      const h = await admin.query(
        `SELECT transition_id, actor_type FROM control.tenant_status_history WHERE tenant_id = $1 ORDER BY status_version`,
        [t],
      );
      expect(h.rows).toEqual([
        { transition_id: 'TL-03', actor_type: 'BILLING' },
        { transition_id: 'TL-04', actor_type: 'BILLING' },
      ]);
      const a = await admin.query(
        `SELECT actor_type, actor_id FROM control.platform_audit_events WHERE target_tenant_id = $1 LIMIT 1`,
        [t],
      );
      expect(a.rows[0]).toEqual({ actor_type: 'SYSTEM', actor_id: 'billing:invoice-1' });
    });

    it('TL-05 is deferred while a payroll run is in flight', async () => {
      const t = await tenant('PAST_DUE');
      const busy = new LifecycleService({
        tx: pgControlTx(controlRw),
        publisher,
        payroll: { hasActiveRun: () => Promise.resolve(true) },
      });
      expect(await code(busy.requestTransition(req(t, 'RESTRICTED')))).toBe('CONFLICT_STATE');
      expect(await row(t)).toMatchObject({ status: 'PAST_DUE' });
      await svc.requestTransition(req(t, 'RESTRICTED'));
      expect(await row(t)).toMatchObject({ status: 'RESTRICTED' });
    });

    it('a failing kill-switch publish does not fail or undo the transition (relay recovers it)', async () => {
      const t = await tenant('TRIAL');
      const errors: unknown[] = [];
      const s = new LifecycleService({
        tx: pgControlTx(controlRw),
        publisher,
        onPublishError: (_id, e) => errors.push(e),
      });
      publisherFails = true;
      try {
        await s.requestTransition(req(t, 'ACTIVE'));
      } finally {
        publisherFails = false;
      }
      expect(errors).toHaveLength(1);
      expect(await row(t)).toMatchObject({ status: 'ACTIVE', v: '2' });
      expect(
        await count(
          `SELECT count(*) n FROM control.outbox_events WHERE tenant_id = $1 AND published_at IS NULL`,
          [t],
        ),
      ).toBe(1);
    });

    it('concurrent requests on the same version: exactly one wins, the rest get 412', async () => {
      const t = await tenant('TRIAL');
      const results = await Promise.all([
        code(svc.requestTransition(req(t, 'ACTIVE'))),
        code(svc.requestTransition(req(t, 'ACTIVE'))),
        code(svc.requestTransition(req(t, 'ACTIVE'))),
      ]);
      expect(results.filter((r) => r === 'NO_ERROR')).toHaveLength(1);
      expect(results.filter((r) => r === 'CONFLICT_VERSION_MISMATCH')).toHaveLength(2);
      expect(await row(t)).toMatchObject({ status: 'ACTIVE', v: '2' });
      expect(await historyCount(t)).toBe(1);
    });

    it('rollback: a failure after the status update (platform audit write) undoes tenant, history and outbox', async () => {
      const t = await tenant('TRIAL');
      await admin.query(`
        CREATE OR REPLACE FUNCTION control.test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'injected audit failure'; END $$;
        CREATE TRIGGER test_fail_audit BEFORE INSERT ON control.platform_audit_events
          FOR EACH ROW EXECUTE FUNCTION control.test_fail_audit();`);
      const before = await count(`SELECT count(*) n FROM control.platform_audit_events`, []);
      try {
        expect(await code(svc.requestTransition(req(t, 'ACTIVE')))).toMatch(
          /^OTHER:.*injected audit failure/,
        );
      } finally {
        await admin.query(
          `DROP TRIGGER test_fail_audit ON control.platform_audit_events; DROP FUNCTION control.test_fail_audit()`,
        );
      }
      expect(await row(t)).toMatchObject({ status: 'TRIAL', v: '1' });
      expect(await historyCount(t)).toBe(0);
      expect(
        await count(`SELECT count(*) n FROM control.outbox_events WHERE tenant_id = $1`, [t]),
      ).toBe(0);
      expect(await count(`SELECT count(*) n FROM control.platform_audit_events`, [])).toBe(before);
    });
  });

  describe('TL-10 security lock / TL-12 unlock — two-person approval (TEST-046)', () => {
    it('request → approval; the tenant is untouched until a SECOND operator approves', async () => {
      const t = await tenant('ACTIVE');
      const approval = await needApproval(svc.requestTransition(req(t, 'SECURITY_LOCK')));
      expect(approval).toMatchObject({
        actionType: 'TENANT_SECURITY_LOCK',
        status: 'PENDING',
        requestedBy: op1,
        version: 1,
      });
      expect(await row(t)).toMatchObject({ status: 'ACTIVE', v: '1' });

      expect(await code(svc.decide(dec(approval.id, op1, { comment: 'self' })))).toBe(
        'AUTHZ_SOD_VIOLATION',
      );
      expect(await code(svc.decide(dec(approval.id, sre)))).toBe('AUTHZ_FORBIDDEN');
      expect(await row(t)).toMatchObject({ status: 'ACTIVE' });

      const done = await svc.decide(dec(approval.id, op2, { comment: 'confirmed incident' }));
      expect(done).toMatchObject({ status: 'EXECUTED', decidedBy: op2, version: 3 });
      expect(done.payload).toMatchObject({ decisionComment: 'confirmed incident' });
      expect(await row(t)).toMatchObject({ status: 'SECURITY_LOCK', before: 'ACTIVE', v: '2' });
      const h = await admin.query(
        `SELECT transition_id, approval_id, actor_id, emergency FROM control.tenant_status_history WHERE tenant_id = $1`,
        [t],
      );
      expect(h.rows).toEqual([
        { transition_id: 'TL-10', approval_id: approval.id, actor_id: op2, emergency: false },
      ]);
      expect(published.at(-1)).toEqual({ tenantId: t, status: 'SECURITY_LOCK', version: 2n });
      const acts = await admin.query<{ action: string }>(
        `SELECT action FROM control.platform_audit_events WHERE target_tenant_id = $1 ORDER BY seq`,
        [t],
      );
      expect(acts.rows.map((r) => r.action)).toEqual([
        'approval.requested',
        'approval.approved',
        'tenant.transition.TL-10',
      ]);
      await chainOk();
    });

    it('a second open lock request for the tenant is a duplicate', async () => {
      const t = await tenant('ACTIVE');
      await svc.requestTransition(req(t, 'SECURITY_LOCK'));
      expect(
        await code(
          svc.requestTransition(
            req(t, 'SECURITY_LOCK', { actor: { type: 'PLATFORM_OPERATOR', id: op2 } }),
          ),
        ),
      ).toBe('CONFLICT_DUPLICATE');
    });

    it('reject: no status change, REJECTED; deciding again → CONFLICT_STATE', async () => {
      const t = await tenant('ACTIVE');
      const a = await needApproval(svc.requestTransition(req(t, 'SECURITY_LOCK')));
      const r = await svc.decide(dec(a.id, op2, { decision: 'REJECT', comment: 'not warranted' }));
      expect(r).toMatchObject({ status: 'REJECTED', decidedBy: op2 });
      expect(await row(t)).toMatchObject({ status: 'ACTIVE', v: '1' });
      expect(await code(svc.decide(dec(a.id, op2, { expectedVersion: r.version })))).toBe(
        'CONFLICT_STATE',
      );
    });

    it('stale approval version → 412; unknown approval → 404', async () => {
      const t = await tenant('ACTIVE');
      const a = await needApproval(svc.requestTransition(req(t, 'SECURITY_LOCK')));
      expect(await code(svc.decide(dec(a.id, op2, { expectedVersion: 9 })))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      expect(await code(svc.decide(dec(uuidv7(), op2)))).toBe('NOT_FOUND_RESOURCE');
    });

    it('an expired approval cannot be decided: it is marked EXPIRED and the tenant is untouched', async () => {
      const t = await tenant('ACTIVE');
      const a = await needApproval(svc.requestTransition(req(t, 'SECURITY_LOCK')));
      await admin.query(
        `UPDATE control.approval_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`,
        [a.id],
      );
      expect(await code(svc.decide(dec(a.id, op2)))).toBe('CONFLICT_STATE');
      expect((await svc.getApproval(a.id)).status).toBe('EXPIRED');
      expect(await row(t)).toMatchObject({ status: 'ACTIVE' });
    });

    it('expirePending sweeps due PENDING approvals only, once', async () => {
      const due = await needApproval(
        svc.requestTransition(req(await tenant('ACTIVE'), 'SECURITY_LOCK')),
      );
      const fresh = await needApproval(
        svc.requestTransition(req(await tenant('ACTIVE'), 'SECURITY_LOCK')),
      );
      await admin.query(
        `UPDATE control.approval_requests SET expires_at = now() - interval '1 second' WHERE id = $1`,
        [due.id],
      );
      const ids = await svc.expirePending('sweep-1');
      expect(ids).toContain(due.id);
      expect(ids).not.toContain(fresh.id);
      expect((await svc.getApproval(fresh.id)).status).toBe('PENDING');
      expect(await svc.expirePending('sweep-2')).not.toContain(due.id);
    });

    it('concurrent approvals of one request: exactly one executes; the tenant locks once', async () => {
      const t = await tenant('RESTRICTED');
      const a = await needApproval(svc.requestTransition(req(t, 'SECURITY_LOCK')));
      const op3 = await operator(['SUPER_ADMIN']);
      const res = await Promise.all([
        code(svc.decide(dec(a.id, op2))),
        code(svc.decide(dec(a.id, op3))),
      ]);
      expect(res.sort()).toEqual(['CONFLICT_VERSION_MISMATCH', 'NO_ERROR']);
      expect(await row(t)).toMatchObject({ status: 'SECURITY_LOCK', before: 'RESTRICTED', v: '2' });
      expect(await historyCount(t)).toBe(1);
    });

    it('execution that the state no longer permits → EXECUTION_FAILED (decision kept, nothing applied), stays retryable', async () => {
      const t = await tenant('ACTIVE');
      const a = await needApproval(svc.requestTransition(req(t, 'SECURITY_LOCK')));
      // drift: the tenant reaches a terminal state before the approval is decided
      await admin.query(
        `UPDATE control.tenants SET status = 'PURGED', status_version = status_version + 1 WHERE id = $1`,
        [t],
      );
      const r = await svc.decide(dec(a.id, op2));
      expect(r.status).toBe('EXECUTION_FAILED');
      expect(r.decidedBy).toBe(op2);
      expect(String(r.payload.executionError)).toMatch(/PURGED/);
      expect(await row(t)).toMatchObject({ status: 'PURGED' });
      expect(await historyCount(t)).toBe(0);
      expect((await svc.retryExecution(r.id, op1, 'retry-1')).status).toBe('EXECUTION_FAILED');
    });

    it('TL-12 unlock: approval restores status_before_lock, clears it, and bumps the version', async () => {
      const t = await tenant('SECURITY_LOCK', { before: 'TRIAL' });
      expect(await code(svc.requestTransition(req(t, 'ACTIVE')))).toBe(
        'CONTROL_TRANSITION_INVALID',
      );
      const a = await needApproval(svc.requestTransition(req(t, 'TRIAL')));
      expect(a.actionType).toBe('TENANT_SECURITY_UNLOCK');
      await svc.decide(dec(a.id, op2, { comment: 'resolved' }));
      expect(await row(t)).toMatchObject({ status: 'TRIAL', before: null, v: '2' });
      const h = await admin.query(
        `SELECT transition_id FROM control.tenant_status_history WHERE tenant_id = $1`,
        [t],
      );
      expect(h.rows).toEqual([{ transition_id: 'TL-12' }]);
    });
  });

  describe('TL-11 emergency lock', () => {
    it('locks immediately with one operator, flags emergency, and queues a review a second operator must acknowledge', async () => {
      const t = await tenant('ACTIVE');
      const out = await svc.requestTransition(req(t, 'SECURITY_LOCK', { emergency: true }));
      if (out.kind !== 'APPLIED' || !out.review)
        throw new Error('expected an applied lock with a review');
      expect(await row(t)).toMatchObject({ status: 'SECURITY_LOCK', before: 'ACTIVE', v: '2' });
      const h = await admin.query(
        `SELECT transition_id, emergency FROM control.tenant_status_history WHERE tenant_id = $1`,
        [t],
      );
      expect(h.rows).toEqual([{ transition_id: 'TL-11', emergency: true }]);
      const ev = await admin.query<{ payload: { emergency: boolean } }>(
        `SELECT payload FROM control.outbox_events WHERE tenant_id = $1`,
        [t],
      );
      expect(ev.rows[0]!.payload.emergency).toBe(true);
      expect(out.review).toMatchObject({
        actionType: 'EMERGENCY_LOCK_REVIEW',
        status: 'PENDING',
        requestedBy: op1,
      });

      expect(await code(svc.decide(dec(out.review.id, op1, { comment: 'self' })))).toBe(
        'AUTHZ_SOD_VIOLATION',
      );
      const ack = await svc.decide(dec(out.review.id, op2, { comment: 'acknowledged' }));
      expect(ack.status).toBe('EXECUTED');
      expect(await row(t)).toMatchObject({ status: 'SECURITY_LOCK', v: '2' }); // the review never changes the tenant
      await chainOk();
    });

    it('needs a reason (≥ 3 chars) and is invalid from SECURITY_LOCK', async () => {
      const t = await tenant('ACTIVE');
      expect(
        await code(
          svc.requestTransition(req(t, 'SECURITY_LOCK', { emergency: true, reason: ' x ' })),
        ),
      ).toBe('VALIDATION_FAILED');
      const l = await tenant('SECURITY_LOCK');
      expect(await code(svc.requestTransition(req(l, 'SECURITY_LOCK', { emergency: true })))).toBe(
        'CONTROL_TRANSITION_INVALID',
      );
    });

    it('an unacknowledged review that expires is audited as reviewMissed and the lock stays', async () => {
      const t = await tenant('ACTIVE');
      const out = await svc.requestTransition(req(t, 'SECURITY_LOCK', { emergency: true }));
      if (out.kind !== 'APPLIED' || !out.review) throw new Error('expected review');
      await admin.query(
        `UPDATE control.approval_requests SET expires_at = now() - interval '1 second' WHERE id = $1`,
        [out.review.id],
      );
      await svc.expirePending('sweep');
      const a = await admin.query<{ detail: { reviewMissed?: boolean } }>(
        `SELECT detail FROM control.platform_audit_events WHERE resource_id = $1 AND action = 'approval.expired'`,
        [out.review.id],
      );
      expect(a.rows[0]!.detail.reviewMissed).toBe(true);
      expect(await row(t)).toMatchObject({ status: 'SECURITY_LOCK' });
    });
  });

  it('the platform audit chain stays valid after everything above', async () => {
    expect(await chainOk()).toBeGreaterThan(30);
  });
});

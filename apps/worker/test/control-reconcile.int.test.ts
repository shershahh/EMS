// Integration test (needs Docker): JOB-016 `control.reconcile` and LLD-R0-TEST-021 ("every tenant has
// `tenant_routing` + storage config; 0 orphans") against real PostgreSQL 16 read as `platform_ro`.
import { randomBytes } from 'node:crypto';

import { EnqueueService, StaticEnvelopeKeyring, uuidv7 } from '@ems/kernel';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { controlReconcileTick, type ReconcileOrphan } from '../src/jobs/control/reconcile-job.js';
import { PROVISIONING_STEP_JOB } from '../src/jobs/provisioning-jobs.js';
import { startPg, type PgInfra } from './support/infra.js';

const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
const PROVIDER = 'minio-local';

describe('JOB-016 control.reconcile + TEST-021', () => {
  let infra: PgInfra;
  let ro: pg.Pool;
  const added: { name: string; jobId: string; data: unknown }[] = [];
  const enqueue = new EnqueueService({
    keyring,
    port: {
      add: (_q, name, data, o) => {
        added.push({ name, jobId: o.jobId, data });
        return Promise.resolve();
      },
    },
  });

  async function tenant(opts: {
    step?: string;
    updatedAgoSeconds?: number;
    routing?: boolean;
    storage?: boolean;
    status?: string;
  }): Promise<string> {
    const id = uuidv7();
    await infra.admin.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status, verified_entity_type, verified_entity_ref)
       VALUES ($1,$2,'Fixture Pvt Ltd',$3,'DOMAIN',$4)`,
      [id, `t-${id.slice(-12)}`, opts.status ?? 'PROVISIONED', `${id}.example.test`],
    );
    if (opts.step)
      await infra.admin.query(
        `INSERT INTO control.provisioning_jobs (tenant_id, step, updated_at) VALUES ($1,$2, now() - make_interval(secs => $3::int))`,
        [id, opts.step, opts.updatedAgoSeconds ?? 0],
      );
    if (opts.storage)
      await infra.admin.query(
        `INSERT INTO control.tenant_storage_configs (tenant_id, primary_provider, worm_provider) VALUES ($1,$2,$2)`,
        [id, PROVIDER],
      );
    if (opts.routing)
      await infra.admin.query(
        `INSERT INTO control.tenant_routing (tenant_id, storage_config_id) VALUES ($1,$1)`,
        [id],
      );
    return id;
  }

  beforeAll(async () => {
    infra = await startPg();
    ro = infra.pool('platform_ro');
    await infra.admin.query(
      `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map, credentials_ref, india_region, probe_status, worm_capable)
       VALUES ($1,'MINIO','http://localhost:9000','ap-south-1',true,'{"A":"a","B":"b","PUBLIC":"p","QUARANTINE":"q"}','ref',true,'PASS',true)`,
      [PROVIDER],
    );
  }, 180_000);
  afterAll(async () => {
    await infra?.stop();
  });

  it('TEST-021: fully provisioned tenants have no orphans and nothing is resumed', async () => {
    await tenant({ step: 'COMPLETE', routing: true, storage: true });
    await tenant({ step: 'COMPLETE', routing: true, storage: true, status: 'ACTIVE' });
    const seen: ReconcileOrphan[][] = [];
    const r = await controlReconcileTick({ pool: ro, enqueue, onOrphans: (o) => seen.push(o) });
    expect(r).toEqual({ resumed: [], orphans: [] });
    expect(seen).toEqual([]);
    expect(added).toEqual([]);
  });

  it('reports a COMPLETE tenant missing routing and/or storage config (not repaired), and a tenant with no saga row', async () => {
    const noRouting = await tenant({ step: 'COMPLETE', storage: true });
    const noStorage = await tenant({ step: 'TENANT_SEEDED', routing: true });
    const none = await tenant({}); // registered outside the saga, nothing created
    const purged = await tenant({ status: 'PURGED' }); // ignored
    const seen: ReconcileOrphan[][] = [];
    const r = await controlReconcileTick({ pool: ro, enqueue, onOrphans: (o) => seen.push(o) });
    const by = Object.fromEntries(r.orphans.map((o) => [o.tenantId, o]));
    expect(by[noRouting]).toEqual({
      tenantId: noRouting,
      missingRouting: true,
      missingStorageConfig: false,
    });
    expect(by[noStorage]).toEqual({
      tenantId: noStorage,
      missingRouting: false,
      missingStorageConfig: true,
    });
    expect(by[none]).toEqual({ tenantId: none, missingRouting: true, missingStorageConfig: true });
    expect(by[purged]).toBeUndefined();
    expect(r.orphans).toHaveLength(3);
    expect(seen).toHaveLength(1);
    // Read-only: nothing was created for them.
    const n = await infra.admin.query(
      `SELECT count(*)::int AS n FROM control.tenant_routing WHERE tenant_id = $1`,
      [none],
    );
    expect((n.rows[0] as { n: number }).n).toBe(0);
    // Repair (what an operator does) clears the report: orphans -> 0.
    await infra.admin.query(
      `INSERT INTO control.tenant_routing (tenant_id, storage_config_id) VALUES ($1,$1)`,
      [noRouting],
    );
    await infra.admin.query(
      `INSERT INTO control.tenant_storage_configs (tenant_id, primary_provider, worm_provider) VALUES ($1,$2,$2)`,
      [noStorage, PROVIDER],
    );
    await infra.admin.query(
      `INSERT INTO control.tenant_storage_configs (tenant_id, primary_provider, worm_provider) VALUES ($1,$2,$2)`,
      [none, PROVIDER],
    );
    await infra.admin.query(
      `INSERT INTO control.tenant_routing (tenant_id, storage_config_id) VALUES ($1,$1)`,
      [none],
    );
    expect((await controlReconcileTick({ pool: ro, enqueue })).orphans).toEqual([]);
  });

  it('a saga before PV-03 is not an orphan, but a stalled one is resumed with a signed tenant-bound job (once per minute bucket)', async () => {
    added.length = 0;
    const fresh = await tenant({ step: 'KEYS_CREATED', updatedAgoSeconds: 5 });
    const stalled = await tenant({ step: 'KEYS_CREATED', updatedAgoSeconds: 600 });
    const failed = await tenant({
      step: 'FAILED_NEEDS_OPERATOR',
      updatedAgoSeconds: 600,
      routing: true,
      storage: true,
    });
    // `updated_at` is DB time and the container shares this host's clock, so Date.now() is the reference.
    const dbNow = Date.now();
    const r = await controlReconcileTick({ pool: ro, enqueue, now: () => dbNow });
    expect(r.resumed).toEqual([stalled]);
    expect(r.orphans.map((o) => o.tenantId)).not.toContain(fresh);
    expect(r.orphans.map((o) => o.tenantId)).not.toContain(stalled);
    expect(r.resumed).not.toContain(failed);
    expect(added).toHaveLength(1);
    expect(added[0]!.name).toBe(PROVISIONING_STEP_JOB);
    expect(added[0]!.jobId).toMatch(new RegExp(`^provreconcile__${stalled}__\\d{12}$`));
    const d = added[0]!.data as { payload: { tenantId: string }; envelope: unknown };
    expect(d.payload).toEqual({ tenantId: stalled });
    expect(d.envelope).toBeTruthy();
  });
});

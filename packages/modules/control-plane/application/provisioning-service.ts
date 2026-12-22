// Tenant provisioning saga — R0 LLD §5.2.2 (PA-13), PV-01..06, JOB-016 `control.provisioning.step`.
//   PENDING → KEYS_CREATED (PV-01) → HMAC_CREATED (PV-02) → STORAGE_CONFIGURED (PV-03) →
//   TENANT_SEEDED (PV-04) → IDP_ORG_CREATED (PV-05) → ADMIN_INVITED (PV-06) → COMPLETE;
//   terminal failure FAILED_NEEDS_OPERATOR after 8 attempts (§5.2.2 "after 8 → FAILED").
// Every step is idempotent (checked-first lookups / ON CONFLICT DO NOTHING / unique keys) and the step
// pointer moves by compare-and-set (`UPDATE … WHERE step = <current>`, JOB-016 "step CAS"), so two runners
// of the same tenant converge instead of corrupting state. External I/O (KMS, IdP) happens OUTSIDE any
// database transaction; only the short pointer / row writes are transactional.
// COMPLETE clears `admin_email_enc` and writes EVT-002 `control.tenant.provisioned.v1` to the control
// outbox in the same transaction. The tenant stays PROVISIONED; activation is TL-01 (a separate operator
// transition), never part of the saga.
// [DERIVED, CONF-IMPL-R0-16] storage assignment (PV-03): the R0 single provider is the lexicographically
// first ACTIVE provider with a PASS probe; the WORM target the first ACTIVE `worm_capable` one; none → the
// step fails (and retries / goes to the operator) rather than guessing. Operator retry restarts at PENDING
// (all steps are idempotent). `last_error` holds `[PV-xx] <error name>: <message>` and never secrets.
import { parseProducerPayload } from '@ems/contracts';
import { ProblemError, uuidv7 } from '@ems/kernel';

import type {
  AdminEmailVault,
  ControlTx,
  ControlTxRunner,
  IdentityProvisioning,
  TenantKeyProvisioner,
  TenantSecretWrapper,
  TenantSeeder,
} from '../ports/index.js';

export const PROVISIONING_MAX_ATTEMPTS = 8;

export const PROVISIONING_STEPS = [
  'PENDING',
  'KEYS_CREATED',
  'HMAC_CREATED',
  'STORAGE_CONFIGURED',
  'TENANT_SEEDED',
  'IDP_ORG_CREATED',
  'ADMIN_INVITED',
  'COMPLETE',
] as const;
export type ProvisioningStep = (typeof PROVISIONING_STEPS)[number] | 'FAILED_NEEDS_OPERATOR';

const STEP_ID: Record<string, string> = {
  PENDING: 'PV-01',
  KEYS_CREATED: 'PV-02',
  HMAC_CREATED: 'PV-03',
  STORAGE_CONFIGURED: 'PV-04',
  TENANT_SEEDED: 'PV-05',
  IDP_ORG_CREATED: 'PV-06',
  ADMIN_INVITED: 'COMPLETE',
};

export interface StartProvisioningInput {
  readonly tenantId?: string;
  readonly slug: string;
  readonly legalName: string;
  readonly verifiedEntity?: { readonly type: 'PAN' | 'GSTIN' | 'DOMAIN'; readonly ref: string };
  readonly planTier?: 'FREE' | 'STANDARD' | 'ENTERPRISE';
  readonly residencyMode?: 'STANDARD' | 'INDIA_STRICT';
  readonly adminEmail: string;
}

export interface ProvisioningStatus {
  readonly tenantId: string;
  readonly step: ProvisioningStep;
  readonly attempts: number;
  readonly lastError: string | null;
}

export interface ProvisioningDeps {
  readonly tx: ControlTxRunner;
  readonly keys: TenantKeyProvisioner;
  readonly secrets: TenantSecretWrapper;
  readonly seeder: TenantSeeder;
  readonly idp: IdentityProvisioning;
  readonly vault: AdminEmailVault;
  readonly newId?: () => string;
  readonly now?: () => Date;
  readonly maxAttempts?: number;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

interface JobRow {
  step: ProvisioningStep;
  attempts: number;
  last_error: string | null;
  admin_email_enc: Buffer | null;
}

export class ProvisioningService {
  private readonly newId: () => string;
  private readonly now: () => Date;
  private readonly maxAttempts: number;
  constructor(private readonly deps: ProvisioningDeps) {
    this.newId = deps.newId ?? uuidv7;
    this.now = deps.now ?? (() => new Date());
    this.maxAttempts = deps.maxAttempts ?? PROVISIONING_MAX_ATTEMPTS;
  }

  /** API-056 core: registers the tenant (PROVISIONED) and its saga row. Idempotent for the same tenant id. */
  async start(input: StartProvisioningInput): Promise<ProvisioningStatus> {
    if (!EMAIL.test(input.adminEmail))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'adminEmail is not an e-mail address',
      });
    const tenantId = input.tenantId ?? this.newId();
    const sealed = await this.deps.vault.seal(tenantId, input.adminEmail.trim());
    await this.deps.tx(async (tx) => {
      const existing = await tx.query<{ id: string }>(
        'SELECT id FROM control.tenants WHERE id = $1::uuid FOR UPDATE',
        [tenantId],
      );
      if (existing.rows.length > 0) return; // replay of the same request
      try {
        await tx.query(
          `INSERT INTO control.tenants
             (id, slug, legal_name, verified_entity_type, verified_entity_ref, plan_tier)
           VALUES ($1::uuid, $2, $3, $4, $5, $6)`,
          [
            tenantId,
            input.slug,
            input.legalName,
            input.verifiedEntity?.type ?? null,
            input.verifiedEntity?.ref ?? null,
            input.planTier ?? 'FREE',
          ],
        );
      } catch (e) {
        // slug / verified entity uniqueness (23505) and CHECK violations (23514)
        const code = (e as { code?: string }).code;
        if (code === '23505')
          throw new ProblemError('CONFLICT_DUPLICATE', {
            detail: 'slug or verified entity already registered',
          });
        if (code === '23514')
          throw new ProblemError('VALIDATION_FAILED', { detail: 'invalid tenant fields' });
        throw e;
      }
      await tx.query(
        `INSERT INTO control.provisioning_jobs (tenant_id, step, admin_email_enc) VALUES ($1::uuid, 'PENDING', $2)`,
        [tenantId, sealed],
      );
      // Residency is a PV-03 input kept with the job until the storage config row exists.
      await tx.query(
        `UPDATE control.provisioning_jobs SET last_error = $2 WHERE tenant_id = $1::uuid`,
        [tenantId, `residency=${input.residencyMode ?? 'STANDARD'}`],
      );
    });
    return this.status(tenantId);
  }

  async status(tenantId: string): Promise<ProvisioningStatus> {
    return this.deps.tx(async (tx) => {
      const r = await this.load(tx, tenantId);
      return {
        tenantId,
        step: r.step,
        attempts: r.attempts,
        lastError: r.last_error?.startsWith('residency=') ? null : r.last_error,
      };
    });
  }

  /**
   * JOB-016 body: runs steps until COMPLETE. A failing step records the error and bumps `attempts`; below
   * the cap the error is rethrown (the worker's retry/backoff re-runs the job), at the cap the saga moves
   * to FAILED_NEEDS_OPERATOR and returns (no further retries).
   */
  async advance(tenantId: string): Promise<ProvisioningStatus> {
    for (;;) {
      const row = await this.deps.tx((tx) => this.load(tx, tenantId));
      if (row.step === 'COMPLETE' || row.step === 'FAILED_NEEDS_OPERATOR')
        return {
          tenantId,
          step: row.step,
          attempts: row.attempts,
          lastError: row.last_error?.startsWith('residency=') ? null : row.last_error,
        };
      try {
        await this.runStep(tenantId, row);
      } catch (e) {
        await this.recordFailure(tenantId, row.step, e);
        const after = await this.deps.tx((tx) => this.load(tx, tenantId));
        if (after.step === 'FAILED_NEEDS_OPERATOR')
          return {
            tenantId,
            step: after.step,
            attempts: after.attempts,
            lastError: after.last_error,
          };
        throw e;
      }
    }
  }

  /** Operator retry of a FAILED_NEEDS_OPERATOR saga: restart at PENDING (every step is idempotent). */
  async retryFailed(tenantId: string): Promise<ProvisioningStatus> {
    await this.deps.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE control.provisioning_jobs SET step = 'PENDING', attempts = 0, updated_at = now()
          WHERE tenant_id = $1::uuid AND step = 'FAILED_NEEDS_OPERATOR' RETURNING tenant_id`,
        [tenantId],
      );
      if (r.rows.length === 0) {
        const cur = await this.load(tx, tenantId);
        if (cur.step !== 'PENDING')
          throw new ProblemError('CONTROL_TRANSITION_INVALID', {
            detail: `provisioning is ${cur.step}, not FAILED_NEEDS_OPERATOR`,
          });
      }
    });
    return this.status(tenantId);
  }

  // ------------------------------------------------------------------------------------------------

  private async load(tx: ControlTx, tenantId: string): Promise<JobRow> {
    const { rows } = await tx.query<JobRow>(
      `SELECT step, attempts, last_error, admin_email_enc FROM control.provisioning_jobs WHERE tenant_id = $1::uuid`,
      [tenantId],
    );
    const r = rows[0];
    if (!r)
      throw new ProblemError('NOT_FOUND_RESOURCE', { detail: 'no provisioning job for tenant' });
    return r;
  }

  private async cas(tx: ControlTx, tenantId: string, from: string, to: string): Promise<boolean> {
    const r = await tx.query<{ tenant_id: string }>(
      `UPDATE control.provisioning_jobs
          SET step = $3, attempts = 0,
              last_error = CASE WHEN last_error LIKE 'residency=%' THEN last_error ELSE NULL END,
              updated_at = now()
        WHERE tenant_id = $1::uuid AND step = $2
        RETURNING tenant_id`,
      [tenantId, from, to],
    );
    return r.rows.length === 1;
  }

  private async recordFailure(tenantId: string, step: ProvisioningStep, e: unknown): Promise<void> {
    const name = e instanceof Error ? e.name : 'Error';
    const msg = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 300);
    const text = `[${STEP_ID[step] ?? step}] ${name}: ${msg}`;
    await this.deps.tx(async (tx) => {
      await tx.query(
        `UPDATE control.provisioning_jobs
            SET attempts = attempts + 1, last_error = $2,
                step = CASE WHEN attempts + 1 >= $3 THEN 'FAILED_NEEDS_OPERATOR' ELSE step END,
                updated_at = now()
          WHERE tenant_id = $1::uuid AND step = $4`,
        [tenantId, text, this.maxAttempts, step],
      );
    });
  }

  private async runStep(tenantId: string, row: JobRow): Promise<void> {
    switch (row.step) {
      case 'PENDING':
        return this.pv01(tenantId);
      case 'KEYS_CREATED':
        return this.pv02(tenantId);
      case 'HMAC_CREATED':
        return this.pv03(tenantId);
      case 'STORAGE_CONFIGURED':
        await this.deps.seeder.seed(tenantId);
        return this.advanceTo(tenantId, 'STORAGE_CONFIGURED', 'TENANT_SEEDED');
      case 'TENANT_SEEDED': {
        const t = await this.tenant(tenantId);
        await this.deps.idp.ensureOrganization({ tenantId, slug: t.slug, legalName: t.legal_name });
        return this.advanceTo(tenantId, 'TENANT_SEEDED', 'IDP_ORG_CREATED');
      }
      case 'IDP_ORG_CREATED': {
        if (!row.admin_email_enc) throw new Error('admin e-mail is no longer available');
        const email = await this.deps.vault.open(tenantId, row.admin_email_enc);
        await this.deps.idp.inviteFirstAdmin({ tenantId, email });
        return this.advanceTo(tenantId, 'IDP_ORG_CREATED', 'ADMIN_INVITED');
      }
      case 'ADMIN_INVITED':
        return this.complete(tenantId);
      default:
        throw new Error(`unexpected step ${row.step}`);
    }
  }

  private advanceTo(tenantId: string, from: string, to: string): Promise<void> {
    return this.deps.tx(async (tx) => {
      await this.cas(tx, tenantId, from, to); // a lost CAS means another runner already moved it
    });
  }

  private async tenant(tenantId: string): Promise<{ slug: string; legal_name: string }> {
    return this.deps.tx(async (tx) => {
      const { rows } = await tx.query<{ slug: string; legal_name: string }>(
        'SELECT slug, legal_name FROM control.tenants WHERE id = $1::uuid',
        [tenantId],
      );
      if (!rows[0]) throw new ProblemError('NOT_FOUND_RESOURCE', { detail: 'tenant not found' });
      return rows[0];
    });
  }

  // PV-01 -----------------------------------------------------------------------------------------
  private async pv01(tenantId: string): Promise<void> {
    const arnA = await this.deps.keys.ensureKek(tenantId, 'A');
    const arnB = await this.deps.keys.ensureKek(tenantId, 'B');
    await this.deps.tx(async (tx) => {
      for (const [purpose, arn] of [
        ['KEK_A', arnA],
        ['KEK_B', arnB],
      ] as const)
        await tx.query(
          `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn)
           VALUES ($1::uuid, $2, 1, $3) ON CONFLICT DO NOTHING`,
          [tenantId, purpose, arn],
        );
      await this.cas(tx, tenantId, 'PENDING', 'KEYS_CREATED');
    });
  }

  // PV-02 -----------------------------------------------------------------------------------------
  private async pv02(tenantId: string): Promise<void> {
    const wrapper = { HMAC_A: 'KEK_A', HMAC_B: 'KEK_B', AUDIT_B: 'KEK_B' } as const;
    for (const purpose of ['HMAC_A', 'HMAC_B', 'AUDIT_B'] as const) {
      const have = await this.deps.tx(async (tx) => {
        const r = await tx.query(
          `SELECT 1 FROM control.tenant_keys WHERE tenant_id = $1::uuid AND purpose = $2 AND key_version = 1`,
          [tenantId, purpose],
        );
        return r.rows.length > 0;
      });
      if (have) continue;
      const wrapped = await this.deps.secrets.wrapNewSecret(tenantId, purpose);
      await this.deps.tx(async (tx) => {
        await tx.query(
          `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn, wrapped_material)
           SELECT $1::uuid, $2, 1, k.kms_key_arn, $3
             FROM control.tenant_keys k
            WHERE k.tenant_id = $1::uuid AND k.purpose = $4 AND k.status = 'ACTIVE'
           ON CONFLICT DO NOTHING`,
          [tenantId, purpose, wrapped, wrapper[purpose]],
        );
      });
    }
    await this.deps.tx(async (tx) => {
      await this.cas(tx, tenantId, 'KEYS_CREATED', 'HMAC_CREATED');
    });
  }

  // PV-03 -----------------------------------------------------------------------------------------
  private async pv03(tenantId: string): Promise<void> {
    await this.deps.tx(async (tx) => {
      const providers = await tx.query<{ id: string; worm_capable: boolean }>(
        `SELECT id, worm_capable FROM control.storage_providers
          WHERE status = 'ACTIVE' AND probe_status = 'PASS' ORDER BY id`,
      );
      const primary = providers.rows[0];
      const worm = providers.rows.find((p) => p.worm_capable);
      if (!primary || !worm)
        throw new Error('no ACTIVE storage provider with a PASS probe and a WORM-capable target');
      const job = await tx.query<{ last_error: string | null }>(
        `SELECT last_error FROM control.provisioning_jobs WHERE tenant_id = $1::uuid`,
        [tenantId],
      );
      const residency = job.rows[0]?.last_error?.startsWith('residency=INDIA_STRICT')
        ? 'INDIA_STRICT'
        : 'STANDARD';
      await tx.query(
        `INSERT INTO control.tenant_storage_configs (tenant_id, residency_mode, primary_provider, worm_provider)
         VALUES ($1::uuid, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [tenantId, residency, primary.id, worm.id],
      );
      await tx.query(
        `INSERT INTO control.tenant_routing (tenant_id, storage_config_id) VALUES ($1::uuid, $1::uuid) ON CONFLICT DO NOTHING`,
        [tenantId],
      );
      await this.cas(tx, tenantId, 'HMAC_CREATED', 'STORAGE_CONFIGURED');
    });
  }

  // COMPLETE ---------------------------------------------------------------------------------------
  private async complete(tenantId: string): Promise<void> {
    await this.deps.tx(async (tx) => {
      if (!(await this.cas(tx, tenantId, 'ADMIN_INVITED', 'COMPLETE'))) return;
      await tx.query(
        `UPDATE control.provisioning_jobs SET admin_email_enc = NULL, last_error = NULL WHERE tenant_id = $1::uuid`,
        [tenantId],
      );
      const { rows } = await tx.query<{ plan_tier: string; residency_mode: string }>(
        `SELECT t.plan_tier, c.residency_mode FROM control.tenants t
           JOIN control.tenant_storage_configs c ON c.tenant_id = t.id WHERE t.id = $1::uuid`,
        [tenantId],
      );
      const r = rows[0];
      if (!r) throw new Error('tenant storage config missing at COMPLETE');
      const payload = parseProducerPayload('control.tenant.provisioned', 1, {
        tenantId,
        planTier: r.plan_tier,
        residencyMode: r.residency_mode,
        at: this.now().toISOString(),
      });
      await tx.query(
        `INSERT INTO control.outbox_events
           (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload)
         VALUES ($1, $2::uuid, 'tenant', $2::uuid::text,
                 (SELECT coalesce(max(seq), 0) + 1 FROM control.outbox_events
                   WHERE aggregate_type = 'tenant' AND aggregate_id = $2::uuid::text),
                 'control.tenant.provisioned', 1, $3::jsonb)`,
        [this.newId(), tenantId, JSON.stringify(payload)],
      );
    });
  }
}

/** Fail-closed IdP stand-in until the S07 adapter exists (OPEN-R0-02): steps PV-05/06 never pretend success. */
export class NotConfiguredIdentityProvisioning implements IdentityProvisioning {
  ensureOrganization(): Promise<void> {
    return Promise.reject(
      new Error('IDP_NOT_CONFIGURED: no identity-provider adapter (OPEN-R0-02)'),
    );
  }
  inviteFirstAdmin(): Promise<void> {
    return Promise.reject(
      new Error('IDP_NOT_CONFIGURED: no identity-provider adapter (OPEN-R0-02)'),
    );
  }
}

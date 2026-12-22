// Dependencies of the platform-operator API (R0 LLD §7.1 API-056..060, 069), injected by the composition root.
// Structural types, so the controller is tested against the real services without importing their wiring.
import type { FeatureFlagView } from '@ems/config';
import type { PlatformClaims, PlatformOperator } from '@ems/identity';
import type {
  FeatureFlagRecord,
  SetFlagDefaultRequest,
  SetFlagOverrideRequest,
  ApprovalRecord,
  DecisionRequest,
  EntitlementRecord,
  Page,
  QuotaRecord,
  SetEntitlementRequest,
  SetQuotaRequest,
  PlatformAuditDto,
  ProvisioningStatus,
  StartProvisioningInput,
  TenantDto,
  TransitionOutcome,
  TransitionRequest,
  ApprovalRequestDto,
} from '@ems/control-plane';

import type { KmsTelemetryDeps } from '../platform-ops/kms/kms-telemetry.controller.js';
import type { PlatformDlqDeps } from '../platform-ops/dlq/dlq.controller.js';

/** Platform operations routes (API-066..068); present only when the composition root builds them. */
export interface PlatformOpsDeps {
  readonly dlq: PlatformDlqDeps;
  readonly kmsTelemetry: KmsTelemetryDeps;
}

export interface PlatformDeps {
  readonly ops?: PlatformOpsDeps;
  readonly verifier: { verifyPlatform(token: string): Promise<PlatformClaims> };
  readonly directory: { bySubject(subject: string): Promise<PlatformOperator | null> };
  readonly queries: {
    getTenant(id: string): Promise<TenantDto>;
    listTenants(q: { status?: string; cursor?: string; limit?: number }): Promise<Page<TenantDto>>;
    listApprovals(q: {
      status?: string;
      cursor?: string;
      limit?: number;
    }): Promise<Page<ApprovalRequestDto>>;
    getApproval(id: string): Promise<ApprovalRequestDto>;
    listPlatformAudit(q: {
      tenantId?: string;
      action?: string;
      from?: Date;
      to?: Date;
      cursor?: string;
      limit?: number;
    }): Promise<Page<PlatformAuditDto>>;
  };
  readonly lifecycle: {
    requestTransition(req: TransitionRequest): Promise<TransitionOutcome>;
    decide(req: DecisionRequest): Promise<ApprovalRecord>;
  };
  /** S06-B2: API-061/062 (SUPER_ADMIN re-checked inside the service). */
  readonly entitlements: {
    setEntitlement(req: SetEntitlementRequest): Promise<EntitlementRecord>;
    setQuota(req: SetQuotaRequest): Promise<QuotaRecord>;
  };
  /** S06-B3: API-063 reads (config module, platform_ro). */
  readonly flags: {
    list(): Promise<readonly FeatureFlagView[]>;
    get(key: string): Promise<FeatureFlagView>;
  };
  /** S06-B3: API-063 writes (SUPER_ADMIN / PLATFORM_SRE re-checked inside the service). */
  readonly flagAdmin: {
    setDefault(req: SetFlagDefaultRequest): Promise<FeatureFlagRecord>;
    setOverride(req: SetFlagOverrideRequest): Promise<FeatureFlagRecord>;
  };
  readonly provisioning: { start(input: StartProvisioningInput): Promise<ProvisioningStatus> };
  /** Enqueues the JOB-016 first step (signed envelope). */
  readonly enqueueProvisioning: (tenantId: string) => Promise<void>;
  readonly newCorrelationId: () => string;
}

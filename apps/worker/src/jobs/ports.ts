// Ports of the worker's job handlers (R0 LLD §9.2). Infrastructure binds them in main.ts.
import type { EnvelopeKeyring } from '@ems/kernel';

/** Non-PURGED tenant ids from `control.tenants` (read as `platform_ro`, R0 LLD §5.1). */
export interface TenantLister {
  listActiveTenantIds(): Promise<string[]>;
}

/** A queue job as the handlers see it (BullMQ `Job` satisfies this structurally). */
export interface JobLike {
  readonly name?: string;
  readonly data: unknown;
}

export interface JobCommon {
  readonly keyring: EnvelopeKeyring;
  readonly now?: () => number;
}

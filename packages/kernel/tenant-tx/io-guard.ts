// Runtime external-I/O guard — R0 LLD §5.4.1, §8.1, LLD-R0-ADR-001:
// "the KMS, storage, HTTP and Redis adapters throw SYSTEM_IO_IN_TRANSACTION when AsyncLocalStorage
//  shows an open TenantTx"; §8.1 adds IdP and BullMQ. Every external-I/O adapter calls
// `assertNoOpenTenantTx('<adapter>')` before it touches the network. The adapters themselves arrive
// with their slices (KMS S05, storage S10, IdP S07, BullMQ S03, Redis S01-C4); `guardedFetch` covers
// plain HTTP now.
import { AsyncLocalStorage } from 'node:async_hooks';

import { ProblemError } from '../problem/index.js';

export const EXTERNAL_IO_KINDS = ['kms', 'storage', 'http', 'redis', 'idp', 'bullmq'] as const;
export type ExternalIoKind = (typeof EXTERNAL_IO_KINDS)[number];

interface OpenTx {
  readonly tenantId: string;
  readonly startedAt: number;
}

const openTx = new AsyncLocalStorage<OpenTx>();

/** Runs `fn` with an open-TenantTx marker visible to every async continuation inside it. */
export function runInTenantTxScope<T>(marker: OpenTx, fn: () => Promise<T>): Promise<T> {
  return openTx.run(marker, fn);
}

/** True while the current async context is inside a TenantTx callback. */
export function isInTenantTx(): boolean {
  return openTx.getStore() !== undefined;
}

/** Thrown by every external-I/O adapter that is called inside a TenantTx (a defect, pages on-call). */
export function assertNoOpenTenantTx(kind: ExternalIoKind): void {
  if (openTx.getStore() !== undefined)
    throw new ProblemError('SYSTEM_IO_IN_TRANSACTION', {
      detail: 'Internal guard violation',
      cause: new Error(`external I/O (${kind}) attempted inside an open TenantTx`),
    });
}

/** `fetch` behind the guard: the HTTP adapter primitive for server code. */
export function guardedFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  assertNoOpenTenantTx('http');
  return fetch(input, init);
}

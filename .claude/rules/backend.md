---
paths:
  - 'packages/kernel/**'
  - 'packages/modules/**'
  - 'apps/api/**'
  - 'apps/worker/**'
---

# Backend rules (modules, kernel, api, worker)

- Module layout: `domain/` (pure) · `application/` · `ports/` · `infrastructure/` (adapters) · `public/` (the only cross-module surface). Dependency direction is enforced by `eslint.config.mjs`; never loosen it to make code compile. Cross-package imports go through the package entry point only.
- `PrismaClient` only in `packages/kernel/tenant-tx` and `packages/modules/*/infrastructure`; everything else uses the TenantTx provider. No external I/O inside a `tenantTx()` callback. `$queryRawUnsafe`/`$executeRawUnsafe` only with constant literals. No `child_process` in api/worker.
- BullMQ is imported only in eventing infrastructure; jobs are enqueued via `EnqueueService` with a signed envelope.
- Every mutating path: tenant isolation (RLS context), authorization, audit event, idempotency key, fail-closed on missing context. Business rules, error codes, permissions, payloads come from the approved R0 LLD / frozen contracts, never invented. If the LLD is silent or conflicting, record a `CONF-*` item in `Docs/execution/BLOCKERS.md` and stop on that point.
- "Done" needs runtime wiring (composition root / `main.ts`), not just a class plus a test.

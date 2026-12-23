# RB-ALERT-queue — queue lag / starvation

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsQueueStarvation`, `EmsNotificationQueueLagP95` (metrics pending, GAP-R0-OBS-01).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Checks
1. Workers alive? Stalled jobs recover automatically (leases expire: outbox 30 s).
2. Relay chain JOB-002 (scheduler) -> JOB-001 (tenant relay): a tenant with a large backlog is bounded to concurrency 1 per tenant by design.
3. redis-queue down: outbox rows stay unpublished (no loss); the relay drains when it returns.
4. Scale workers on CPU and queue depth (BP §5.2). Do not raise per-tenant concurrency.

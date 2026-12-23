# RB-DR-03 — Redis loss

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: none (operator procedure).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


redis-control: reconnect; with the DB reachable TenantGuard reads the DB; republish status keys from `control.tenants` (startup job). redis-cache: caches bypass to the DB, auth endpoints rate-limit fail closed. redis-queue: the relay keeps outbox rows unpublished (no loss) and drains on return; timer sweep (JOB-012) re-publishes lost workflow timers.

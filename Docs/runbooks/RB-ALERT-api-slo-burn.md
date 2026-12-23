# RB-ALERT-api-slo-burn — API availability error budget burning

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsApiSloBurnFast` (page), `EmsApiSloBurnSlow` (ticket).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Meaning
5xx responses exceed the 99.9 %/month availability budget at 14.4x (fast, 1 h and 5 m windows) or 6x (slow, 6 h and 30 m).
## First checks (5 minutes)
1. `GET /readyz` on the api: it reports DB, Redis and KMS reachability (API-054). Name the failing dependency first.
2. Break the 5xx down by `route` and `status` on `http_server_duration_seconds_count`; one route = a code defect, all routes = a dependency.
3. Look for a deploy in the last hour. Schemas are expand-only (N-1), so the previous image is safe to run: roll back (LLD §14.3 "Deployment rollback").
## By dependency
- PostgreSQL: Multi-AZ failover is automatic; writes answer 503 `SYSTEM_TIMEOUT` meanwhile. Escalate if failover exceeds the RTO.
- redis-control: with the DB reachable TenantGuard reads the DB; with both down writes fail closed (intended).
- KMS: see RB-ALERT-kms-throttle. IdP: login answers 503; existing access tokens stay valid up to 5 minutes.
## Done when
Burn rate below threshold in both windows. Record a post-mortem if the page fired.

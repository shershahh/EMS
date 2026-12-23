# RB-ALERT-api-latency — read p95 > 300 ms / write p95 > 500 ms

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsApiReadLatencyP95`, `EmsApiWriteLatencyP95` (ticket).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Checks
1. Which `route` dominates `http_server_duration_seconds_bucket` (GET vs POST/PUT/PATCH/DELETE)?
2. TenantTx duration and retries: `ems_tenant_tx_duration_seconds`, `ems_tenant_tx_retries_total`. A TenantTx over 5 s is an ADR-001 defect (LLD §14.3).
3. KMS-bound routes: ESDK cache hit ratio and `kms_requests_total{result}`; throttling is RB-ALERT-kms-throttle.
4. Every list path must use a listed index (LLD §14.2): inspect the plan of the slow query before adding anything.
## Done when
p95 back under the SLO for 30 minutes.

# RB-ALERT-killswitch — kill-switch propagation p99 > 5 s

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsKillSwitchPropagationSlow` (page).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Meaning
The JOB-017 synthetic probe (dedicated probe tenant, flips ACTIVE<->RESTRICTED every 10 s) measures publish -> first delivery on redis-control; p99 above 5 s breaches the SLO. Samples that time out are recorded at the timeout (fail closed), so a dead subscriber also trips this.
## Checks
1. redis-control reachable? Probe samples with `result="timeout"` mean the subscriber saw nothing.
2. Worker logs `kill-switch SLO breach` give p99, sample count and the last result.
3. With redis-control down the platform keeps enforcing: TenantGuard reads the DB (status cache <= 30 s stale, LLD §14.3). Treat any emergency lock (SECURITY_LOCK) as needing DB confirmation until Redis is back.
## Recovery
Restore redis-control; the status keys are rebuilt from `control.tenants` (startup job). Re-run the probe and watch p99 fall below 5 s.

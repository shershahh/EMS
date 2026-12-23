# RB-ALERT-rls-violation — row-level-security violation

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsRlsViolation` (page in production; metric pending).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Meaning
A statement was refused by a tenant-isolation policy: a code path ran without, or with the wrong, tenant context. This is a defect and a potential cross-tenant exposure.
## Steps
1. Treat as a security incident. Identify the route/job from the correlation id in the logs.
2. Never disable or bypass RLS (no BYPASSRLS role exists by design). Fix the caller; the tenant-context suites (TEST-015/016/018/019) must cover the path before release.
3. Check the audit trail of the affected tenants for unexpected reads.

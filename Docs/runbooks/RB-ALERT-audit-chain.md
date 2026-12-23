# RB-ALERT-audit-chain — audit chain lag > 60 s

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsAuditChainLag` (page; metric pending).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Meaning
Staged rows in `app.audit_pending` are not being chained quickly (JOB-006 scheduler -> JOB-007 per tenant, head lock).
## Steps
1. Worker alive and consuming `audit.chain.tenant`? DLQ non-empty (RB-ALERT-dlq)?
2. Verify the chain of an affected tenant with `POST /api/v1/audit/verifications` (API-046, permission `audit.event.verify`). A verification failure is a security incident (tamper): preserve evidence, escalate, do not repair rows.
3. Staging itself never blocks business writes; the lag is the only impact, so chain order is preserved on catch-up.

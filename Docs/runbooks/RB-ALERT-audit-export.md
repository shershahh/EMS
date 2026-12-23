# RB-ALERT-audit-export — no WORM export for 26 h

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsAuditExportMissed` (page; metric pending).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Steps
1. JOB-008 `audit.export.tenant` runs daily after 02:00 IST (job id = IST date) and JOB-009 exports the platform chain; look for DLQ items in the `exports` queue.
2. The exporter re-verifies the chain from the previous export head before writing; a tamper finding stops the export by design: treat as RB-ALERT-audit-chain.
3. Storage provider outage (RB-DR-04) is the other common cause. Re-export is idempotent (manifest head = chain head).

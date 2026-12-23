# RB-DR-04 — storage provider outage

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsAuditExportMissed` may follow.
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


Upload initiate answers 503; scan jobs retry then DLQ; there is no secondary provider in R0 (PA-22 is R2b). Run the capability probe `POST /api/v1/platform/storage-providers/{id}/probe` (API-065) after recovery and replay the `documents`/`exports` DLQs (RB-ALERT-dlq).

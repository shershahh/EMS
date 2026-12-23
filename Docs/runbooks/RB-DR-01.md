# RB-DR-01 — point-in-time restore (PostgreSQL)

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: none (operator procedure).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


PITR window up to 35 days, ap-south-1 (BP §2.6). Order after a restore (LLD §14.4): 1. control plane first; 2. validate `control.tenant_routing` and storage configs (JOB-016 `control.reconcile` reports orphans); 3. unpublished outbox rows are re-published (consumers are idempotent); 4. verify the audit chain per tenant against the last WORM export head; 5. rebuild Redis from the DB (status keys, bitmaps). RPO/RTO targets are PROPOSED only until OPEN-R0-01 is approved.

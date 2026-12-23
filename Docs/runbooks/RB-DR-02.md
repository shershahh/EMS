# RB-DR-02 — regional failover

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: none (operator procedure).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


Restore the latest copied snapshot plus PITR logs in ap-south-2 (cross-region snapshot copy, BP §5.2), then follow RB-DR-01 steps 2-5. Audit WORM replicates to the ap-south-2 bucket. Twice-yearly drill with a written post-mortem (BP §11.3). Not yet exercised.

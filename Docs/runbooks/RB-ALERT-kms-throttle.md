# RB-ALERT-kms-throttle — AWS KMS throttling

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsKmsThrottling` (page).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Meaning
`kms_throttled_total` increased. Operations that need a new data key answer 503 `CRYPTO_UNAVAILABLE`; cached data keys keep working for up to 5 minutes (ESDK cache).
## Steps
1. `GET /api/v1/platform/kms/telemetry` (API-066): key counts by class/env, quota use, throttles, cost estimate (configured prices only).
2. Find the bulk caller (audit export, reindex JOB-018, large imports) and pause or slow it: bulk jobs must warm the cache.
3. Request a KMS quota increase through AWS support if sustained (escalation, RB-DR-05 for access loss).

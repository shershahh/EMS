# RB-DR-05 — KMS key access loss

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsKmsThrottling` (if throttling) .
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


Escalate to AWS support immediately: field decryption and new data keys fail closed (503 `CRYPTO_UNAVAILABLE`). Do not recreate keys: tenant data is unrecoverable without the original KEKs. Cached data keys cover at most 5 minutes. Crypto-shred (PA-24) is not enabled in R0.

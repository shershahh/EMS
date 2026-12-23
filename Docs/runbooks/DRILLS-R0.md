# R0 failure drills (LLD-R0-TEST-072) — DRAFT plan, NOT yet executed

> Needs a staging environment (not available in R0 development; BACKLOG-R4-AWS-01 / soak). Pass criterion for the test:
> "runbooks validated" = each drill below run once, the observed behaviour matches the LLD §14.3 row, the runbook was
> followed without improvisation, and the result is attached to the release record.

| # | Drill | Inject | Expected (LLD §14.3) | Runbook | Evidence to capture |
|---|---|---|---|---|---|
| 1 | Redis loss | stop redis-control, then redis-cache, then redis-queue (one at a time) | control: DB-backed TenantGuard, no writes lost; cache: reads bypass, auth rate limit fails closed; queue: outbox unpublished, drains on return | RB-DR-03 | error rate, kill-switch probe result, outbox drain time |
| 2 | KMS throttling | cap KMS request quota / throttle a test key | 503 `CRYPTO_UNAVAILABLE` only for new data keys; cached keys work <= 5 min; `EmsKmsThrottling` pages | RB-ALERT-kms-throttle | alert time, API-066 telemetry |
| 3 | Queue backlog | pause workers, produce load, resume | no loss; lag alert; DLQ stays empty after drain | RB-ALERT-queue | lag curve, drain time |
| 4 | Storage outage | block the provider endpoint | upload initiate 503; scans retry then DLQ; replay after recovery | RB-DR-04 | DLQ count before/after replay |
| 5 | Kill-switch under load | flip a tenant to SECURITY_LOCK while a load test runs | denial on HTTP, worker job and webhook within p99 <= 5 s | RB-ALERT-killswitch | probe p99, per-path first-denial times |

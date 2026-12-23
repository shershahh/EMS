# RB-ALERT-dlq — dead letters

> **DRAFT (R0, 2026-12-23).** Written from the R0 LLD (§14.1 alerts, §14.3 resilience matrix, §9.2 jobs, §7.1 APIs) and
> the shipped code. Not yet validated by a drill on staging (LLD-R0-TEST-072, backlog). Alerts: `EmsDlqFirstItem` (page at the first item), `EmsDlqItemOlderThan1h` (page).
> Where a step names an API or job, it is the one in the LLD catalog; nothing here is a new capability.


## Meaning
A job exhausted its retries (LLD §9.2: 8 attempts, standard backoff) or failed permanently (invalid envelope, TEST-017) and moved to `{queue}.dlq`.
## Steps (role PLATFORM_SRE)
1. `GET /api/v1/platform/dlq` (API-067) lists metadata only: queue, job name, tenant id, error class, age. No payload is shown.
2. Classify by error class. `EnvelopeInvalid` = a producer minted an unsigned/foreign job: security review, do NOT replay. Dependency errors (KMS, storage, IdP) = fix the dependency first.
3. Replay with `POST /api/v1/platform/dlq/{queue}/{jobId}/replay` (API-068): the job is re-enqueued with a freshly minted envelope. Replays are audited and rate limited; handlers are idempotent.
4. Anything that cannot be replayed is recorded in the incident, never deleted silently.
## Done when
`dlq_jobs` is 0 for every queue.

# EMS — CURRENT STATE

```text
PROJECT:
EMS (Enterprise Employee Management System)

BLUEPRINT:
Docs/EMS_Master_Blueprint_v5.1.pdf   (canonical, read-only, 59 pages, dated 1 Dec 2026)

BLUEPRINT VERSION:
v5.1

GOVERNING PROMPT:
Docs/prompts/LLD_MASTER_PROMPT.md

CURRENT PHASE (synchronized 2026-12-23, CKPT-R0-CI-GREEN-1):
R0 IMPLEMENTATION FUNCTIONALLY COMPLETE and locally verified on `r0-consolidated-release` (HEAD `ae9ba4f`, pushed; CI verified per owner report); the R0 release gate has NOT passed (staging, 7-day soak, real AWS/IdP are backlog items, D-41). (Earlier text, 2026-12-10: "R0 IMPLEMENTATION IN PROGRESS … (PR #13)".) R0 LLD v1.0 = APPROVED (2026-12-01) / FROZEN.
R1 LLD v1.0 = APPROVED (2026-12-02) / FROZEN; R1 IMPLEMENTATION AUTHORIZED BY THE OWNER WITH EXCEPTION 2026-12-23 (D-R1-01, BLK-R1-01): the R0 release gate has not passed and still gates R1's release. (History, superseded 2026-12-23: "R1 IMPLEMENTATION BLOCKED until the R0 release gate".)
Approval does not authorize implementation. Execution status and next task: `Docs/execution/EXECUTION_CHECKPOINT.md`.
(History, superseded 2026-12-10: "Implementation not started anywhere … R0 implementation PAUSED" — the pause was lifted 2026-12-02.)

CURRENT RELEASE:
R1 (implementation authorized 2026-12-23 with exception D-R1-01; R0 is merged on main, release gate not passed). R1 = APPROVED / FROZEN. R0 LLD, R1 LLD, FC-R0-v1.0, FC-R1-v1.0 and approved ADRs are immutable;
any change needs separate documentation and explicit Architecture Owner authorization.
(History, superseded 2026-12-10: "Next executable work = R0 implementation S00.")

CURRENT RELEASE STATUS:
R1 DESIGN = APPROVED / FROZEN (2026-12-02, CKPT-R1-APPROVAL): R1 LLD v1.0 incl. R1-P3-PATCH-01..04; FC-R1-v1.0 FROZEN (provisional portions
preserved); LLD-R1-ADR-001..005 APPROVED (ADR-004 gated by AD-01 spike before SLC-R1-07).
R1 IMPLEMENTATION = AUTHORIZED WITH EXCEPTION (BLK-R1-01, D-R1-01). R1-FIRST-IMPLEMENTATION-SLICE = SLC-R1-01 (after owner ratification of CONF-R1-IMPL-01..07). (History: was BLOCKED / NONE until 2026-12-23.)
(History: design IN_PROGRESS → LLD complete CKPT-R1-P3 → PATCH-04 CKPT-R1-P4 → approved 2026-12-02.)
R0: ARCHITECTURE APPROVED → BASELINE FROZEN → IMPLEMENTATION IN PROGRESS (synced 2026-12-10; history: "implementation not started; intentionally paused" was true on 2026-12-02 only).

SEQUENCING DECISION (Architecture Owner, 2026-12-02):
R1 LLD DESIGN is completed before R0 S00 implementation proceeds. Sequencing only — NOT an R0 architecture change,
NOT a blocker, NOT a defect. R0 approval, R0 LLD, FC-R0-v1.0 and all DB/API/Event contracts are unchanged.
  S00 START READINESS      = READY
  S00 IMPLEMENTATION STATUS = INTENTIONALLY PAUSED/DEFERRED FOR R1 LLD DESIGN
  S00 COMPLETION           = GATED (OPEN-R0-03 secret store + observability vendors; ADR-003 spike result)
S00 resumes only on an explicit Architecture Owner instruction after R1 LLD design (or on an explicit override).

ARCHITECTURE OWNER APPROVAL (R0):
GRANTED — Architecture Owner approval event, 2026-12-01 (explicit in-session approval of the R0 architecture baseline).
Covers: R0 LLD v1.0, LLD-R0-ADR-001..010, FC-R0-v1.0, CONF-R0-19.
NOT covered (remain PROVISIONAL): CONF-R0-20 (SCIM paging exception). Configuration hierarchy (R0 LLD §6.6) was NOT covered on 2026-12-01
and was APPROVED as written by the Architecture Owner on 2026-12-02 together with R1 (R0 LLD text and FC-R0-v1.0 content unchanged).
OPEN decisions remain OPEN; implementation-time decisions remain implementation-time.

R0 LLD:
GENERATED — Docs/master/EMS_LLD_R0_v1.0.md v1.0 (Sections 1–20, Parts 1–3)

R0 GENERATION AUTHORIZATION:
GRANTED by user command "Proceed with R0" (2026-12-01)

R1 GENERATION AUTHORIZATION:
GRANTED by user command "Proceed with R1" (2026-12-02), after the final pre-generation gate PASSED.
Authorizes generating the R1 LLD document only — not approving or freezing it, not implementing R0 or R1.

CURRENT SECTION:
R0 implementation (S00–S13 slice plan, R0 LLD §17). R1 LLD approved and frozen; R1-FIRST-IMPLEMENTATION-SLICE = NONE until the R0 release gate (BLK-R1-01).
(History, superseded 2026-12-10: "(no R0 implementation in repo)".)

CURRENT TASK:
R0 implementation S00 Foundation, checkpointed S00-C0 … S00-C10 (resumed by Architecture Owner instruction 2026-12-02; this lifts the
S00 sequencing pause). CKPT-R0-S00-C1, -C2, -C3 COMPLETE; C4 CLOSED (2026-12-03, CKPT-R0-S00-C4-FINAL-CLOSURE: implementation, real CI, operational
closure and `main` required check `Quality gates` all verified). C5 CLOSED (PR #2 merged as `5871934`; `main` CI run 47151578859
`Quality gates` SUCCESS incl. unit + integration steps; verified via public GitHub API at CKPT-R0-S00-C6).
C6 CLOSED (PR #3 merged as `3ffb668`; merged tree identical to `22f3481`; `main` CI run 47156393662 `Quality gates` SUCCESS incl. unit + integration steps; verified via public GitHub API at CKPT-R0-S00-C7). Production TenantTx stays S01 (R0 LLD §17).
C7 MERGED / Enforcement VERIFIED (PR #4 merged as `a713e51`, merged tree identical to `3bd7ec9`; PR run 47162813450 and `main` run 47163943854 both SUCCESS for `Quality gates` and `Security gates`; verified via public GitHub API at CKPT-R0-SYNC-02, 2026-12-04). C7 enforcement VERIFIED: ruleset `protect-main` (id 28665602, active) requires both `Quality gates` and `Security gates` (GitHub Actions, integration 15368), with `non_fast_forward` and `deletion` preserved; ruleset updated 2026-12-04T07:23:18Z by the Architecture Owner, verified via public GitHub API 2026-12-04T07:26Z. C7 closed. Tracked non-blocking findings: SECF-R0-01 (plain-TypeScript SAST coverage), SECF-R0-02 (test image CVEs) — `Docs/quality/ARCHITECTURE_AUDIT.md`.
C8 (static governance gates; objective approved by the Architecture Owner 2026-12-04 from the CKPT-R0-SYNC-02 proposal) IN PROGRESS — implementation MERGED (PR #6 merged 2026-12-04T08:09:47Z as `a58befd` (parents `2ea5a4a`, `547e6db`; tree identical to `547e6db`); PR run 47292694823: attempt 1 `Quality gates` FAILED in `Integration tests (Testcontainers)` (OBS-01, root cause not confirmed), attempts 2 and 3 both checks SUCCESS before merge (no bypass needed; ruleset unchanged since 2026-12-04T07:23:18Z); `main` run 47295139588 both checks SUCCESS (verified CKPT-R0-SYNC-03)); only the TEST-061 capacity criterion remains. Implemented: ESLint `no-eval`, `no-implied-eval` (R0 LLD §15.3 lint row), PrismaClient import ban outside `packages/kernel/tenant-tx` and `packages/modules/*/infrastructure` (R0 LLD §4.4 [BP-CONSTRAINT]), `child_process` ban in `apps/api|worker|doc-worker` incl. `require()`/`import()` (LLD-R0-SEC-007), `$queryRawUnsafe`/`$executeRawUnsafe` only with a constant SQL literal (LLD-R0-SEC-006; `$executeRawUnsafe` [DERIVED], owner-approved C8 scope); `tools/feature-matrix/` (Blueprint §14 transcribed verbatim, 221 rows) with the LLD-R0-TEST-061 validator (unique IDs, no dangling dependencies, no cycles, [BP] §12.2 rules 1 and 2), blocking in `Quality gates`. TEST-061 capacity criterion BLOCKED — PENDING PRODUCT OWNER INPUT (`budget_points`, `tools/feature-matrix/capacity-budget.yml`); C8 does not close without it. Deferred lint rules (governed code absent): no-tenant-literal, no-money-number, no-io-in-tenant-tx, `queue.add` ban. PR #5 (CKPT-R0-SYNC-02 docs) merged 2026-12-04T07:32:57Z as `2ea5a4a` (parents `a713e51`, `16c7250`); PR run 47289873969 and `main` run 47290100144: `Quality gates` + `Security gates` SUCCESS.
S00-C9 (ADR-003 pooling-mode spike, test-only; authorized by the owner master execution prompt 2026-12-04, step 2) SPIKE EXECUTED on branch `s00-c9-adr-003-pooling-spike` (CKPT-R0-S00-C9): harness `packages/adr-003-spike` (Prisma 7.10.1 + `@prisma/adapter-pg` 7.10.1, PgBouncer 1.26.1 digest-pinned, PostgreSQL 16.16, transaction pooling); Mode A and Mode B both pass pooled `set_config(…, true)` isolation, FORCE RLS, prepared-statement checks and 1 000 concurrent LLD-§5.4.1-shaped TenantTx with 0 failures (3 consecutive runs, 15/15 each); negative control fails as expected (42P05). Findings: Prisma 7 has no consumer for `pgbouncer=true` (ADR-003 text needs an update); Prisma `timeout` alone does not abort an in-flight statement (P2028 at ~7 s), the §5.4.1 server-side `statement_timeout` does (57014 at ~5.0 s); lint gap SECF-R0-03 (proposed); `effect` override for GHSA-7589-6fvf-x4pw. Recommendation Mode A [PROPOSED]; mode selection and ADR-003 text change await the Architecture Owner. Evidence: `Docs/quality/ADR-003_SPIKE_EVIDENCE.md`. TEST-068 NOT complete (production TenantTx + I/O guard are S01).
C9 MERGED (PR #7 merged 2026-12-04T11:56:52Z as `28079f5`; `main` run 47329735808 `Quality gates` + `Security gates` SUCCESS; verified via public GitHub API at CKPT-R0-S00-C10, 2026-12-06 — earlier records still said "PR pending"); ADR-003 mode selection and ADR-003 text update still pending the Architecture Owner.
S00-C10 (runtime and observability bootstrap; objective as proposed in `Docs/execution/EXECUTION_PLAN.md` §6, authorized by the owner master execution prompt 2026-12-06 "complete every approved R0 … observability … work" [DERIVED: D-2 for C10 treated as satisfied by that prompt; the Architecture Owner confirms at PR review]) IMPLEMENTED, locally verified, on branch `s00-c10-runtime-observability-bootstrap` (CKPT-R0-S00-C10): `packages/modules/observability` (`@ems/observability`, R0 LLD §4.3, §14.1, DOM-013) — PII-masking structured logger (pino 10.4.0; LLD patterns email, phone, PAN, Aadhaar, IFSC/account, JWT plus sensitive keys; masked before serialization and again at the sink as parsed data), request context (`request_id` server-generated, validated `correlation_id`, `bindIdentity` for the S01 tenant/actor), OpenTelemetry SDK bootstrap (sdk-trace / sdk-metrics 3.1.2, OTLP/HTTP exporters 0.302.0, W3C trace context; no auto-instrumentation), `http_server_duration_seconds{route,method,status}` enforced by an SDK allowlist view; `apps/api` (`@ems/api`, NestJS 12.6.3 on Fastify 5.12.8) — LLD-R0-API-054 `/healthz` (liveness, no dependency) and `/readyz` (one port per dependency, DB now; Redis/KMS register with their adapters; 200/503; bounded timeout; no error detail in the body), edge hooks (server span continuing `traceparent`, `x-request-id`, route-template-only access log), framework logs routed through the masking logger; `infra/otel/collector.local.yaml` (core collector 0.166.0 digest-pinned, loopback, debug exporter only; `otelcol validate` exit 0). Tests: LLD-R0-TEST-055 PASS (CI unit suite; every entry point incl. child bindings and error stacks); LLD-R0-TEST-057 PASS at mechanism level (package + api edge; full pass after S01 binds real tenants/actors); API-054 unit (fake ports) and integration (Testcontainers PostgreSQL 16.16: up → 200, stopped → 503, credential absent from logs). Local gates all pass: frozen install, lint, lint policy 34/34, feature matrix, format, typecheck, build, unit, integration, CI policy, `pnpm audit` high/critical 0 (4 moderate, same as `main`), gitleaks, Semgrep, Trivy fs/config. End-to-end smoke (built api + PostgreSQL + collector 0.166.0): server spans with `request_id`, `http.route`, status received; inbound trace continued. Fixed during the smoke: pool error events attributed to a finished request (`runOutsideRequestContext`); error class lost to pino's standard `err` serializer. Excluded (D-3 / OPEN-R0-03): backend exporter, base dashboards, secret store + TEST-060. Deployment obligation [DERIVED]: the ingress must not expose `/healthz`, `/readyz` publicly (API-054 "network-restricted"). GitHub CI: not yet run (PR pending).
C10 MERGED (PR #8 merged 2026-12-06T09:26:32Z as `1d2e354`; PR run 47632989340 and `main` run 47633134076: `Quality gates` + `Security gates` SUCCESS; ruleset `protect-main` unchanged — required checks `Quality gates`, `Security gates`, plus `non_fast_forward`, `deletion`; verified via public GitHub API at CKPT-R0-SYNC-04, 2026-12-06).
ADR-003 Mode A SELECTED 2026-12-06 by Abhishek Sharma, who holds the Architecture Owner role (CURRENT_STATE owners table), in the owner directive of 2026-12-06 — this is the Architecture Owner decision ADR-003 item 4 awaited, not a pending recommendation; no further approval is required (ADR-003 was approved 2026-12-01 with the selection deferred to the spike; [BP] §12.4 dual approval applies to priority changes only). Recorded as ERRATA-R0-05 (selection, versions, Prisma 7 wording of the modes; frozen LLD text not rewritten). Implementation configuration: `infra/pgbouncer/pgbouncer.ini` (frozen Mode A settings, guarded by `packages/db/test/pgbouncer-config.test.ts`) and ESLint rule banning `statementNameGenerator` outside `packages/adr-003-spike` (5 lint-policy fixtures). Production TenantTx (S01) adopts Mode A; TEST-068 is re-run on it there.
C8 CLOSURE IMPLEMENTED (closes when its PR merges with both checks green): `tools/feature-matrix/capacity-budget.yml` for all seven releases — `budget_points` = Blueprint §8.3 delivery-weeks (R0 6, R1 10, R2a 12, R2b 8, R3 10, R4 10, R5 10; total 66 = §8.2), set under the Product Owner's delegation in the owner directive 2026-12-06 (field compulsory: R0 LLD §15.3 file shape + validator); feature lists generated from the matrix; `pnpm validate:feature-matrix` now passes `--require-capacity`, so TEST-061 capacity is enforced in CI (capacity: PASS, 221 features). Unit rationale: [BP] §12.2 rule 7 trades scope against equal-effort scope or the release date, and EMS has one delivery lane, so the approved schedule is the only sourced capacity figure; no estimate was made. The 15-week target stays an optimisation objective (`Docs/execution/EXECUTION_PLAN.md` §2–§3, unchanged: R0 then R1 are the only releases that can fit; R2a is calendar-bound by pilot shadow-payroll cycles; R2a–R5 LLDs are not yet approved).
S01-C1 IMPLEMENTED — locally verified; PR pending (branch `s01-c1-migrations-gate1`, stacked on the SYNC-04 branch): `packages/db/bootstrap/0000_cluster_roles.sql` (five roles + settings verbatim from R0 LLD §6.2.1; [DERIVED] `GRANT CREATE ON DATABASE` to `migrator`, which §6.2.1 needs for its schemas and extension; no passwords — secret store, OPEN-R0-03); `packages/db/migrations/0001_foundation.sql` + `.down.sql` (§6.4 row 0001: extension, `control`/`app`/`ref` schemas, grants, `app.current_tenant()`, `app.reject_mutation()`); repo-pinned runner `packages/db/src/migrate.ts` (§6.4 [LLD-DECISION]: runs only as `migrator`, advisory lock, one transaction per file with `lock_timeout = 3s`, `-- ems:phase` / `-- ems:reversible` / `-- ems:rollback` headers, checksum-locked history in `ems_migrations.applied`); Gate 1 scanner `packages/db/src/gate1.ts` (LLD-R0-TEST-013 checks + F-11 helper body; [DERIVED] extra checks: no extra policy, no `tenant_id` in `ref`, no tenant data outside `app`/`control`) with the reviewed allowlist `packages/db/gate1-control-allowlist.json` (empty: no control table yet). Tests: `gate1.int.test.ts` (real schema 0 violations; template tables incl. partitioned table 0 violations; 21 negative fixtures, one per rule), `roles.int.test.ts` (LLD-R0-TEST-020), `migrate.int.test.ts` (refusal, apply, no-op, history hidden, `current_tenant()` semantics, `reject_mutation()`, checksum tamper, failed migration fully rolled back, irreversible refusal, down to empty + re-apply), unit tests for file validation and the allowlist; ci-policy guard asserts the three suites run in the integration gate unskipped. S01 completion criterion "Gate 1 scanner live" is met once this PR merges green. Local: lint, lint-policy, feature-matrix, ci-policy, format, typecheck, build, unit, integration (`@ems/db` 64/64) PASS. Not yet CI-verified. Noted for S01-C4 (not resolved here): R0 LLD §17 lists the idempotency interceptor (TEST-022) under S01 while the idempotency table is migration 0004 under S03.
S01-C1 MERGED (PR #10 merged 2026-12-06T10:05:21Z as `6d34edc`) and SYNC-04 MERGED (PR #9 merged 2026-12-06T10:00:41Z as `af8b72c`); `main` run on `6d34edc`: `Quality gates` + `Security gates` SUCCESS (2026-12-06T10:06Z), verified via public GitHub API at CKPT-R0-S01-C2. S01 completion criterion "Gate 1 scanner live" MET (Gate 1 runs in the required integration gate on every PR). S00-C8 CLOSED.
S01-C2 IMPLEMENTED — locally verified (branch `r0-consolidated-release`, the single R0 integration branch per the owner directive 2026-12-06): `packages/db/migrations/0002_ref.sql` + `.down.sql` (R0 LLD §6.4 row 0002) — the 11 `ref` tables of §6.2.3 verbatim (LLD-R0-DB-054..064) and the S01 reference seeds: 39 permissions + 7 system roles + role grants (§13.1 matrix, §20 frozen lists), SOD-001/SOD-002, 16 module codes (bit_index 0..15 in §20 order), 6 quota codes, 24 retention policies (§6.5, all SEED, OPEN-R0-06). [DERIVED], labelled in the file: module `first_release` (feature matrix + Phase 0 §A.3 module map; informational only), quota unit/period (from the code names), permission descriptions, system-role `name_i18n_key`/`default_scope`, AFTER_EVENT basis where §6.5 gives only a period. Seeds owned by later slices per R0 LLD §17 "Seed" column stay empty here: `ref.event_registry` (S03, generated from packages/contracts), `ref.upload_purposes` (S10), `ref.notification_templates` (S11); `ref.data_dictionary` rows ship with each classified column (§6.5). SOD-002's TENANT_ADMIN exception is a service rule (S08). Tests: `ref-seeds.int.test.ts` (15: exact table set, no tenant_id, frozen-list equality, step-up/class cells, per-role counts, SoD invariants, CHECK ordering, module bits, quotas, retention SEED, slice-owned seeds empty, runtime roles SELECT-only via catalog + real write attempts); `migrate.int.test.ts` derives the latest version from disk; ci-policy guard enforces the new suite unskipped. Local: format, lint, ci-policy, lint-policy, feature-matrix (+capacity), typecheck, build, unit, integration PASS.
S01-C2 MERGED (PR #11 `r0-consolidated-release` -> `main`, merged 2026-12-06T14:41:16Z as `e834612`; PR run 47662170180 and `main` run 47662332031 `Quality gates` + `Security gates` SUCCESS; verified via public GitHub API 2026-12-07). S01-C3 IMPLEMENTED — locally verified, commit `bc388b0` on `r0-consolidated-release` (CKPT-R0-S01-C3): `packages/kernel` — UUIDv7 (monotonic), RFC 9457 Problem Details + catalog, TenantContext, TenantTx on Prisma 7.10.1 Mode A through the frozen PgBouncer config with the 5 s abort, external-I/O guard (`SYSTEM_IO_IN_TRANSACTION`), afterCommit hooks and OTel metrics (duration, total, retries, afterCommit errors); ESLint `no-io-in-tenant-tx`, generated-PrismaClient import ban and kernel boundaries (+ lint-policy fail/pass fixtures); ci-policy guard keeps the kernel integration suite unskipped. TEST-068 VERIFIED locally (5 s abort with rollback and no setting leak; I/O guard inside a real TenantTx through PgBouncer). ADR-003 acceptance re-run on the production TenantTx: 1 000 concurrent TenantTx across 50 tenants — 0 statement/protocol errors, 0 cross-tenant reads, all 1 000 commit and persist; no named prepared statements on pooled server connections. Pool-admission refusals (Prisma P2028 -> 503 `SYSTEM_TIMEOUT`, measured 0–482 per 1 000-burst on the local host) are retried after Retry-After and logged per round: recorded as PERF-R0-01 (see BLOCKERS). Local: format, lint, ci-policy, lint-policy, feature-matrix (+capacity), typecheck, build, unit, integration (db 79, api 3, kernel 8) PASS. CI for `bc388b0`: UNVERIFIED (awaits the consolidated PR run).
S01-C4a IMPLEMENTED — locally verified, commit `f444515` on `r0-consolidated-release` (CKPT-R0-S01-C4a): rate limiter in `apps/api/src/http/rate-limit/` — tier table verbatim from Blueprint v5.1 §11.2 p45 (read from the rendered page: per user 60/120/300, per tenant 600/2,400/12,000 or contractual, bulk/export concurrent 1/2/5, auth per IP 10/10/10, webhooks per tenant 300/1,000/3,000, bot per user 20/30/60 rpm); atomic Lua on redis-cache using the Redis clock (sliding-window counter `rl:{scope}:{id}:{window}`, lease set for bulk concurrency); Fastify preHandler → 429 `RATE_LIMIT_EXCEEDED` (RFC 9457) + Retry-After + RateLimit-Policy/RateLimit; metric `rate_limited_total{scope}` (§14.1). Cache down: reads open, auth fails closed (503 `SYSTEM_TIMEOUT` + Retry-After, [DERIVED] from the §14.3 PostgreSQL-down precedent — no new error code), non-auth writes open ([DERIVED] CONF-IMPL-R0-02). [DERIVED] `ioredis` 6.1.1 (BullMQ's client) and `redis:7.4.7-alpine` pinned by digest (no Redis version fixed in Blueprint/LLD). TEST-025 VERIFIED locally: 23 integration tests (every scope x tier exact limit then 429, tenant/user isolation, health unlimited, sliding-window Retry-After, bulk concurrency + lease expiry, cache-down degrade), stable over 3 consecutive runs; policy unit test; ci-policy guard. Classifier wiring to the verified JWT/TenantContext is S07 (OPEN-R0-02). Local: format, lint, ci-policy (15), lint-policy, feature-matrix (+capacity), typecheck, build, unit, integration (db 79, api 26, kernel 8) PASS. CI: UNVERIFIED (awaits the consolidated PR run).
PR #12 MERGED (`r0-consolidated-release` @ `7d1e4e6` -> `main`, merged 2026-12-07T05:32:36Z as `fcb2756`; PR run 47756603964 `Quality gates` + `Security gates` SUCCESS — so S01-C3 `bc388b0` and S01-C4a `f444515` are CI-VERIFIED; `main` run 47757071845 was IN PROGRESS at 2026-12-07 and is UNVERIFIED; public GitHub API). Branch fast-forwarded to `fcb2756`. CKPT-R0-S01-C4 (b, c, d) on `r0-consolidated-release`, all locally verified, CI UNVERIFIED: S01-C4b `3f48576` — `apps/api/src/http/concurrency/etag.ts` (ETag `W/"{version}"`, If-Match parsing with RFC 9110 any-match, 428 `VALIDATION_PRECONDITION_REQUIRED`, 412 `CONFLICT_VERSION_MISMATCH`; [DERIVED] `*` = no usable precondition → 428) + catalog-driven harness `test/support/etag-contract.ts`; TEST-023 = MECHANISM-VERIFIED, NOT PASSED (no R0 catalog route with an R/IM ETag column is implemented; ~40 such routes land from S02). S01-C4c `f0b7acd` — SCAFFOLDING: `apps/api/src/http/idempotency/idempotency.ts` implements the §8.3 decision logic against an `IdempotencyStore` port and `ResponseCrypto` = the frozen §20 `CryptoFacade.encryptField/decryptField` signature (class A); 10 scaffolding unit tests with an in-memory store and a crypto test double. No PostgreSQL store, no crypto, no HTTP wiring. TEST-022 = NOT COMPLETE / BLOCKED (migration 0004 S03; S05 CryptoFacade needing D-3/OPEN-R0-03 KMS; OPEN inputs: response `purpose`, §8.3 "selected headers"). S01-C4d `1fe9a2d` — global RFC 9457 handling (`apps/api/src/http/problem-filter.ts`, Nest global filter in `createApp`; framework errors mapped onto the frozen catalog, no new codes: [DERIVED] 404/405 → NOT_FOUND_RESOURCE, 400/413/415 → VALIDATION_FAILED, else SYSTEM_INTERNAL) and TEST-024: 600 seeded adversarial requests on the real api composition, 0 leaks; negative control (filter removed) fails as expected. TEST-024 = PASS for the routes R0 has implemented (API-054 + unmatched paths); it extends to each catalog route as it lands. Local evidence: format, lint, typecheck, build, unit, ci-policy (16), lint-policy PASS; `@ems/api` integration 26 PASS; `@ems/kernel` integration 8 PASS x2 (ADR-003 burst: 0 first-attempt start refusals in both runs, 1 671 / 2 028 ms).
S01 EXIT ASSESSMENT (2026-12-07, CKPT-R0-S01-EXIT) — **S01 = PARTIAL**. R0 LLD §17 row S01: completion criterion "Gate 1 scanner live" = MET (TEST-013 runs in the `Quality gates` integration step; CI-verified on `main` runs 47662332031 / 47757071845). Tests: TEST-013 skeleton PASS (CI); TEST-020 PASS (CI); TEST-068 PASS (CI, PR #12 run 47756603964); TEST-025 PASS (CI, PR #12); TEST-024 PASS locally for the implemented routes only (CI UNVERIFIED, `1fe9a2d`); TEST-023 MECHANISM-VERIFIED, NOT PASSED (no implemented R/IM route); TEST-022 BLOCKED (S03 migration 0004 + S05 CryptoFacade). Deliverables: 0001, 0002 + ref seeds MERGED; TenantTx, UUIDv7, Problem+JSON, TenantTx metrics DONE; rate limiter DONE (classifier wiring S07); idempotency interceptor SCAFFOLDING only (no store, no crypto, no HTTP wiring). Open: PERF-R0-01 (owner). S03 ELIGIBILITY [DERIVED]: §17 lists S01 as S03's only dependency. S03 consumes the completed S01 parts (TenantTx, UUIDv7, Problem+JSON, migrations 0001/0002, Gate 1); the incomplete S01 items cannot complete before S03 by construction (TEST-022 needs S03's own migration 0004) and S03 does not consume them. Same reasoning as the recorded S01-on-partial-S00 eligibility. S01 stays PARTIAL; S03 work does not close any S01 criterion.
[CONFLICT, Tier-2, CONF-IMPL-R0-03, found 2026-12-07 at S03 prerequisite check] R0 LLD §17 lists S01 as S03's only dependency, but §6.4 freezes migration numbering (0003 = S02 control plane, 0004 = S03 idempotency/outbox/inbox) and the repo-pinned runner refuses non-contiguous versions (`packages/db/src/migrate.ts:89`, "migration versions must be contiguous from 0001"). So 0004 cannot be applied before 0003 exists. Not done: renumbering (frozen §6.4) or relaxing the runner (S01-C1 contract, TEST covered). Resolution [DERIVED, no contract change]: implement S02's migration 0003 first (code-eligible — S02 depends only on S01; D-4 gates only S02's staging completion criterion "probe p99 <= 5 s on staging" and its infra), then 0004. S02 stays IN PROGRESS / staging-blocked after 0003; S03 proceeds after 0003. Next exact actions (CKPT-R0-S03-PREREQ, 2026-12-07): (1) engineering: S02-C1 = migration 0003 per R0 LLD §6.4 row 0003 — DDL verbatim for LLD-R0-DB-001 control.tenants, -002 tenant_routing, -003 tenant_status_history, -004 approval_requests, -005 capability_matrix (+ §6.5 seed), -006 platform_audit_events, -024 platform_audit_head, -007 platform_operators, -020 control.outbox_events (LLD lines ~914–1195; confirm the exact table list against the §6.4 row text before writing), Gate 1 allowlist update for the new control tables, integration tests on the S01-C2 pattern; then S03-C1 = migration 0004 (DB-025/026/027 verbatim, LLD lines 1545–1607) + RLS/grant/constraint tests; then reassess the idempotency store (TEST-022 stays BLOCKED until S05 crypto too). (2) owner: open https://github.com/shershahh/EMS/compare/main...r0-consolidated-release; decide PERF-R0-01, CONF-IMPL-R0-02, HTTP mappings (d1–d5), CONF-IMPL-R0-03 resolution; D-3, D-4, OPEN-R0-02. Resume: `git checkout r0-consolidated-release && git pull --ff-only && pnpm install && pnpm test:unit && pnpm test:integration`.
CHECKPOINT EVIDENCE (2026-12-10, CKPT-R0-S09-C1). Owner-authorized push `5bba8d8..5d876b3`; PR #13 run 48501455268 SUCCESS (Quality + Security gates) ⇒ S06-C1 `f446e2e`, S07-C1 `c3007bb` CI-VERIFIED. S08-C1 = migration 0009 (DB-028/029/030/011, blocks byte-copied, dependency-ordered) + `authz-tables.int.test.ts` (33), commit `2463317`; S09-C1 = migration 0010 (DB-031..035 verbatim) + `org-tables.int.test.ts` (43), commit `03a2f29`; full local gates PASS (db 287); mutation checks caught. Not pushed → CI UNVERIFIED. Resume file: `Docs/execution/EXECUTION_CHECKPOINT.md`.
CHECKPOINT EVIDENCE (2026-12-11, CKPT-R0-S12-C2a). Owner-authorized push `5d876b3..86aa178`; PR #13 run 48554877834 SUCCESS (Quality + Security gates) ⇒ S08-C1..S12-C1 (migrations 0009–0013) CI-VERIFIED. Local, CI UNVERIFIED: S10-C2 `1e9b7d7` (`@ems/storage`: [BP] §3.4.2 port, S3-compatible adapter, key layout CONF-IMPL-R0-07, router, capability probe; unit 12 + LocalStack S3 integration 13), S11-C2a `ac02050` (`@ems/notification`: Mustache renderer TEST-037 + NotificationFacade.request; unit 8 + integration 6; CONF-IMPL-R0-08), S12-C2a `7fdf281` + `0ee3bee` (`@ems/workflow`: §7.2 schema + §11.1 validator rules 1–10, TEST-031 on fast-check 4.11.0; 15 unit; CONF-IMPL-R0-09). New OPEN-DECISION W1; new DEFER-S12-01. R0 release gate NOT passed.

CHECKPOINT EVIDENCE (2026-12-10, CKPT-R0-S12-C1). S10-C1 = migration 0011 (DB-016/017 control + DB-042 app, verbatim, parity diff 0; Gate 1 allowlist +2) + `storage-tables.int.test.ts` (19), commit `a6aa0ca`; S11-C1 = migration 0012 (DB-043..046 verbatim) + `notification-tables.int.test.ts` (32), commit `497b7ed`; S12-C1 = migration 0013 (DB-047..053 verbatim) + `workflow-tables.int.test.ts` (55), commit `96dc5cf`. All R0 migrations 0001..0013 now exist. Full local gates PASS (integration db 393, api 26, kernel 23, control-plane 8, crypto 8); mutation checks caught for all three. No seed: providers = deployment job (§6.5), upload purposes = U1, notification templates = N1 (OPEN-DECISION). Not pushed → CI UNVERIFIED. Resume file: `Docs/execution/EXECUTION_CHECKPOINT.md`.
CHECKPOINT EVIDENCE (2026-12-10, CKPT-R0-S07-C1). S07-C1 = migration 0008 (DB-008/009 control, DB-021/022/010 app; byte-copied, parity diff 0; DB-011 left to 0009) + `packages/db/test/identity-tables.int.test.ts` (32) + Gate 1 allowlist +2, commit `c3007bb`; full local gate suite PASS (db 211, ADR-003 refusals [0]); mutation checks caught. NOT PUSHED → CI UNVERIFIED. Owner-visible DDL note I1 (BLOCKERS). Resume file: `Docs/execution/EXECUTION_CHECKPOINT.md`.
CHECKPOINT EVIDENCE (2026-12-10, CKPT-R0-SYNC-05 + CKPT-R0-S06-C1). R0/R1 approval/freeze metadata synchronized (APPROVED/FROZEN both; historical wording kept and labelled). S06-C1 = migration 0007 (DB-012..015 control, DB-036/037/023 app; DDL byte-copied, parity diff 0; no seed per §6.5) + `packages/db/test/config-tables.int.test.ts` (30) + Gate 1 allowlist +4, commit `f446e2e`; full local gate suite PASS (db 179); mutation checks caught. NOT PUSHED (session permission policy refused the push) → CI UNVERIFIED. S06-C2 BLOCKED on E1–E3, Q1, CF1 (BLOCKERS 2026-12-10). Resume file: `Docs/execution/EXECUTION_CHECKPOINT.md`.
CHECKPOINT EVIDENCE (2026-12-09, CKPT-R0-S05-C1). S05 eligibility gate + partial implementation, commit `2f9198c`: migration 0006 (DB-018, DB-019, DDL verbatim, no seed) + `@ems/crypto` (§20 encryptField/decryptField, ESDK v2 committing suite, caching CMM 300 s / 10 000 / 100 MiB, KMS retry standard ×3, Class C alias, scheduleClassShred → 501). TEST-051 + TEST-052 PASS locally (LocalStack 4.9.2 KMS). Gates: `pnpm format:check`, `pnpm lint`, `pnpm test:ci-policy` (19), `pnpm test:lint-policy` (56), `pnpm test:feature-matrix` (19), `pnpm validate:feature-matrix`, `pnpm typecheck`, `pnpm build`, `pnpm test:unit` (crypto 18, control-plane 116), `pnpm test:integration --force` (10/10 tasks: db 149, api 26, kernel 23, control-plane 8, crypto 8), `pnpm install --frozen-lockfile` all PASS locally. CI: CI-VERIFIED for `2f9198c` (PR #13 run 48290354873: `Quality gates` + `Security gates` SUCCESS, 2026-12-09, GitHub Actions API). Blocked parts and CONF-IMPL-R0-07: Docs/execution/S05_CRYPTO_ELIGIBILITY.md.
CHECKPOINT EVIDENCE (2026-12-08, CKPT-R0-S02-C2a). S02-C2 eligibility gate + partial implementation. AUTHORIZATION: owner instruction 2026-12-08 (S02-C2, scope-gated) + owner directive 2026-12-06 (continue independent work while a dependency is blocked); EXECUTION_PLAN §4.2 'not authorized until S00 completes' is superseded by CKPT-R0-SYNC-04 (stale text, flagged). ELIGIBLE and DONE — S02-C2a, commit `11e61e0`: new module `packages/modules/control-plane` — TenantGuard (R0 LLD §5.4.7: local 2 s → redis-control `t:{id}:status` → `control.tenants` via platform_ro; capability default GET→SIGN_IN_READ else WRITE; ALLOW / DENY → 403 TENANT_CAPABILITY_DENIED or 423 TENANT_LOCKED in SECURITY_LOCK / ADMINS_ONLY via `SystemRoleCheck` port (F-07) / adapter-handled modes passed through; writes fail closed 503 TENANT_STATUS_UNAVAILABLE, reads ≤ 30 s stale [BP] §2.3 rule 4; single-flight; unlisted states deny, CONF-R0-17) and the kill-switch publisher (SET + PUBLISH `ctl:tenant-status`) / subscriber (local eviction). All error codes already in the frozen catalog; no contract, migration or kernel change. BLOCKED (not implemented): tenant transitions TL-01..12, approvals, provisioning saga, API-056..060/069, EVT-001 outbox write, platform audit chainer — see BLOCKERS CKPT-R0-S02-C2a. Tests: control-plane unit 116 PASS, integration 8 PASS (TEST-043 service level, TEST-045 mechanism, 3-instance kill-switch eviction, platform_ro least privilege); mutation checks: writes-served-stale, no-eviction-epoch, fail-open-on-missing-row and subscriber-not-evicting each FAIL the suite, files restored byte-identical. Full gate suite PASS locally on the `11e61e0` tree. CI: S04-C1 is CI-VERIFIED — run 48082438794 on `b5c4a47` (empty re-trigger commit, tree = `6df6f06`) `Quality gates` + `Security gates` SUCCESS (the CKPT-R0-S04-C1 'CI UNVERIFIED' notes are stale). `11e61e0`: CI UNVERIFIED until PR #13 runs on it.
CHECKPOINT EVIDENCE (2026-12-08, CKPT-R0-S04-C1). S04-C1 = migration 0005 (`app.audit_pending`, `app.audit_events` RANGE(at) with DEFAULT + 13 monthly partitions, `app.audit_chain_heads`, `app.audit_exports`): DDL verbatim from R0 LLD §6.2.4 (80/80 lines, `app.reject_mutation()` left to 0001 per §6.4); [DERIVED] CONF-IMPL-R0-05 partition window = apply-time UTC month + 12; ENABLE+FORCE RLS + tenant_isolation on all 4 tables and all 14 partitions; grants exactly §6.2.4; immutability triggers stop the owner (P0001 EMS_LEDGER_IMMUTABLE); 33 integration tests as app_rw incl. cross-tenant SELECT/UPDATE/DELETE/INSERT, no-context, partition-child denial, policy and trigger mutation checks; Gate 1 zero violations; full gate suite PASS locally (db 142, api 26, kernel 23). VERIFIED locally; CI UNVERIFIED until PR #13's run on the new head. S04 status: C1 DONE; C2 AuditFacade BLOCKED (S05 AUDIT-B / KEK-B, D-3); C3 chainer BLOCKED (A1 canonical-row encoding OPEN-DECISION; scheduler needs S03-C2b); export BLOCKED (S05, S10, OPEN-R0-06). Unchanged: S01 PARTIAL; S03-C2a BLOCKED (O1–O8); TEST-022 BLOCKED; PERF-R0-01 UNRESOLVED (start refusals [999,819,415,0], 0 statement errors); `platform_audit_head` genesis OPEN-DECISION. Next: see NEXT_ACTIONS.md (CKPT-R0-S04-C1).
CHECKPOINT EVIDENCE (2026-12-08, CKPT-R0-IDEM-STORE + CKPT-R0-S03-C2a-PREP). CI: PR #13 head `e46a53c`, run 47800188555 (`pull_request`): `Quality gates` (incl. Integration tests (Testcontainers)) + `Security gates` SUCCESS, verified via the public GitHub API => S02-C1 `6d8c9bc` and S03-C1 `fd1da54` are now CI-VERIFIED (run 47800031373 on `fd1da54` was cancelled — superseded, not a failure). PR #13 NOT merged. | CKPT-R0-IDEM-STORE | commit `ec898fd` | files: packages/kernel/idempotency/{store.ts,index.ts,test/idempotency-store.int.test.ts} (new), packages/kernel/index.ts + tsconfig(.test).json, apps/api/src/http/idempotency/idempotency.ts (port moved to kernel and re-exported), apps/api/test/idempotency.test.ts, tools/ci-policy | contract: R0 LLD §8.3 + DB-027; owner tenancy = kernel (§6.2 line 'app.idempotency_keys | tenancy', §4.4 'tenancy (kernel)'); one TenantTx per port call; parameterised tagged `$queryRaw`/`$executeRaw` only, no PrismaClient import in the kernel; `tenant_id` from the verified TenantContext. Port change (internal S01-C4c scaffolding, not in FC-R0-v1.0): `IdempotencyScope` = `{context: TenantContext, actorId}` (was `{tenantId, actorId}`) so the adapter can open a TenantTx. [DERIVED] guards: complete/release/takeover act only on `state = 'IN_PROGRESS'` (a COMPLETED response is never overwritten or released = exact replay); begin re-tries INSERT (max 3) when the conflicting row vanished before the SELECT. Lease/TTL instants are the caller's (app clock), as the S01-C4c port already defined; §8.3 text says DB `now()` — recorded, unchanged. | tests: 15 integration tests as app_rw through PgBouncer Mode A — begin/replay, complete exact bytes+headers, no overwrite, release vs COMPLETED, takeover CAS, deleteExpired CAS, (tenant, actor) scoping, 50-way begin race = 1 insert, 20-way takeover race = 1 winner, 10 concurrent completes = 1 stored, tenant B no-ops on A's key, raw-SQL RLS denial (SELECT 0, UPDATE 0, INSERT for B = RLS error), malformed context, DB CHECK 23514 (key length, 32-byte hash), input validation. MUTATION: removing the complete state guard and the takeover CAS => 3 tests fail; file restored byte-identical (cmp). | gates before commit: format:check, lint, test:ci-policy, test:lint-policy, test:feature-matrix, validate:feature-matrix, typecheck, build, test:unit all PASS; `test:integration --force` PASS (db 109, api 26, kernel 23). Docker: `docker ps -a --filter label=org.testcontainers=true` empty after runs. CI for `ec898fd`: UNVERIFIED until PR #13 runs on it. | PERF-R0-01 evidence (no change made): ADR-003 1 000-burst start refusals per round today: full turbo [273,0] 3 484 ms and [538,0] 4 351 ms; kernel package alone [325,0]; the UNCHANGED tenant-tx suite alone [445,0] 4 092 ms — host-load dependent, not caused by this checkpoint (the S03-C1 run had 0). A kernel `fileParallelism: false` experiment did not help and was reverted. | TEST-022 stays BLOCKED (response encryption = S05 CryptoFacade, D-3 / OPEN-R0-03; crypto purpose and hashed headers OPEN). | CKPT-R0-S03-C2a-PREP (docs only): `Docs/execution/S03-C2a_EVENT_CONTRACT_DERIVATION.md` — the catalogue has 22 events (EVT-001..022; '23' in the prior handoff was a miscount, EVT-023 is only the next free ID); 14/22 fully derivable from approved DDL/§4.5; 8 open items O1–O8 (registry seed placement vs frozen 0004/§6.4, numeric(20,4) JSON encoding, sha256 encoding, change enums EVT-009/011/012, EVT-019 'public' vs DDL 'PUBLIC', EVT-019 untyped fields, registry consumer job names, EVT-015 dueAt nullability). S03-C2a/C2b NOT implemented: doing so would fix unapproved types into a frozen v1 contract.

CHECKPOINT EVIDENCE (2026-12-07). PR #13 (`r0-consolidated-release` -> `main`, opened by the owner) run 47759567326 on `6ffd8fd`: `Quality gates` + `Security gates` SUCCESS => `3f48576`..`6ffd8fd` CI-VERIFIED, incl. TEST-024 (`1fe9a2d`) — TEST-024 = PASS (local + CI) for the routes R0 has implemented; TEST-023 stays MECHANISM-VERIFIED; TEST-022 stays BLOCKED. PR #13 NOT merged. | CKPT-R0-S02-C1 | commit `6d8c9bc` | files: packages/db/migrations/0003_control.sql + .down.sql, gate1-control-allowlist.json (9 tables), test/control.int.test.ts (new, 8), test/gate1.int.test.ts + gate1-allowlist.test.ts (allowlist defaults), tools/ci-policy | contract: 9/9 DDL blocks byte-identical to R0 LLD §6.2.2 (DB-001..007, -020, -024) incl. GRANT lines = EXACT MATCH; capability seed = §6.5 table, 60 rows v1 = EXACT MATCH; `platform_audit_head` genesis row not seeded = EXPLICIT LLD AMBIGUITY [OPEN-DECISION]; `control` has no RLS by design (LLD-R0-ADR-002) = APPROVED | negative paths: exact grant matrix; injected app_rw grant caught then revoked (mutation check); app_rw/analytics_ro 42501 on all 9 tables; platform_ro 25006 (read-only role setting) and 42501 (no privilege) on write; control_rw 42501 on history/audit UPDATE+DELETE, matrix INSERT/UPDATE, tenant DELETE, head INSERT; 15 CHECK/UNIQUE/FK violations with exact SQLSTATEs; down to 0002 + up | VERIFIED locally; CI UNVERIFIED | | CKPT-R0-S03-C1 | commit `fd1da54` | files: packages/db/migrations/0004_eventing.sql + .down.sql, test/eventing-tables.int.test.ts (new, 22), tools/ci-policy | contract: 3/3 DDL blocks byte-identical to R0 LLD §6.2 (DB-025, -026, -027) = EXACT MATCH; Gate 1 zero violations | RLS negative paths, all as app_rw via transaction-local tenant context, per table (outbox_events, inbox_events, idempotency_keys): own rows visible; cross-tenant SELECT (even WHERE tenant_id = B) = 0 rows; cross-tenant UPDATE = 0 rows (inbox: UPDATE not granted, 42501); cross-tenant DELETE = 0 rows and B's rows intact; INSERT with B's tenant_id = 42501; no tenant context = 0 visible and INSERT 42501; re-pointing own row to B = 42501 (outbox, idempotency); MUTATION: policy weakened to USING (true) => cross-tenant count > 0 (assertion would fail), policy restored and its expression re-verified; other runtime roles 42501; 7 constraint cases; 0003 applied before 0004; down to 0003 + up | VERIFIED locally; CI UNVERIFIED | Full gate suite before each commit: format:check, lint, test:ci-policy, test:lint-policy, test:feature-matrix, validate:feature-matrix, typecheck, build, test:unit, test:integration (`--force`: db 109, api 26, kernel 8; ADR-003 burst 0 refusals, 1 791 / 1 726 ms) all PASS. Docker: `docker ps -a --filter label=org.testcontainers=true` empty after each run (Ryuk cleanup); no non-project containers touched. IDEMPOTENCY REASSESSMENT after S03-C1: the S03 persistence half is now AVAILABLE (app.idempotency_keys, RLS-proven). Eligible next, approved by §8.3 + DB-027 (no crypto needed — it stores bytes it is given): a PostgreSQL `IdempotencyStore` adapter running each §8.3 step in TenantTx, owned by the tenancy module (§6.2 ownership table: `app.idempotency_keys` → tenancy; PrismaClient only in `packages/modules/*/infrastructure`, §4.4). NOT eligible: ResponseCrypto (S05 CryptoFacade, D-3/OPEN-R0-03), the crypto `purpose`, canonicalization and hashed-header decisions (S05 design decisions). TEST-022 = BLOCKED until the store adapter AND S05 crypto are implemented and tested. S03-C2 vs S02-C2 ORDER: §17 — S03 depends on S01 only; S02 depends on S01 only; both code-eligible. S02's completion criterion needs staging (D-4); S03's ("relay + DLQ alert proven") does not name staging. S03-C2 scope per §17: event registry seed (generated from Zod in `packages/contracts`, which is still an empty shell — the 23 LLD-R0-EVT entries of §9.1 are the source), OutboxFacade, relay JOB-001..003 (JOB-003 reads `control.outbox_events` as control_rw — exists since 0003), inbox, EnqueueService + signed envelope (§9.2; signing key from the secret store = D-3 dependency to check before implementing the signer), cleanup JOB-004, DLQ monitor JOB-005; API-067/068; TEST-017, 062..067. Recommended next order: (1) tenancy `IdempotencyStore` adapter (small, unblocks half of TEST-022); (2) S03-C2a contracts: §9.1 event schemas in `packages/contracts` + `ref.event_registry` seed + TEST-067; (3) S03-C2b OutboxFacade + inbox (TEST-017 / 062..066 as applicable); signer and relay after checking the D-3 key-source dependency. FRESH-SESSION HANDOFF (2026-12-07): repo `shershahh/EMS`, branch `r0-consolidated-release`, PR #13 open to `main` (owner-opened; never push to `main`). Read first: this file, BLOCKERS.md (top entries), R0 LLD §6.2/§6.4/§8.3/§9.1–9.2/§17. Exact next action: `git checkout r0-consolidated-release && git pull --ff-only && pnpm install && pnpm test:unit && pnpm --filter @ems/db test:integration`, then check PR #13's latest run, then start the tenancy IdempotencyStore adapter (see IDEMPOTENCY REASSESSMENT).
S01 (Kernel & roles) ELIGIBLE [DERIVED]: R0 LLD §17 lists S00 as its only dependency and ADR-003 (its recorded prerequisite) is now selected; the S00 items still open — secret-store wiring + TEST-060, backend exporter, base dashboards — are vendor-gated (D-3 / OPEN-R0-03) and are not consumed by S01 deliverables. S01 starts under the owner directive 2026-12-06 (§3, §5: continue independent work while a dependency is blocked); S00 COMPLETION stays GATED on D-3. R1 BLOCKED (BLK-R1-01).
(Previous: C7 (CI security gates, LLD-R0-TEST-059) IMPLEMENTED on branch `s00-c7-ci-security-gates`, verified locally; PR CI evidence, owner merge and adding check `Security gates` to ruleset `protect-main` pending (2026-12-03, CKPT-R0-S00-C7). C7 objective chosen by the Architecture Owner on 2026-12-03 from the R0 LLD §17 S00 work items (no repository source mapped C7..C10).)
(Previous: C6 IMPLEMENTED on branch `s00-c6-rls-tenanttx`, PR CI + merge pending.)
(Previous: C5 IMPLEMENTED on branch `s00-c5-test-infrastructure`, PR CI + merge pending.)
(Previous: C5 READY — PENDING DOCKER; Docker Desktop now installed and verified.)
(Previous: C4-CLOSURE partially complete — `main` required check pending owner admin action; resolved.)
(Previous:) None in progress. Awaiting Architecture Owner instruction to resume R0 implementation at S00.

LAST COMPLETED SECTION:
R0 Sections 1–20 (design, approved). R1: Sections 1–20 (design APPROVED / FROZEN). R0 implementation in progress (see CURRENT TASK); no R1 implementation exists.
(History, superseded 2026-12-10: "No implementation exists for R0 or R1.")

LAST COMPLETED ITEM:
CKPT-R1-APPROVAL (2026-12-02) — Architecture Owner approved R1 LLD, LLD-R1-ADR-001..005, CONFIG-HIERARCHY; FC-R1-v1.0 FROZEN; repository
readiness check: only Docs/ exists (no code, DB, infra, tests; not a git repo) → R1 implementation BLOCKED (BLK-R1-01). Previous item:
CKPT-R1-P4 — R1-P3-PATCH-04 (HIGH R1-F-16: `StorageFacade.storeGenerated` now drives the unchanged R0 storage lifecycle
with a real `created_by` user; DB-008/045/048/051 adjusted; EVT-007 `reviewerUserId`; max_bytes 10 MiB / 100 MiB [ASSUMPTION]);
cleanup of PATCH-01/02/03 references, `leave.attachment` in §6.5; TEST-081/082; TRACEABILITY_MATRIX R1 rows + REQ-R1-052..118.
Previous item:
CKPT-R1-P3 — R1 LLD Part 3: §15 tests TEST-001..080 + isolation matrix + gates; §16 ADR-001..005 full text (PROPOSED),
conflicts (none new), open decisions, risks RK-01..20; §17 slice plan SLC-R1-01..15 + release verification; §18 review
(HIGH R1-F-01 fixed by R1-P3-PATCH-01: per-policy leave approval definitions; PATCH-02 tickets requester_user_id nullable;
PATCH-03 billing-owner emails via control-plane EmailPort); §19 compatibility (no R0 conflict); §20 FC-R1-v1.0
FROZEN-PENDING-APPROVAL. Previous item:
CKPT-R1-P2 — R1 LLD Part 2: §8 locking (advisory key catalog, aggregates, intent→call→persist), §9 events EVT-001..033 +
jobs JOB-001..029 + fair-share dispatch, §10 cache, §11 workflows/notifications/files/search/integrations, §12 PWA + billing
precision, §13 R1 permission catalog (no new scope/role), classification, threats LLD-R1-SEC-001..019, audit, §14 SLOs/
resilience/DR (runbooks RB-R1-01..05)/deployment. Previous item:
CKPT-R1-P1 — R1 LLD Part 1: scope (51 features), traceability (REQ-R1-052..118, TRC-R1-001..051), architecture,
11 domains + state machines, full DDL (83 DB catalog entries, 82 tables, 247 physical objects), isolation proof,
migrations 0101–0117, seeds, config namespaces, 102 APIs, R1 error codes. ADRs LLD-R1-ADR-001..005 PROPOSED.

NEXT ACTION:
(Current, CKPT-R0-S05-C1, 2026-12-09:) S05 = IN PROGRESS: S05-C1 (0006 + CryptoFacade encrypt/decrypt) done; blindIndex, PV-01/02, JOB-018/019, API-066, TEST-053/054/056 BLOCKED (BLOCKERS CKPT-R0-S05-C1). Next: owner decisions in Docs/execution/DRAFT_DECISION_PACKAGE_2026-12-09.md (draft, not approved); engineering candidate S06-C1 migration 0007 after its own eligibility gate.
(Superseded by CKPT-R0-S05-C1:) (Current, CKPT-R0-S02-C2a, 2026-12-08:) S02 = IN PROGRESS: S02-C1 (0003) + S02-C2a (TenantGuard, kill-switch pub/sub) done; transitions, approvals, provisioning and API-056..060/069 BLOCKED on owner decisions (BLOCKERS CKPT-R0-S02-C2a). Next: record PR #13 CI on `11e61e0`'s successor head; owner decisions PA-1/A1/genesis, O1/O7, D-3, OPEN-R0-02 unblock the rest of S02, S03-C2, S04-C2/C3.
(Superseded by CKPT-R0-S02-C2a:) (Current, CKPT-R0-S04-C1, 2026-12-08:) record PR #13 CI on the new head; then S02-C2 eligibility check (control-plane services on 0003, excluding the platform audit chainer and D-4 staging-gated items); S04-C2/C3 and S03-C2a stay BLOCKED — details in Docs/execution/NEXT_ACTIONS.md.
Next exact actions: (1) engineering: S01 is implementation-complete except the blocked/partial items above; next eligible slice per R0 LLD §17 dependency graph is S02 (needs D-4 staging accounts for its infra parts) — S03 Eventing depends only on S01 and is the next code-eligible slice (migration 0004, which also unblocks the idempotency store half of TEST-022); verify S01 exit criteria first (Gate 1 scanner live, TEST-013 skeleton, 020, 022–025, 068) and record S01 as PARTIAL (TEST-022 blocked, TEST-023 mechanism-only). (2) owner: open the consolidated PR https://github.com/shershahh/EMS/compare/main...r0-consolidated-release (gh unavailable; no PR exists for these commits); decide PERF-R0-01 and CONF-IMPL-R0-02 (BLOCKERS); supply the idempotency response crypto `purpose` and §8.3 hashed-header list (or confirm they are S05 decisions); D-3 / OPEN-R0-03; D-4; OPEN-R0-02. Resume: `git checkout r0-consolidated-release && git pull --ff-only && pnpm install && pnpm test:unit && pnpm test:integration`.
(Superseded 2026-12-07 by CKPT-R0-S01-C4:) Next exact actions: (1) engineering, in order: S01-C4b ETag/If-Match/412/428 helper + catalog-driven TEST-023 harness (R0 has no IM route implemented yet, so TEST-023 is mechanism-verified now and completes as routes land — record it that way, never as a vacuous pass); S01-C4c idempotency interceptor (R0 LLD §8.3) against an `IdempotencyStore` port with an encryption port for `response_body_enc` — TEST-022 completes only when migration 0004 (S03, CONF-IMPL-R0-01) AND the ESDK KEK-A crypto (S05, gated by D-3/OPEN-R0-03 KMS) exist; S01-C4d RFC 9457 envelope fuzz TEST-024 over the current OpenAPI/routes. (2) owner: open the consolidated PR https://github.com/shershahh/EMS/compare/main...r0-consolidated-release (gh CLI unavailable); review PERF-R0-01 and CONF-IMPL-R0-02; D-3 / OPEN-R0-03 vendors; D-4 staging accounts before S02; OPEN-R0-02 IdP before S07. Resume command: `git checkout r0-consolidated-release && git pull --ff-only && pnpm install && pnpm test:integration`.
(Superseded 2026-12-07 by CKPT-R0-S01-C4a:) Next exact actions: (1) engineering: S01-C4 — idempotency interceptor built against a store port (TEST-022 completes when migration 0004 lands in S03, CONF-IMPL-R0-01; no contract change), ETag TEST-023, error-envelope fuzz TEST-024, rate limiter TEST-025; (2) owner: open the consolidated PR from https://github.com/shershahh/EMS/compare/main...r0-consolidated-release (gh CLI unavailable); review PERF-R0-01; D-3 / OPEN-R0-03 vendors to complete S00; D-4 staging accounts before S02; OPEN-R0-02 IdP before S07.
(Superseded 2026-12-07 by CKPT-R0-S01-C3:) Next exact actions: (1) engineering: S01-C3 (`packages/kernel`: UUIDv7, RFC 9457 Problem+JSON, TenantTx on Prisma 7 Mode A with 5 s abort + I/O guard, TenantTx metrics; TEST-068), then S01-C4 (idempotency interceptor TEST-022 — its table `app.idempotency_keys` is migration 0004/S03, see BLOCKERS conflict note —, ETag TEST-023, error-envelope fuzz TEST-024, rate limiter TEST-025); (2) owner: open the single consolidated PR from `r0-consolidated-release` (gh CLI unavailable in the engineering environment); D-3 / OPEN-R0-03 vendors to complete S00; D-4 staging accounts before S02; OPEN-R0-02 IdP before S07.
(Superseded 2026-12-06 by CKPT-R0-S01-C2:) Next exact actions: (1) owner merges the SYNC-04 PR, then the S01-C1 PR (stacked on it); (2) engineering: S01-C2 (0002 ref tables + seeds), S01-C3 (`packages/kernel`: UUIDv7, Problem+JSON, TenantTx on Prisma 7 Mode A, TEST-068), S01-C4 (idempotency / rate limit / ETag, TEST-022–025); (3) owner: D-3 / OPEN-R0-03 vendors to complete S00; D-4 staging accounts before S02; OPEN-R0-02 IdP before S07.
(Superseded 2026-12-06 by CKPT-R0-S01-C1:) Next exact actions: (1) owner merges the SYNC-04 PR (C8 closure + ADR-003 Mode A records); (2) engineering: S01 Kernel & roles (R0 LLD §17) on its own branch; (3) owner: D-3 / OPEN-R0-03 vendors (secret store, observability backend) to complete S00; D-4 staging accounts before S02; OPEN-R0-02 IdP before S07.
(Superseded 2026-12-06 by CKPT-R0-SYNC-04:) Next exact actions: (1) Architecture Owner reviews and merges the C10 PR (confirming the C10 objective) and selects the ADR-003 mode + approves the ADR-003 text update (`Docs/quality/ADR-003_SPIKE_EVIDENCE.md` §5–§6); (2) Product Owner: D-1 `budget_points` (C8 closure); (3) owner: D-3 / OPEN-R0-03 vendors (secret store, observability backend) — the remaining S00 completion items (secret-store wiring + TEST-060, backend exporter, base dashboards) need them. Vendor-independent S00 engineering is complete with C10. S00 completion GATED; S01 not authorized; R1 BLOCKED (BLK-R1-01).
(Superseded 2026-12-06 by CKPT-R0-S00-C10:) Architecture Owner selects the ADR-003 mode and approves the ADR-003 text update proposed in
`Docs/quality/ADR-003_SPIKE_EVIDENCE.md` §5–§6 (CKPT-R0-S00-C9; Mode A recommended) and reviews the C9 PR; Product Owner supplies
`budget_points` (plan item D-1) to close C8; C10 (runtime/observability bootstrap) per `Docs/execution/EXECUTION_PLAN.md` §6.
S00 completion GATED; S01 not authorized; R1 BLOCKED (BLK-R1-01).
(Superseded 2026-12-04 by CKPT-R0-S00-C9 — C9 spike executed:) Architecture Owner approves the C9 and C10 objectives proposed in `Docs/execution/EXECUTION_PLAN.md` §6 (S00 engineering waits on this); Product Owner supplies `budget_points` (plan item D-1) to close C8. Execution plan, owner-only items and calendar frame: `Docs/execution/EXECUTION_PLAN.md` (CKPT-R0-SYNC-03).
(Superseded 2026-12-04 by CKPT-R0-SYNC-03 — C8 PR merged as `a58befd`:) Architecture Owner reviews and merges the S00-C8 PR (both required checks); Product Owner supplies the R0 `budget_points` for
`tools/feature-matrix/capacity-budget.yml` (TEST-061 capacity criterion; C8 stays IN PROGRESS until it passes). C9 and C10 stay
UNDEFINED until the Architecture Owner approves them. S00 completion GATED; S01 not authorized.
(Superseded 2026-12-04 — C8 approved and implemented:) S00-C8 only on explicit approval, with its objective named by the Architecture Owner: no repository source maps C8..C10
(re-verified CKPT-R0-SYNC-02). C7 is closed: `Quality gates` and `Security gates` are both required on `main` (verified
2026-12-04T07:26Z). S00 completion stays GATED (remaining R0 LLD §17 work items, ADR-003 spike, OPEN-R0-03); S01 not authorized.
(Superseded 2026-12-04 — owner ruleset change verified:) Architecture Owner adds check `Security gates` (GitHub Actions) to ruleset `protect-main` (id 28665602) as a required status check,
keeping `Quality gates` and every other rule unchanged; then re-verify via the public rules API. This closes C7 (TEST-059 "as
required checks") and the R0 LLD §17 S00 criterion "CI gates required on `main`". Then S00-C8 only on explicit approval, with its
objective named by the Architecture Owner: no repository source maps C8..C10 (re-verified CKPT-R0-SYNC-02).
(Superseded 2026-12-04 by CKPT-R0-SYNC-02 — PR #4 merged:) Owner opens and merges the S00-C7 PR (`s00-c7-ci-security-gates` → `main`, required check `Quality gates`) and adds check
`Security gates` to ruleset `protect-main` (TEST-059 "as required checks"). Then S00-C8 on explicit approval, with its objective
named by the Architecture Owner (no repository source maps C8..C10).
(Superseded 2026-12-03 by CKPT-R0-S00-C7:) Owner reviews and merges the S00-C6 PR (`s00-c6-rls-tenanttx` → `main`, required check `Quality gates`). Then S00-C7 on explicit
approval. Then S00-C8 … S00-C10, S01 → S13, R0 release gate, R1 implementation.
(Superseded 2026-12-03 by CKPT-R0-S00-C6:) Owner reviews and merges the S00-C5 PR (`s00-c5-test-infrastructure` → `main`, required check `Quality gates`). Then S00-C6 on
explicit approval. Then S00-C7 … S00-C10, S01 → S13, R0 release gate, R1 implementation.
(Superseded 2026-12-03 by CKPT-R0-S00-C5:) S00-C5 — Vitest + Testcontainers Foundation, on explicit approval (Docker required).
(Superseded 2026-12-02 by the S00 resume instruction:) Architecture Owner instruction to resume R0 implementation at S00 Foundation (R0 LLD §17 row S00), then R0 S01 → S13 and the R0
release gate; only then R1 implementation (first slice re-evaluated at that point; by dependency it is SLC-R1-01).
Do not start S00 without that instruction (sequencing decision still stands). Do not start R2a design.
(Superseded:) Architecture Owner reviews and explicitly approves (or requests changes to) EMS_LLD_R1_v1.0.md, LLD-R1-ADR-001..005,
FC-R1-v1.0 and the CONFIG-HIERARCHY decision. Do not implement; do not start S00 without explicit instruction.
After approval: FC-R1-v1.0 -> FROZEN; then 'Proceed with R2a' (design) or an R0 S00 instruction, as the owner decides.
(Superseded:) Generate R1 LLD Part 3 — Sections 15–20 (testing/CI incl. TEST-001..080, ADR full text LLD-R1-ADR-001..005, conflicts/
open decisions/risks incl. RK-17, execution plan SLC-R1-01..15, principal architect review, cross-release compatibility,
FC-R1-v1.0 snapshot as FROZEN-PENDING-APPROVAL) — appending to Docs/master/EMS_LLD_R1_v1.0.md, without repeating Sections 1–14. Nothing in R1 is approved or frozen. Do not start S00.

LAST VERIFIED CHECKPOINT:
2026-12-02 / CKPT-R1-APPROVAL (R1 design approved/frozen; no R0 contract change). Previous: CKPT-R1-P4.
Design baseline checkpoint: CKPT-R0-REM-03 (2026-12-01) + R0 Architecture Owner approval event (2026-12-01).

CHECKPOINTS:
CKPT-PHASE0-01, CKPT-PHASE0-02, CKPT-PHASE0-03, CKPT-R0-P1, CKPT-R0-P2, CKPT-R0-P3, CKPT-R0-REM-01, CKPT-R0-REM-02, CKPT-R0-REM-03, CKPT-R0-SYNC-01, CKPT-R1-KO-01, CKPT-R1-KO-02, CKPT-R1-P1, CKPT-R1-P2, CKPT-R1-P3, CKPT-R1-P4, CKPT-R1-APPROVAL (historical); CKPT-R0-S00-C0, CKPT-R0-S00-C1, CKPT-R0-S00-C2, CKPT-R0-S00-C3, CKPT-R0-S00-C4, CKPT-R0-S00-C4-CLOSURE, CKPT-R0-S00-C4-FINAL-CLOSURE (C4 CLOSED), CKPT-R0-S00-C5 (CLOSED: merged, `main` CI green), CKPT-R0-S00-C6 (CLOSED: merged, `main` CI green), CKPT-R0-S00-C7 (current; implemented, PR pending merge)

FILES CREATED:
Docs/master/EMS_LLD_R0_v1.0.md
Docs/master/EMS_R1_Design_Kickoff.md (CKPT-R1-KO-01; pre-LLD analysis, not an LLD)
Docs/master/EMS_R1_Design_Kickoff_Turn2.md (CKPT-R1-KO-02; pre-LLD analysis, not an LLD)
Docs/master/EMS_LLD_R1_v1.0.md (CKPT-R1-APPROVAL; Sections 1–20 incl. R1-P3-PATCH-01..04; APPROVED / FROZEN 2026-12-02)
(Phase 0 files unchanged in location: architecture/, execution/, contracts/, decisions/, traceability/,
 quality/ incl. quality/EMS_Phase0_Readiness_Audit.md, master/EMS_LLD_Master_Index.md)

FILES MODIFIED (R0 generation and remediations CKPT-R0-REM-01..03):
architecture/CURRENT_STATE.md, execution/progress.md, execution/NEXT_ACTIONS.md, execution/BLOCKERS.md,
contracts/FROZEN_CONTRACTS.md, contracts/DB_CONTRACTS.md, contracts/API_CONTRACTS.md, contracts/EVENT_CONTRACTS.md,
decisions/ADR-INDEX.md, traceability/TRACEABILITY_MATRIX.md, master/EMS_LLD_Master_Index.md, quality/ARCHITECTURE_AUDIT.md.
quality/ERRATA.md (ERRATA-R0-03, ERRATA-R0-04 and follow-ups). Blueprint and master prompt untouched.
CKPT-R0-SYNC-01 (2026-12-02) also touched architecture/ARCHITECTURE.md (status lines only).

LATEST FROZEN CONTRACT VERSION:
FC-R0-v1.0 — FROZEN (approved 2026-12-01). Changes only via ADR + compatibility analysis + new snapshot.
FC-R1-v1.0 — FROZEN (2026-12-02, Architecture Owner approval; R1 LLD §20). Provisional portions: OPEN-R1-07 (BILLABLE-1 exit clause),
OPEN-R1-08 (competitor import templates), OPEN-R1-02 (entitlement codes), OPEN-R1-04 (GST values/rounding rule), OPEN-R0-06 (retention values).
Not frozen: IdP vendor adapter (OPEN-R0-02), ADR-003 mode selection (spike), SCIM paging exception CONF-R0-20 (PROVISIONAL).
Configuration hierarchy (R0 §6.6): APPROVED 2026-12-02.

LATEST ADR:
LLD-R0-ADR-010 (ADR-001..010 APPROVED 2026-12-01; ADR-003 mode selection pending spike; ADR-009 vendor OPEN-R0-02)
LLD-R1-ADR-001..005 — APPROVED 2026-12-02 (ADR-004 implementation-gated by the AD-01 spike before SLC-R1-07); allocated at CKPT-R1-P1 (001 billing control plane = AD-03; 002 ticket engine =
AD-05; 003 outbound webhooks = AD-06; 004 PostGIS `ext` = AD-01; 005 ledger/punch partitioning = AD-02). AD-04 is an LLD-decision.

OPEN DECISIONS:
OPEN-R0-01, OPEN-R0-02 (vendor only), OPEN-R0-03, OPEN-R0-06, OPEN-R0-07,
OPEN-R1-01 … OPEN-R1-08 (07, 08 slice-gated), OPEN-R2a-01, OPEN-R2a-02

CLOSED DECISIONS:
OPEN-R0-04 (KMS CMK architecture), OPEN-R0-05 (owners named; residuals moved to OPEN-R0-07, OPEN-R2a-02),
CONFIG-HIERARCHY (R0 §6.6 approved as written, 2026-12-02)

ACTIVE CONFLICTS:
CONF-R0-20 (PROVISIONAL — Architecture Owner decision before S07). Configuration hierarchy: APPROVED 2026-12-02 (S06 no longer gated by it).

CONFLICTS (full register):
CONF-R0-01 … CONF-R0-18, CONF-R1-01, CONF-R1-02, CONF-R5-01 — RESOLVED/ACCEPTED (register below).
CONF-R0-19 (KMS keys: no root key, independent KEK-A/KEK-B, multi-Region replicas) and CONF-R0-20 (SCIM RFC 7644
paging as protocol-boundary exception) — corrected by ERRATA-R0-03/04 (CKPT-R0-REM-01), gate-reviewed at CKPT-R0-REM-02;
CONF-R0-19 APPROVED via LLD-R0-ADR-010 (2026-12-01); CONF-R0-20 PROVISIONAL (not included in the R0 approval).

ACTIVE BLOCKERS:
none Tier-1 (design). Implementation gate: BLK-R1-01 (R1 implementation blocked until the R0 release gate; no R0 code exists).

TRACEABILITY STATUS:
221/221 feature-level REQ IDs. R0: 14/14 features design-traced (TRC-R0-001..048, REQ-R0-015..062, 73 test IDs),
status IN_PROGRESS (designed, not implemented). R1–R5: PLANNED.

IMPLEMENTATION READINESS:
R0: READY (technical) — S00 START READINESS = READY; S00 IMPLEMENTATION STATUS = INTENTIONALLY PAUSED/DEFERRED FOR
R1 LLD DESIGN (Architecture Owner sequencing decision 2026-12-02). First slice S00 Foundation (R0 LLD §17). S00 completion: GATED by OPEN-R0-03
(secret store + observability backend vendors: secret-store wiring, TEST-060 drill, base dashboards) and the ADR-003
spike result (an S00 work item). Detail: NEXT_ACTIONS.md "S00 gate semantics". R1: DESIGN APPROVED / FROZEN; IMPLEMENTATION BLOCKED (BLK-R1-01) — R1-FIRST-IMPLEMENTATION-SLICE = NONE.
Repository evidence (2026-12-02): only Docs/ exists; no monorepo, no migrations, no DB, no infra, no tests, no git repository.
Repository evidence (2026-12-02, CKPT-R0-S00-C1): git repository initialised (branch `main`, no commit); pnpm 12.25.1 workspace + Turborepo
2.11.13; shells `apps/web` (React 19 + Vite 8 + TS 5), `packages/contracts`, `packages/db` (empty, SQL-first placeholder). Typecheck and
build pass. Still absent: lint, CI, tests, DB/migrations, infra, telemetry. Node baseline: 26 (Active LTS).
Repository evidence (2026-12-02, CKPT-R0-S00-C2): library packages compile NodeNext and export a `default` condition (consumable by Node
CJS `require` and ESM `import`); web stays Bundler; no ambient types; still 0 commits.
Repository evidence (2026-12-02, CKPT-R0-S00-C3): `pnpm lint` (ESLint 10, typescript-eslint, react-hooks; package boundaries
enforced by `no-restricted-imports`, proven by a reverted negative test) and `pnpm format` / `format:check` (Prettier; `Docs/` excluded)
are green. Still absent: CI, tests, DB/migrations, infra, telemetry. 0 commits.
Repository evidence (2026-12-03, CKPT-R0-S00-C4): GitHub Actions workflow `.github/workflows/ci.yml` (PR + push to `main`, read-only,
SHA-pinned actions, Node from `.nvmrc`, pnpm from `packageManager`, frozen install → lint → format:check → typecheck → build). Verified
locally only: no git remote and 0 commits, so CI has never run on GitHub. Still absent: tests, DB/migrations, infra, telemetry.
Repository evidence (2026-12-03, CKPT-R0-S00-C4-CLOSURE): origin https://github.com/shershahh/EMS.git (public, default `main`);
initial commit `bea3bd7` pushed; GitHub Actions run 47125210175 SUCCESS, check-run `Quality gates`. `main` NOT yet protected
(required check pending an owner admin action). `Docs/` stored byte-for-byte (`.gitattributes` `Docs/** -text`).
Repository evidence (2026-12-03, CKPT-R0-S00-C4-FINAL-CLOSURE): ruleset `protect-main` (id 28665602, active, default branch) requires
`Quality gates` (GitHub Actions, integration 15368) and blocks force-push and deletion. C4 CLOSED. Docker not installed (C5 prerequisite).
Repository evidence (2026-12-03, CKPT-R0-S00-C5): Docker Desktop 29.10.1 (Engine linux/x86_64, Compose v5.8.1) verified. `@ems/db`
gains the test foundation: Vitest 5.1.2 (projects `unit` = `test/**/*.test.ts`, `integration` = `test/**/*.int.test.ts`),
Testcontainers 12.2.2 PostgreSQL `postgres:16.16-alpine` (random host port, module readiness = `pg_isready` health check + port),
`pg` 8.23.1 for the connectivity check only. Root `test` / `test:unit` / `test:integration` via Turbo; CI `Quality gates` runs unit
and integration tests after build on the runner's own Docker (no service containers). Still absent: schema, migrations, Prisma, RLS,
TenantTx, Redis/PgBouncer/MinIO/ClamAV/KMS containers, infra, telemetry.
Repository evidence (2026-12-03, CKPT-R0-S00-C6): test-only, under `packages/db/test` (nothing in `src`, no migration, no new dependency,
CI workflow unchanged — its existing unit/integration steps collect the new files). Fixture applied to the throwaway container copies
the frozen R0 LLD §6.2.1 contract: roles `migrator` (owner) and `app_rw` (NOSUPERUSER NOBYPASSRLS, random per-run password), schema
`app`, `app.current_tenant()`, ENABLE + FORCE RLS, `tenant_isolation` template policy, PK `(tenant_id, id)` and a composite FK, on
test-only tables `app.c6_probe` / `app.c6_probe_child`. Harness `withTenantContext` (`pg`) binds `set_config('app.current_tenant', $1,
true)` after UUID validation; it mirrors, and is not, the S01 Prisma `tenantTx`. 22 integration tests (contract shape; A/B read,
mutation, insert and FK isolation; fail-closed unset/''/invalid context; owner bound by FORCE; context cleanup on commit, rollback and
DB error on a reused backend; 60 interleaved A/B transactions on a 3-connection pool) + 7 unit tests. 7 deliberate breaks each turned
the suite red and were restored byte-exactly. Still absent: production schema/migrations, Prisma, production TenantTx, PgBouncer.
Repository evidence (2026-12-03, CKPT-R0-S00-C7): `.github/workflows/ci.yml` gains job `Security gates` (parallel to `Quality gates`):
CI policy test (TEST-059, `tools/ci-policy`, `node:test`, no dependency), gitleaks v8.30.1 (full history), Semgrep 1.187.0 (packs
javascript, typescript, nodejs, github-actions; ERROR fails), `pnpm audit --audit-level high`, Trivy 0.76.2 `fs` vulnerability SCA
and `config` container/IaC scan (HIGH/CRITICAL fail). Images pinned by digest; no new npm dependency; lockfile unchanged.
`.gitleaksignore` holds 2 exact fingerprints (example Idempotency-Key ULIDs in the frozen R0/R1 LLDs); `.semgrepignore` keeps test
code in SAST scope. Known limits: no deployable image exists yet, so container scanning covers configuration only; Semgrep
community packs did not flag a plain-TypeScript exec/eval sample (taint rules need framework sources).
Repository evidence (2026-12-04, CKPT-R0-SYNC-02): PR #4 merged 2026-12-03T17:34:26Z as `a713e51` (parents `3ffb668`, `3bd7ec9`; tree
identical to `3bd7ec9`). PR run 47162813450 and `main` push run 47163943854: check-runs `Quality gates` and `Security gates` both
SUCCESS. Ruleset `protect-main` (id 28665602, active, `~DEFAULT_BRANCH`, last updated 2026-12-03T14:39:19Z): non_fast_forward,
deletion, required_status_checks = [`Quality gates` (integration 15368)] only — `Security gates` NOT required. C7 known limits now
tracked as SECF-R0-01 and SECF-R0-02 (`Docs/quality/ARCHITECTURE_AUDIT.md`); SECF-R0-02 re-scanned: `postgres:16.16-alpine`
(digest `sha256:f2f98726…afb6d`, latest PG16 Alpine tag) has 40 fixable HIGH/CRITICAL findings (39 HIGH, 1 CRITICAL), test-only.
Update (2026-12-04T07:26Z, CKPT-R0-SYNC-02): after the Architecture Owner changed the ruleset, `protect-main` re-read via the public
API: active, `~DEFAULT_BRANCH`, updated 2026-12-04T07:23:18.743Z; rules non_fast_forward, deletion, required_status_checks =
[`Quality gates`, `Security gates`] (integration 15368, strict false). `GET /repos/shershahh/EMS/rules/branches/main` returns the
same three rules. C7 enforcement VERIFIED.

LAST SESSION SUMMARY:
R0 LLD generated (Sections 1–20): 65 DB catalog entries (64 logical tables, 157 physical DDL objects), 69 APIs,
22 events, 25 jobs, 15 threats, 73 tests, 10 ADRs (PROPOSED at generation; APPROVED 2026-12-01), CONF-R0-19/20, P3-PATCH-01/02, snapshot FC-R0-v1.0.
Remediations: REM-01 (KMS semantics, SCIM RFC 7644 paging, DB count, config PROVISIONAL; ERRATA-R0-03/04),
REM-02 (multi-Region destruction flow, ADR-010, audit ledger), REM-03 (KMS deletion phases, MRK = selected
implementation not Blueprint mandate, state refresh). Then: Architecture Owner approved R0 (2026-12-01); FC-R0-v1.0 FROZEN; CONF-R0-20 and configuration hierarchy stay PROVISIONAL.
2026-12-02 (CKPT-R0-SYNC-01): memory layer validated against the R0 LLD; stale pre-approval wording reconciled in
ARCHITECTURE.md, ADR-INDEX.md, ERRATA.md, EVENT_CONTRACTS.md, FROZEN_CONTRACTS.md, BLOCKERS.md, progress.md,
TRACEABILITY_MATRIX.md and this file. No design, contract, decision or ID change; no code exists in the workspace yet.
2026-12-02 (CKPT-R1-KO-01): Architecture Owner decided R1 LLD design before R0 S00 implementation (sequencing only).
R1 kickoff Turn 1: R1 scope 51/51 features verified against Blueprint §8.3 p38 and §14 pp52-58 (word coordinates; all
P1; dependencies match TRACEABILITY_MATRIX); R0→R1 dependency map and frozen-contract impact recorded in
Docs/master/EMS_R1_Design_Kickoff.md. No frozen contract changed; no confirmed frozen-contract conflict; no new stable IDs.

2026-12-02 (CKPT-R1-KO-02): kickoff Turn 2 complete — 10 new R1 modules, candidate tables, W-1 resolved to candidate
AD-01 (PostGIS in dedicated `ext` schema, no search_path change), 6 ADR candidates (AD-01..06), new OPEN-R1-04..06,
16 risks (RK-01..16, working IDs), slices SLC-R1-01..15, freeze plan for FC-R1-v1.0. Turn 1 scope error corrected
(GSP e-invoice/credit notes = BL-05, TDS receivable = BL-06, R2a; Stripe = BL-10, R3). R1 NOT approved, NOT frozen.

2026-12-02 (pre-generation gate, PASS): SLC-R1-08 dependency on SLC-R1-05 added; AD-04 → LLD-decision; AD-06 narrowed;
Prisma/PostGIS assumption recorded. Then "Proceed with R1".
2026-12-02 (CKPT-R1-P1): R1 LLD Part 1 written (Sections 1–7). New: OPEN-R1-07 (billable treatment of exited employees
when the tenant has no payroll), OPEN-R1-08 (competitor import formats for the R1 exit criterion); btree_gin added to the
`ext` schema with PostGIS (ADR-004) so GIN indexes lead with tenant_id; module count corrected to 11. No R0 change.

2026-12-02 (CKPT-R1-P2): R1 LLD Part 2 written (Sections 8–14). Additive items recorded in its checkpoint: upload purpose
`leave.attachment`, `StorageFacade.storeGenerated`, kernel `EgressClient`, config `core_hr.directory.show_work_email`,
template `inbox.daily_digest`. No new R0 scope/role/queue/actor/capability. No R0 change.

2026-12-02 (CKPT-R1-P3): R1 LLD Part 3 written (Sections 15–20). Review found 1 HIGH design defect (leave approval
graphs under one workflow definition) fixed in-document by R1-P3-PATCH-01; PATCH-02/03 MEDIUM. R1 LLD COMPLETE, DRAFT.

2026-12-02 (CKPT-R1-P4): final approval-readiness check found 1 HIGH (R1-F-16, R0 storage lifecycle bypass) → fixed by
R1-P3-PATCH-04 with consistency cleanup and registry parity. No LLD correction outstanding; R1 ready for human approval.

2026-12-02 (CKPT-R1-APPROVAL): Architecture Owner approved R1 (LLD, ADR-001..005, FC-R1-v1.0) and CONFIG-HIERARCHY. Readiness check:
R1 IMPLEMENTATION = BLOCKED (BLK-R1-01): the repository contains only Docs/ — no code, migrations, database, infrastructure or tests exist and the folder is not a git repository. Every R1 slice needs R0 code/DB/runtime/test foundations, and the approved R1 LLD §17 global entry gate requires the R0 release gate (S00–S13). Prerequisite: complete R0 implementation S00 → S13, starting with S00 Foundation (currently paused by the 2026-12-02 sequencing decision; resumes only on Architecture Owner instruction).

RESUME INSTRUCTION (supersedes the branches below while the sequencing decision stands):
0. Run the Session Start protocol (step 1 below). Then read Docs/master/EMS_LLD_R1_v1.0.md §1, §16–§20 and the
   CKPT-R1-P3 block + Session Handoff Manifest at its end (plus the two kickoff files for background). Do not start S00.
   R1 is APPROVED / FROZEN. Never regenerate R0 or R1 sections; changes go through ERRATA-R1/ERRATA-R0 + ADR + new snapshot.
   Next executable work is R0 S00 — only on Architecture Owner instruction. R1 implementation waits for the R0 release gate (BLK-R1-01). Allocate from the "Next free" column below; IDs already allocated in Part 1 are used, not re-allocated.

RESUME INSTRUCTION (R0 baseline, kept for reference):
1. Run the Session Start protocol (prompt §10): read this file, progress.md, FROZEN_CONTRACTS.md, ADR-INDEX.md,
   TRACEABILITY_MATRIX.md, ERRATA.md, EMS_LLD_Master_Index.md and Docs/master/EMS_LLD_R0_v1.0.md
   (Sections 2.4, 16, 17, 19, 20 at minimum).
2. R0 is APPROVED and FROZEN. Do nothing new until the user gives one of the two commands below.
   Branch A — user instructs R0 implementation: start slice S00 Foundation (R0 LLD §17 row S00): monorepo, CI gates,
   lint rules, OTel bootstrap + collector, ADR-003 PgBouncer/Prisma spike; tests TEST-055, 057, 059, 061. Do not
   redesign frozen tables/APIs/events. Vendor-dependent S00 items wait for OPEN-R0-03.
   Branch B — user types exactly "Proceed with R1": do step 3.
3. (Branch B only) re-read Blueprint §2.4-2.5, §4, §6.1-6.7, §8.3 (R1 row), §8.5, §11, §12.2, §14 (R1 rows) and generate
   Docs/master/EMS_LLD_R1_v1.0.md Sections 1–20 for the 51 R1 features, consuming FC-R0-v1.0 without changing it
   (any change needs ADR + compatibility analysis + new snapshot).
   Start ID allocation at REQ-R1-052, LLD-R1-*-001, CONF-R1-03, OPEN-R1-07 (04..06 allocated at CKPT-R1-KO-02), ERRATA-R1-01, BLK-R1-01 (ERRATA-R0 next free: 05).
4. Do not regenerate Phase 0 or R0. Do not modify the Blueprint.
```

## Governance (OPEN-R0-05 closed 2026-12-01)

Roles come from Blueprint §10.1 p43 (Compliance Owner, Payroll SME Reviewer, Engineering Owner), §11.11 p47 (architecture owner approves ADRs), §12.4 p49 (product owner) and §2.1 p20 (Super-Admin two-person approval). Primary governance authority: **Abhishek Sharma**.

| Role | Blueprint ref | Owner | Status |
|---|---|---|---|
| Architecture Owner | §1 p14, §11.11 p47 | Abhishek Sharma | CLOSED |
| Product Owner | §12.4 p49 | Abhishek Sharma | CLOSED |
| Engineering Owner | §10.1 p43 | Abhishek Sharma | CLOSED |
| Compliance Owner | §8.6 p39 ("assigned from R0"), §10.1 p43 | Interim owner: Abhishek Sharma; permanent/specialist owner: OPEN-DECISION (OPEN-R2a-02) | INTERIM — OPEN |
| Payroll SME Reviewer | §10.1 p43 | Interim owner: Abhishek Sharma; permanent/specialist owner: OPEN-DECISION (OPEN-R2a-02) | INTERIM — OPEN |
| Super-Admin #1 | §2.1 p20 | Abhishek Sharma | CLOSED |
| Super-Admin #2 | §2.1 p20 | OPEN-DECISION (OPEN-R0-07) — must be a distinct human | OPEN |
| Tenant Payroll Owner | §10.1 p43, §7.10 p36 | Tenant-side role, named per tenant; not a platform owner | N/A |

Governance constraints [DERIVED]:
- [BP] §10.1 p43 assigns the Payroll SME Reviewer the "Independent second review of every rule-set change" and the Compliance Owner "Owns rule-set content … and certification sign-off" (row mapping verified from PDF word coordinates, 2026-12-01; plain-text extraction shifts the rows). [BP] §10.2 p43 step 3: "two people approve (author and reviewer must differ)". One person holding both the Compliance Owner and Payroll SME roles cannot satisfy that. Acceptable now because no statutory rule-set change happens before R2a; two distinct humans are required before the first rule-set moves DRAFT → REVIEWED (OPEN-R2a-02).
- Two-person Super-Admin approvals (§2.1 SECURITY_LOCK, §3.4.7 storage-migration completion, §4.6 grace extensions) cannot be exercised in production until Super-Admin #2 is named (OPEN-R0-07). The R0 design still builds the two-person flow.
- §12.4 priority changes need product owner *and* architecture owner approval; both are currently the same person, so the approval collapses to one signature. Recorded as a governance risk, not a blocker.
- AI/Claude agents are **execution actors only**: they prepare artifacts, proposals, tests, ADR drafts, migrations and analysis. They hold no governance, approval, compliance, legal, product-owner or Super-Admin authority, and are never nominated as Super-Admin #2.

## Decision register (Phase 0 closure, 2026-12-01)

Status values: `CLOSED` (decided per user instruction), `ACCEPTED` (Phase 0 temporary resolution carried forward), `OPEN`.

| ID | Final disposition | Tag | Status | ADR |
|---|---|---|---|---|
| CONF-R0-01 | Tenant GUC is `app.current_tenant`, read as `NULLIF(current_setting('app.current_tenant', true), '')::uuid`; never `app.tenant_id` | [BP] §1.1 p15 | CLOSED | No |
| CONF-R0-02 | Money is `NUMERIC(15,4)` line / `NUMERIC(20,4)` aggregate in PostgreSQL, `decimal.js` in the application, `MoneyString` across APIs/contracts; no bigint minor units | [BP] §1.3 p16 | CLOSED | No |
| CONF-R0-03 | Composite indexes on tenant tables lead with `tenant_id` by default; a justified exception carries a written query-pattern rationale and an ADR approved by the architecture owner where performance-sensitive | [BP-CONSTRAINT] §1.1 p15 + [LLD-DECISION] exception path | CLOSED | Per exception only |
| CONF-R0-04 | Tenant-plane tables: mandatory ENABLE+FORCE RLS + TenantTx. `control` schema: explicit, narrow allowlist, no `app_rw` grants, read via `platform_ro` / control-plane role only. No `BYPASSRLS` anywhere | [DERIVED] §1.1 p14-15, Gate 1 p50 | CLOSED | Yes |
| CONF-R0-05 | TenantTx ≤ 5 s is the invariant; no 60 s TenantTx profile. Payroll calculation runs outside any DB transaction; only short read/persist/state-transition TenantTx; no network calls inside a transaction. Supersedes the Phase 0 temporary decision (ERRATA-R0-01) | [BP] §1.1 p15 "MUST NOT … 5 seconds"; [CONFLICT] with §1.1 p15 60 s statement_timeout sentence, resolved by the MUST | CLOSED | Yes |
| CONF-R0-06 | Outbox relay: short claim/lease TenantTx → commit → publish → separate short ack TenantTx → idempotent retry; per-aggregate ordering preserved; never publish while a transaction is open; no `BYPASSRLS`. Refines the Phase 0 decision (ERRATA-R0-02) | [DERIVED] §1.2 p15 + [LLD-DECISION] | CLOSED | Yes |
| CONF-R0-07 | SCIM, signed one-tap deep links, API keys, biometric device credentials: verified credential → `tenant_id` through a control-plane mapping; fail closed on miss; never inferred | [DERIVED] §1.1 p14 | CLOSED | Yes |
| CONF-R0-08 | R0 ships the S3-compatible ap-south-1 adapter with Object Lock/WORM behind `IStorageProvider` and one single-provider `tenant_storage_configs` row per tenant; multi-provider routing and `TenantStorageMigrationJob` stay R2b | [DERIVED] §1.4 p16, §3.4 p24-26 | CLOSED | Yes |
| CONF-R0-09 | Class C encrypted under a platform-owned KMS key; no per-tenant Class C hierarchy invented | [LLD-DECISION] (§1.9 defines only Class A/B KEKs) | CLOSED | No (record in R0 security section) |
| CONF-R0-10 | R0 proves kill switch on HTTP, worker, webhook + synthetic probe; PWA path re-verified at R1 exit, bot path at R5 exit | [LLD-DECISION — TEMPORARY] | ACCEPTED | No |
| CONF-R0-11 | Cloudflare R2 written as `CF-R2` in all LLDs | [LLD-DECISION] | ACCEPTED | No |
| CONF-R0-12 | Audit chain stores `before_hash`/`after_hash`, not payloads; value history lives in the owning module under its own class | [BP] §1.4 p16 | ACCEPTED | No |
| CONF-R0-13 | Table-by-table: partition key inside the uniqueness key, or a non-partitioned dedupe/registry table written in the same transaction; no blanket rule; schemas designed only with their table | [LLD-DECISION — TEMPORARY] | ACCEPTED | Yes, per table family at its release |
| CONF-R0-14 | Spike in R0 against the pinned Prisma + PgBouncer versions; choose one documented prepared-statement/pooling mode; migrations use a direct (non-pooled) connection | [LLD-DECISION — TEMPORARY] | ACCEPTED | Yes (records spike result) — spike executed 2026-12-04 (CKPT-R0-S00-C9); Mode A SELECTED by the Architecture Owner 2026-12-06 (ERRATA-R0-05; frozen config `infra/pgbouncer/pgbouncer.ini`); evidence `Docs/quality/ADR-003_SPIKE_EVIDENCE.md` |
| CONF-R0-15 | Deploy freeze = union of the default 25th–3rd window and every active tenant's cut-off window; approved hotfix path | [LLD-DECISION — TEMPORARY] | ACCEPTED | No |
| CONF-R0-16 | PA-23 treated as a dependency of every feature storing Class A/B data | [DERIVED] | ACCEPTED | No |
| CONF-R0-17 | Add PAST_DUE/RESTRICTED → ACTIVE (§4.6); SECURITY_LOCK exit = two-person Super-Admin approval to prior state; unlisted states deny every capability | [DERIVED] + [LLD-DECISION — TEMPORARY] | ACCEPTED | No |
| CONF-R0-18 | `IMalwareScanner` port, ClamAV in `doc-worker`; a managed scanner can replace it | [LLD-DECISION] | ACCEPTED | No |
| CONF-R1-01 | R1 free-tier directory = HR-01 + HR-18 read views; HR-21 stays R2a | [DERIVED] | ACCEPTED | No |
| CONF-R1-02 | No Cmd+K palette in R1; PA-27 stays R2a (matrix wins) | [BP] §8.1 | ACCEPTED | No |
| CONF-R5-01 | AI-01 is an AI feature, not a data source; no §12.2 rule 8 violation | [LLD-DECISION] | ACCEPTED | No |
| CONF-R0-19 | (R0 LLD §5.4.9.1, §16.2; ERRATA-R0-03) No Tenant Root CMK key: KEK-A/KEK-B are independent per-tenant AWS KMS keys (alias/policy are not keys); multi-Region replicas in ap-south-2 | [CONFLICT] §1.9 vs §2.6 → [LLD-DECISION] | APPROVED via LLD-R0-ADR-010 (2026-12-01) | LLD-R0-ADR-010 |
| CONF-R0-20 | (R0 LLD §5.4.2, §7, §16.2; ERRATA-R0-04) `/scim/v2/*` uses RFC 7644 `startIndex`/`count` paging; generic EMS APIs keep cursor pagination | [CONFLICT] §11.1 vs §5.1/RFC 7644 → [LLD-DECISION — PROVISIONAL] | PROVISIONAL — technically resolved; not included in the R0 approval | No |
| OPEN-R0-04 | CLOSED — Blueprint per-tenant AWS KMS CMK retained for Class A/B; R0 tracks key count, quota, usage and cost telemetry; any change needs an ADR plus business decision | [BP] §1.9 p18-19, A2.5 | CLOSED | No (Blueprint rule, no deviation) |
| OPEN-R0-05 | CLOSED — owners named above; residuals split to OPEN-R0-07 (Super-Admin #2) and OPEN-R2a-02 (specialist Compliance Owner / Payroll SME). Successor IDs, not duplicates: OPEN-R0-05 is closed and no other open ID covers either item | — | CLOSED | No |

## Open decisions

| ID | Decision | Nature | Architectural position | Owner | Needed by |
|---|---|---|---|---|---|
| OPEN-R0-01 | RPO/RTO targets | Business decision pending | Blueprint §11.3 p45-46 targets are *proposals*: payroll/ledger 5 min / 1 h; general 15 min / 4 h; control plane 5 min / 1 h; Class B "near zero" / 4 h (qualitative, no number invented); Class A + public 24 h / 8 h; reporting replica 1 h / 24 h. Approval status: PROPOSED. Validation [BP] §11.3 p46: "restore from backup quarterly, regional failover twice a year, each with a written post-mortem" (a drill rule; the "proposals" sentence covers the targets) | Abhishek Sharma (business owner) | Before R0 exit |
| OPEN-R0-02 | IdP vendor | Vendor selection pending | Architecturally decided: managed IdP behind EMS `IdentityProviderPort`; domain model never coupled to a vendor | Abhishek Sharma (architecture + product) | Before slice S07 (IdP vendor adapter; excluded from FC-R0-v1.0) |
| OPEN-R0-03 | Email/push, observability backend, secret store, GSP, e-sign vendors | Vendor selection pending | Ports defined in LLD; India-region-capable vendors; chosen when each adapter is built | Abhishek Sharma + security | Before each adapter |
| OPEN-R0-06 | Retention seed values (Class A/B/C, audit chain 8 years) | Legal/compliance decision pending | Stored as configuration; never asserted as legal conclusions | Counsel + Compliance Owner | Before first live tenant / R1 free-tier launch |
| OPEN-R0-07 | Super-Admin #2 (distinct human) | Governance decision pending | Two-person flows built in R0; not usable in production until named | Abhishek Sharma | Before production two-person approvals / R0 exit evidence |
| OPEN-R1-01 | Plan catalogue, prices, payroll minimum, trial length, free/paid boundary | Business decision pending | Plan data is configuration | Product Owner | Before R1 billing contract freeze |
| OPEN-R1-02 | Entitlement codes for R1 features absent from §2.4 | Business decision pending | Default map to `CORE_HR` unless sold separately | Product Owner | Before R1 Section 13 |
| OPEN-R1-03 | Counsel-approved STANDARD residency DPA | Legal decision pending | — | Counsel | Before first tenant document upload |
| OPEN-R1-04 | GST invoicing reference data: GST rate(s), SAC code per plan, platform billing entity/GSTIN/state | Tax/business decision pending | Configuration rows; engineering ships no values [BP] §4.7 | Business owner + tax advisor/counsel | Before first paid invoice (R1 exit) |
| OPEN-R1-05 | Legal-entity verification source for PA-17 (PAN/GSTIN check, domain proof) | Vendor/process selection pending | `EntityVerificationPort` candidate; manual Super-Admin review until chosen; no vendor assumed | Abhishek Sharma | Before free-tier self-signup launch |
| OPEN-R1-06 | R1 load profile and capacity budget | Product/QA input pending | [BP] §12.2 rule 7; inbox 300 ms load test volumes | Product Owner + QA | R1 LLD §14/§15 load-test design; R1 exit |
| OPEN-R1-07 | Billable treatment of exited employees for tenants without payroll ([BP] §4.2 ties billability to the last month's payroll being SETTLED; R1 has no payroll) | Business decision pending | `BillableExitPort`; R1 interim `[LLD-DECISION — TEMPORARY]`: billable through the end of the exit month | Product Owner | Before the first paid invoice (R1 exit) |
| OPEN-R1-08 | Which competitor export formats the R1 import toolkit supports (R1 exit criterion "migrates employees and balances from a competitor export") | Product decision pending | `ref.import_templates` rows; EMS-native template ships regardless | Product Owner | Before SLC-R1-14 exit |
| OPEN-R2a-01 | Statutory seed values, pilot tenant agreements | Legal/compliance + business decision pending | Statutory values are data reviewed by the Compliance Owner; never invented | Compliance Owner + business owner | End of R1 |
| OPEN-R2a-02 | Permanent/specialist Compliance Owner and Payroll SME Reviewer, two distinct humans | Governance/compliance decision pending | Interim: Abhishek Sharma | Abhishek Sharma | Before the first statutory rule-set review (R2a) |

## Stable-ID registry

| Family | Allocated | Next free | Reserved |
|---|---|---|---|
| REQ-R0 | 001–062 | 063 | — |
| REQ-R1 | 001–118 | 119 | — |
| REQ-R2a | 001–038 | 039 | — |
| REQ-R2b | 001–030 | 031 | — |
| REQ-R3 | 001–033 | 034 | — |
| REQ-R4 | 001–041 | 042 | — |
| REQ-R5 | 001–014 | 015 | — |
| TRC-R0 (traceability records, new family) | 001–048 | 049 | — |
| CONF-R0 | 01–20 | 21 | — |
| CONF-R1 | 01–02 | 03 | — |
| CONF-R5 | 01 | 02 | — |
| OPEN-R0 | 01–07 | 08 | — |
| OPEN-R1 | 01–08 | 09 | — |
| SLC-R1 (R1 implementation slices, new family) | 01–15 | 16 | — |
| OPEN-R2a | 01–02 | 03 | — |
| ERRATA-R0 | 01–04 | 05 | — |
| SECF-R0 (implementation security findings, tracked non-blocking; new family at CKPT-R0-SYNC-02, ledger in `ARCHITECTURE_AUDIT.md`) | 01–02 | 03 | — |
| LLD-R0-DOM | 001–014 | 015 | — |
| LLD-R0-DB | 000–064 | 065 | — |
| LLD-R0-API | 001–069 | 070 | — |
| LLD-R0-EVT | 001–022 | 023 | — |
| LLD-R0-JOB | 001–025 | 026 | — |
| LLD-R0-SEC | 001–015 | 016 | — |
| LLD-R0-ADR | 001–010 | 011 | — |
| LLD-R0-TEST | 001–073 | 074 | — |
| P3-PATCH (R0 in-document patches) | 01–02 | 03 | — |
| TRC-R1 | 001–051 | 052 | — |
| LLD-R1-DOM | 001–011 | 012 | — |
| LLD-R1-DB | 000–082 | 083 | — |
| LLD-R1-API | 001–102 | 103 | — |
| LLD-R1-EVT | 001–033 (specified in §9.1) | 034 | — |
| LLD-R1-JOB | 001–029 (specified in §9.2) | 030 | — |
| LLD-R1-TEST | 001–082 (specified in §15.1) | 083 | — |
| LLD-R1-ADR | 001–005 (APPROVED 2026-12-02; ADR-004 spike-gated) | 006 | — |
| LLD-R1-SEC | 001–019 (§13.3) | 020 | — |
| RB-R1 (runbooks) | 01–05 (§14.4) | 06 | — |
| RK-R1 | RK-01..20 (§16.4) | RK-21 | — |
| R1-P3-PATCH (R1 in-document patches) | 01–04 (§18.2) | 05 | — |
| CONF-R1 / ERRATA-R1 | none new | CONF-R1-03 / ERRATA-R1-01 | — |
| BLK-R1 | 01 (R1 implementation gate) | 02 | — |
| Checkpoints | CKPT-PHASE0-01..03, CKPT-R0-P1..P3, CKPT-R0-REM-01..03, CKPT-R0-SYNC-01, CKPT-R1-KO-01..02, CKPT-R1-P1..P4, CKPT-R1-APPROVAL | S00 is checkpointed as CKPT-R0-S00-C0..C10 (C0–C10 used, C8 CLOSURE IMPLEMENTED / PR pending, C9 MERGED + ADR-003 Mode A SELECTED 2026-12-06, C10 MERGED); CKPT-R0-SYNC-04 used 2026-12-06; next state sync CKPT-R0-SYNC-05, used in place of the reserved CKPT-R0-IMPL-S00; CKPT-R0-SYNC-02 used 2026-12-04 (post-C7 governance sync); CKPT-R0-SYNC-03 used 2026-12-04 (C8 merge + execution plan); next state sync CKPT-R0-SYNC-04 | — |

Web console (2026-12-23, CKPT-R0-WEB-MIGRATION-DONE-1): `apps/web` now follows R0 LLD §12 — TanStack Query (keys `[scope, resource, ...deps]`, cache cleared on tenant/session/platform-token change), Zustand shell store (locale, theme), History API routes `/admin/*` and `/console/*`, React Hook Form + Zod (schemas in `apps/web/src/forms`, CONF-R0-WEB-01), `packages/ui` (`@ems/ui`, Tailwind v4 without preflight), `src/features/*` and `src/console/*`. Local Playwright E2E suite in `apps/web/e2e` (not a CI job). DEV-R0-WEB-01 resolved (D-52).

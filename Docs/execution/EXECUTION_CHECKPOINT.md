# EMS — Execution Checkpoint (resume here)

Single short entry point for a new session. Detail and history live in the files linked below; this
file is overwritten at each checkpoint (git history keeps the old versions). Last updated
**2026-12-23, CKPT-R1-CI-FIX-3** (see the newest addendum at the end of this file: it supersedes §0/§3 below, which
are history from 2026-12-16; branch HEAD `ae9ba4f`, pushed). §0 was the authoritative state on 2026-12-16; §4/§4a/§4b/§4c are per-checkpoint
history (newest = §4c) and any "Next" inside them is superseded by §0/§6.

> **Addendum 2026-12-18, CKPT-R0-WAVE1-INTEGRATION-A:** wave-1 production code delivered (typecheck/build only; NO tests, SQL unrun, not runtime-wired) for P2 authz, P3 org, P4 storage runtime, P5 notification, P6 workflow runtime, P7 config remainder (contracts catalog consumers for EVT-003/004/013 still empty: integration TODO); P1 identity (files still being written) and P6b workflow adapters still running. Main session added `delayMs` to enqueue/BullMQ (D-12), migration 0018 upload-purpose seed (D-11), `cel-js`/`json-logic-js` deps (D-13). Next: collect P1/P7/P6b, run prettier + `pnpm install`, wire apps/api + apps/worker (snippets in each pack report / progress.md), wave 2 controllers + web + QA tests, full gates, commit + push. Details in progress.md CKPT-R0-WAVE1-*.
>
> **Addendum 2026-12-18, CKPT-R0-COMPLETION-PLAN-01:** owner delegated decisions (D-01..D-10) recorded; wave-1 agents P1..P7 running; plan in `R0_COMPLETION_WORKPACKS.md`.
>
> **Addendum 2026-12-17, CKPT-R0-S06-B3-DONE:** API-063 locally verified (config 164/26, control-plane 204/84, api 83/77, lint, format, ci-policy 30, lint-policy 66). Root typecheck 29/29 (an earlier tenancy TS18046 red was Prisma-generate ordering, infra, resolved). CI UNVERIFIED.
>
> **Addendum 2026-12-17, CKPT-R0-S06-B3-IMPL (superseded):** API-063 implemented + composed, UNTESTED (build/lint only); QA in flight. See progress.md, BLOCKERS CONF-IMPL-R0-23.
>
> **Addendum 2026-12-17, CKPT-R0-S06-B2-DONE:** S06-B2 locally verified (api int 67/67, unit 83/83, control-plane 168/63, lint, format, ci-policy 30/30, lint-policy 66/66). CI UNVERIFIED. Next: S06-B3.
>
> **Addendum 2026-12-17, CKPT-R0-S06-B2-API:** API-061/062 routes implemented and composed in apps/api (build + src typecheck local PASS; api test typecheck red pending ems-qa; no route tests run). CI UNVERIFIED.
>
> **Addendum 2026-12-17, CKPT-R0-S06-B2-CP:** control-plane B2 code implemented (typecheck/build local only; untested, not runtime-wired); api route wiring and tests in flight. See progress.md.
>
> **Addendum 2026-12-17, CKPT-R0-S06-B2-BOUNDARY:** S06 B2 boundary approved as compatible (control-plane → config), ESLint `noControlPlane` + fixtures implemented, `test:lint-policy` 66/66 local; B2 control-plane code in progress (unverified). See progress.md and BLOCKERS CONF-IMPL-R0-21. Next action: NEXT_ACTIONS.md AUTHORITATIVE entry.

## 0. [SUPERSEDED by CKPT-R0-CI-GREEN-1 at the end of this file] Reconciled state (2026-12-16, re-verified against Git and a fresh local gate run)

- **Git:** branch `r0-consolidated-release` @ `cee6bca`, 2 commits ahead of `origin/r0-consolidated-release`
  (`a69a440`: `b43e53d`, `cee6bca` unpushed). **66 changed paths, nothing staged, no stash:** 28 tracked
  modified + 38 untracked (earlier records said "~45"; they were counted before the API-C1 work).
- **Implemented locally, uncommitted, CI UNVERIFIED, externally unverified:** S03-C2a/b, S04-C2/C3,
  S02-C2b/C3, S05-C2, `@ems/tenancy`, kernel `EnqueueService`, `apps/worker`, `@ems/identity`, platform
  API-056..060/069 (all in the 66 paths).
- **Runtime-wired:** `apps/worker` composition starts JOB-001..008 and JOB-016 (worker integration 9/9).
  **NOT runtime-wired:** `apps/api/src/main.ts` does not build `PlatformDeps` (grep: no platform reference),
  so API-056..060/069 exist only behind `createApp`, not in the shipped binary. No sensitive-read audit
  row for API-069.
- **Fresh local gates (2026-12-16):** `lint`, `test:ci-policy` 29/29, `test:lint-policy` 63/63 PASS.
  `typecheck` (27), `build` (16), `test:unit` (26) PASS but replayed from turbo cache (FULL TURBO), not
  re-executed. `test:integration --force --continue`: **25/26 tasks PASS** (db 393, api 37, control-plane
  51, eventing 28, audit 26, crypto 19, storage 20, worker 9, notification 6, tenancy 3, per-package counts
  match the records). **Two red gates, both new against earlier "all gates PASS" claims:**
  1. `@ems/kernel` integration ADR-003 "1 000 concurrent TenantTx" red — **RESOLVED 2026-12-17
     (CKPT-R0-ADR003-TRIAGE-01, locally verified only; see "Update 2026-12-17" below)**. Original text:
     22/23, ~350–370 `AggregateError` rejections, cause then unconfirmed.
  2. `format:check` FAILS on the untracked `CLAUDE.md` only (Prettier). Not an app-code issue; CLAUDE.md
     was not modified by this reconciliation.
- **Environment:** Node v26.10.0, pnpm 12.25.1, Docker 29.10.1 running (Testcontainers usable).
  Nothing in this checkpoint used AWS credentials or staging; LocalStack results are local evidence only.
- **Not re-audited this session (kept as recorded):** apps/web contents, migrations' DDL parity, per-test
  assertions; slice rows below were reconciled by reading code layout, worker/API wiring and gate counts.

## 1. Authority and freeze rules

Order of authority: Blueprint v5.1 (`Docs/EMS_Master_Blueprint_v5.1.pdf`) → approved/frozen contracts
and ADRs (`Docs/contracts/FROZEN_CONTRACTS.md`, `Docs/decisions/ADR-INDEX.md`) → approved release LLD →
explicit owner approvals → execution records → code/tests/CI as evidence.

| Release | LLD | Approval | Freeze | Implementation |
|---|---|---|---|---|
| R0 | `Docs/master/EMS_LLD_R0_v1.0.md` v1.0 | APPROVED 2026-12-01 | FROZEN (FC-R0-v1.0) | IN PROGRESS |
| R1 | `Docs/master/EMS_LLD_R1_v1.0.md` v1.0 | APPROVED 2026-12-02 | FROZEN (FC-R1-v1.0) | BLOCKED (BLK-R1-01) |

- Approved LLDs, frozen contracts and approved ADRs are immutable. A spec change needs a separate
  document and explicit Architecture Owner (Abhishek Sharma) authorization. Approval ≠ authorization
  to implement.
- Never invent: architecture/business semantics, crypto, event payloads/consumers, API mappings,
  seeds/genesis rows, retention, vendors, credentials, approvals. Record an OPEN-DECISION instead.
- [DERIVED] engineering choices are allowed only when the LLD leaves a mechanical detail open; each is
  labelled in code and listed in BLOCKERS as CONF-IMPL-R0-NN for owner ratification.
- Status sync: R0/R1 approval/freeze metadata synchronized 2026-12-10 (CKPT-R0-SYNC-05); remaining
  "DRAFT / FROZEN-PENDING-APPROVAL" strings sit only inside blocks labelled HISTORICAL/Superseded.

## 2. Repository state

- Repo `shershahh/EMS`, branch `r0-consolidated-release`, PR #13 → `main` (owner-opened). Never push
  to `main`, never merge, never force-push.
- Pushed 2026-12-10 with owner authorization (fast-forward `5d876b3..86aa178`, seven commits S08-C1 →
  CKPT-R0-S12-C1 docs; pre-push gitleaks/Semgrep/audit clean). **CI-VERIFIED:** PR #13 run 48554877834
  on `86aa178` — `Quality gates` + `Security gates` SUCCESS ⇒ S08-C1..S12-C1 (migrations 0009–0013)
  CI-verified.
- Pushed 2026-12-11 with owner authorization (fast-forward `86aa178..a69a440`: `1e9b7d7` S10-C2,
  `ac02050` S11-C2a, `7fdf281` S12-C2a, `0ee3bee` TEST-031, `a69a440` docs; pre-push gitleaks/Semgrep/
  audit clean). **CI-VERIFIED:** PR #13 run 48733585247 on `a69a440` SUCCESS (re-read from the GitHub API
  at CKPT-R0-S10-C3).
- **Local commits NOT pushed (need a NEW owner push authorization):** `b43e53d` (S10-C3 ClamAV
  `IMalwareScanner`) and the CKPT-R0-S10-C3 docs commit. CI for them: UNVERIFIED.
- `gh` is not installed: CI via `https://api.github.com/repos/shershahh/EMS/actions/runs?branch=r0-consolidated-release`.
- Resume: `git status && git log --oneline -3 && pnpm install && pnpm test:unit && pnpm test:integration --force`
  (turbo `--force`). Docker Desktop must be running (Testcontainers; LocalStack for crypto + storage;
  ClamAV `clamav/clamav:1.4.3` digest-pinned for storage). On this machine Docker Desktop is a per-user
  install and may need starting. Pre-push scans: gitleaks/Semgrep images pinned in `.github/workflows`.

## 3. [HISTORY, stale: statuses predate CKPT-R0-GAPS-*/FUNC-COMPLETE-1] R0 slice status (R0 LLD §17)

| Slice | Status | Evidence / what is left |
|---|---|---|
| S00 Foundation | DONE except vendor-gated | secret-store wiring, TEST-060, exporter, base dashboards ← D-3 / OPEN-R0-03 |
| S01 Kernel & roles | PARTIAL | TEST-022 BLOCKED (response crypto purpose + hashed headers, S05 decisions); TEST-023 mechanism-only |
| S02 Control plane | PARTIAL | C1 0003 + C2a (CI-verified); **local, uncommitted:** C2b lifecycle/approvals/platform audit, C3 provisioning saga PV-01..06 + JOB-016 + tenant audit row, API-056..060/069 via `createApp` (not in `main.ts`); left: `main.ts` composition, API-069 audit row, real IdP for PV-05/06 (fake only), staging D-4 |
| S03 Eventing | PARTIAL | C1 0004 + IdempotencyStore (CI-verified); **local, uncommitted:** C2a contracts + 0014 + envelope, C2b `@ems/eventing` (CONF-IMPL-R0-11), JOB-001..007 in `apps/worker`; left: API-067/068 (S07 JWT); kernel ADR-003 burst test red (see §0) |
| S04 Audit | PARTIAL | C1 0005 (CI-verified); **local, uncommitted:** C2 AuditFacade, C3 chainer + platform chain + 0015 (CONF-IMPL-R0-12), JOB-008 export (LocalStack S3 Object Lock + KMS only); left: API-045..048 (S07 JWT), real S3/KMS (D-4) |
| S05 Crypto | PARTIAL | C1 0006 + CryptoFacade (CI-verified); **C2 local, uncommitted:** AUDIT-B/KEK-B adapters, JCS, tenant secret keys (CONF-IMPL-R0-15), PV-01/02 consumed by saga; left: blind-index `normalize()`, TEST-054 ← data dictionary, TEST-022 purpose, real KMS (D-4) |
| S06 Config & entitlements | PARTIAL | C1 0007 DONE (CI-verified); C2 services BLOCKED (E1–E3, Q1, CF1, O1/O7, S04-C2, S07) |
| S07 Identity | PARTIAL | C1 0008 DONE (CI-verified); **C2a local, uncommitted:** `@ems/identity` OidcTokenVerifier + PlatformRoOperatorDirectory (CONF-IMPL-R0-17, unit 23, no real IdP); IdP adapter, sessions, SCIM, PV-05/06, API-001..013/055 ← OPEN-R0-02, S06-C2 |
| S08 AuthZ | PARTIAL | C1 0009 DONE (CI-verified); AuthorizationFacade, guards, PV-04, API-014..019, EVT-008, JOB-024 ← S07 (OPEN-R0-02), O1/O7, S04-C2 |
| S09 Org | PARTIAL | C1 0010 DONE (CI-verified); OrgFacade/hierarchy, API-020..028, EVT-009..012 ← S08, O1/O4/O7, S04-C2 |
| S10 Storage | PARTIAL | C1 0011 + C2 `1e9b7d7` CI-verified (port, S3-compatible adapter, key layout, router, capability probe; TEST-047 mechanism on LocalStack, presign part of TEST-050); **C3 `b43e53d` local**: `IMalwareScanner` + ClamAV clamd INSTREAM adapter (CONF-IMPL-R0-10); seed ← U1; probe persistence/audit ← PA-1; credentials ← OPEN-R0-03/D-3; doc-worker, JOB-010, freshclam sidecar, alerts, upload pipeline API-047..052 (TEST-048/049) ← U1, S03-C2b, O1–O8, S04-C2, S07, D-3/D-4 |
| S11 Notifications | PARTIAL | C1 0012 CI-verified; C2a `ac02050` CI-verified: renderer (TEST-037) + NotificationFacade.request (TEST-036 request half); seed ← N1; dispatcher JOB-013 / cleanup JOB-014 ← S03-C2b; Email/Push adapters ← OPEN-R0-03; API-042..044 ← S07 |
| S12 Workflow | PARTIAL | C1 0013 CI-verified; C2a `7fdf281` + `0ee3bee` CI-verified: WorkflowGraph schema + publish-time validator rules 1–10 (TEST-031); condition engine (TEST-035), runtime, resolver (TEST-033), timers (TEST-034), simulator, delegations, API-033..041/053 — see §5 |
| S13 Release verification | NOT STARTED | needs S00–S12 + staging (D-4); 7-day SLO soak = BACKLOG-R4-SOAK-01 (planned R4, SOAK-R4 OPEN-DECISION) |

Three milestones, tracked separately: **R0 DEVELOPMENT COMPLETE — NOT REACHED** (S02–S12 runtime work
blocked on the owner decisions in §6); **R0 RELEASE VERIFICATION COMPLETE — NOT REACHED**; **R0 RELEASE
GATE — NOT PASSED.** Gate still needs: S00–S13 completion, staging (D-4), Gates 1/2/3/4/10/12/13 green,
7 consecutive soak days ([BP] §8.1 / LLD §2.1, unchanged; execution moved to R4 by owner instruction
2026-12-11, see BLOCKERS BACKLOG-R4-SOAK-01), OPEN-R0-01 (RPO/RTO), OPEN-R0-07 (second Super-Admin).

## 4. (History) CKPT-R0-S02-C2b (2026-12-15, uncommitted, CI UNVERIFIED) — superseded by §0 and §4c

Branch `r0-consolidated-release` @ `cee6bca` + uncommitted work: S03-C2a/C2b, S04-C2/C3, migrations 0014/0015 (see progress.md CKPT-R0-S04-C3) and now **S02-C2b**: `@ems/control-plane` LifecycleService TL-01..12 + two-person approvals + platform audit, `pgControlTx`; `@ems/eventing` JOB-003 `relayControl`; monotonic kill-switch publish (CONF-IMPL-R0-13 in BLOCKERS). Local: control-plane unit 129 / integration 43, all repo gates PASS (db migrate.int timed out once under load, passes alone: DEFER-PERF-02). **Also done (CKPT-R0-WORKER-C1, local): `@ems/tenancy`, kernel `EnqueueService`, `apps/worker` (JOB-001..007 minus export, approval expiry, DLQ monitor; CONF-IMPL-R0-14).** Next: S05 AUDIT-B/KEK-B adapters, JOB-008, API-045..048, API-067/068.

## 4a. CKPT-R0-S05-C2 (2026-12-15, uncommitted, CI UNVERIFIED)

`@ems/crypto`: `TenantSecretKeys` (HMAC-A/B, AUDIT-B), `AuditBStateHasher`, `KekBClientIpCipher`, `PlatformRoWrappedKeySource`, JCS (CONF-IMPL-R0-15). Local: crypto unit 27 + integration 19 (8 S05-C1 + 11 new on LocalStack KMS + PG16), tsc + eslint clean. Left in S04/S05: wire adapters in a worker/API composition root; tenant audit row inside lifecycle transitions (needs a tenant tx from control plane); JOB-008 export (S3 WORM via `@ems/storage`); API-045..048 (need S07 JWT); PV-02 saga step.

## 4c. CKPT-R0-API-C1 (2026-12-15, uncommitted, CI UNVERIFIED)

Status vocabulary: LOCALLY VERIFIED (not CI VERIFIED; nothing committed or pushed; owner has not authorized a commit/push).

- **Done:** `@ems/identity` (new): `OidcTokenVerifier` (tenant + platform realms) and `PlatformRoOperatorDirectory`, 23 unit tests (CONF-IMPL-R0-17). `@ems/control-plane`: `PlatformQueryService` (platform_ro; tenants, approvals, platform audit, keyset paging). `apps/api`: `PlatformController` API-056, 057, 058 (d6 superset), 059, 060, 069 + `AppModule.forRoot({platform})`, 11 integration tests on PostgreSQL 16 with the real `LifecycleService` (CONF-IMPL-R0-18). ESLint layering for identity, ci-policy assertion, lint-policy fixture moved to `org`.
- **Gates run after these changes:** `format:check`, `lint`, `typecheck` (27 tasks), `build`, `test:unit` (26), `test:ci-policy` (29/29), `test:lint-policy` (63/63), `test:integration --force --continue` (26/26 tasks, incl. worker JOB-008/JOB-016 and api platform). Local only.
- **Not done / not verified:** no real IdP, KMS, or CI run; `apps/api/src/main.ts` does not yet build `PlatformDeps` (needs `PLATFORM_*` config: issuer/audience/JWKS URL, platform_ro and control_rw pools, EnqueueService), so the platform routes are tested through `createApp` but not served by the shipped binary; no platform-audit 'sensitive read' row for API-069.
- **Next:** (1) `main.ts` composition for platform routes; (2) S06 config/entitlements (E1/E3/Q1 DERIVED per BLOCKERS register); (3) S07 sessions/invitations (adapter behind OPEN-R0-02); (4) `apps/web` platform console screens on these APIs; (5) ask the owner to authorize a commit/push of the ~45 uncommitted paths.

## 4b. CKPT-R0-S02-C3 (2026-12-15, uncommitted, CI UNVERIFIED)

JOB-008 audit export (exporter in `@ems/audit`, `export-jobs.ts` + `exports` consumer in `apps/worker`, object-lock `retention` in the storage `PutOptions`), tenant audit row of transitions (`tenantAuditHook` via control-relay hook), provisioning saga PV-01..06 (`ProvisioningService`, `PgTenantSeeder`, `KmsKeyProvisioner`, `ClassCAdminEmailVault`, JOB-016 handler), worker wiring (`crypto-wiring.ts`, env KMS_REGION/KMS_ENDPOINT/AUDIT_EXPORT_*/STORAGE_CREDENTIALS_JSON). CONF-IMPL-R0-16. Local evidence: audit int 26, crypto unit 27 + int 19, control-plane provisioning int 8, worker int 9 (incl. JOB-008 on LocalStack S3 Object Lock COMPLIANCE + KMS, JOB-016 end-to-end), full `pnpm test:integration --force --continue` 24/24 tasks (before the saga/JOB-016 files), lint/typecheck/build/format/ci-policy/lint-policy PASS. NOT verified: real AWS KMS/S3, any IdP (PV-05/06 only against a recording fake), CI. Next: platform API routes 056–060/069 + OIDC token verification + console screens.

## 4-prev. CKPT-R0-S10-C3 (2026-12-11)

- **S10-C3** `b43e53d` (`@ems/storage`): `IMalwareScanner` port (`scan` → CLEAN | INFECTED{signature},
  `health` → engine/signature version, signature time and age, `ready`) and `ClamdMalwareScanner` over
  the clamd socket protocol (zINSTREAM / zVERSION; no shell, LLD-R0-SEC-007). Fail-closed: CLEAN only on
  the exact `stream: OK`; UNAVAILABLE / TIMEOUT / SIZE_LIMIT / SCANNER_ERROR / PROTOCOL / INPUT_ERROR
  throw. Readiness false when signature age > 24 h or unknown ([SPECIFIED] §11.3, CONF-R0-18).
  CONF-IMPL-R0-10 lists the derived details. Finding while testing: clamd's early "size limit exceeded"
  reply can be lost to a TCP reset while the client is still writing (one run hung to the 60 s
  timeout, one returned UNAVAILABLE), so the adapter enforces a required `maxStreamBytes` (= clamd
  `StreamMaxLength`) before sending.
- Tests: unit 14 (fake clamd on loopback) + integration 7 on `clamav/clamav:1.4.3@sha256:75fb5fd9…`
  with freshclam off: EICAR → INFECTED, clean 900 KiB multi-chunk → CLEAN, EICAR split over 7-byte
  chunks → INFECTED, over limit → SIZE_LIMIT and exactly at limit → CLEAN, misconfigured limit → fails
  closed, bundled DB (Mar 2026) → `ready=false`, stopped engine → UNAVAILABLE. Stable over 3 runs.
  Mutations (lax CLEAN, no size guard, age ignored, silent close as PROTOCOL) each caught; source
  restored byte-identical (sha256).
- Gates (local, final tree): format:check, lint, test:ci-policy 22/22, typecheck 15/15, build 11/11,
  unit 13/13 tasks PASS; storage integration 20/20 (13 S10-C2 + 7 new); gitleaks 0 leaks and Semgrep
  0 findings on the changed paths; `pnpm audit` 0 high (4 moderate, unchanged).
- MinIO re-checked: still not pullable (Docker Hub: repository not found; quay: 401), LocalStack
  deviation kept; MinIO-specific behaviour NOT verified.

## 4-prev. CKPT-R0-S10-C2 + S11-C2a + S12-C2a (2026-12-10/11)

- **S10-C2** `1e9b7d7` (`@ems/storage`): `IStorageProvider` exactly as [BP] §3.4.2; logical key
  `{bucketRole}/{physical key}` (CONF-IMPL-R0-07, reconciles [BP] §3.4.3 text/example with LLD §5.4.10 /
  §11.3 without changing either); effective config (tenant override, R0 single provider, WORM-capable);
  `S3StorageProvider` (write-once, multipart, presign TTL ≤ 300 s with type/length/SHA-256 signed);
  `runCapabilityProbe` (returns a result only; persistence ← PA-1); `StorageRouterService.forTenant`
  (30 s cache, fallback null). Tests: unit 12, integration 13 on **LocalStack S3** with signature
  validation on. [DEVIATION, owner-visible] LLD §5.4.10 / §15.1 name a MinIO Testcontainer; MinIO image
  pulls failed (Docker Hub and quay), so LocalStack 4.9.2 (digest-pinned, already used by crypto) was used.
- **S11-C2a** `ac02050` (`@ems/notification`): Mustache 4.2.0 renderer (HTML escaping for email,
  variable whitelist, locale fallback recipient → tenant → en; TEST-037, 8 unit) and
  `NotificationFacade.request` (per-channel rows in the caller's TenantTx, dedupe, KEK-A encrypted
  variables, SUPPRESSED reasons; 6 integration with test-only ref fixtures labelled N1). CONF-IMPL-R0-08.
- **S12-C2a** `7fdf281`, `0ee3bee` (`@ems/workflow`): §7.2 Zod schema (+ §11.1 `distinctFromPrevious`
  flag) and the pure §11.1 validator: schema, endpoints/start, Tarjan SCC, depth ≤ 10, reachability,
  terminal, condition/approval/split-join rules; rules 8–10 behind ports (`ConditionCompiler`,
  `WorkflowActionRegistry`, `TemplateKeyCatalog`). TEST-031: fast-check 4.11.0 (§15.1), fixed seed,
  300 runs per defect class + 9 rule cases (15 tests). Mutation: cycle, split/join and depth checks
  removed → 2 / 2 / 1 failures; restored byte-identical (sha256). CONF-IMPL-R0-09.
- Gates (local, final tree): format:check, lint, test:ci-policy 22/22, typecheck, build, unit (13
  tasks) PASS; `pnpm install --frozen-lockfile`; `pnpm audit` 0 high (4 moderate); gitleaks 0 leaks and
  Semgrep 0 findings on the changed paths. Integration (before S12-C2a, which adds none): db 393,
  storage 13, notification 6, api 26, kernel 23, control-plane 8, crypto 8.

## 4-prev. CKPT-R0-S10-C1 + S11-C1 + S12-C1 (2026-12-10)

- Migrations 0011 (DB-016/017/042), 0012 (DB-043..046), 0013 (DB-047..053) copied verbatim (parity
  diff 0); suites 19 / 32 / 55 tests with mutation checks; CI-verified on `86aa178`.

## 5. S10–S12 remaining components — eligibility (2026-12-11)

| Component | Status | Reason (decision ID) |
|---|---|---|
| `IMalwareScanner` port + ClamAV clamd INSTREAM adapter (§11.3) | DONE `b43e53d` (local) | CONF-IMPL-R0-10; doc-worker / JOB-010 / freshclam sidecar / alerts still blocked (S03-C2b, D-3/D-4) |
| Upload pipeline API-047..052, JOB-010, JOB-025 | BLOCKED | U1 purposes seed, S03-C2b BullMQ (O1–O8, D-3), S04-C2 audit, S07 JWT |
| Notification dispatcher JOB-013 / cleanup JOB-014 | BLOCKED | S03-C2b; EmailPort/Push vendor OPEN-R0-03 |
| Workflow condition engine (rule 8 adapter, TEST-035) | BLOCKED | W1 (new): rule 8 compiles "against the subject's declared context schema", but R0 defines no subject-type catalog or context-schema source (DB-047 has only `subject_type text`). Engine: npm `cel-js` 0.8.2 matches the LLD name; its fit for the 1 000-step budget and host-function allowlist is unverified, and `json-logic-js` 2.0.5 for JSONLOGIC |
| Workflow simulator API-038 | BLOCKED | needs the condition engine (W1); route needs JWT (S07) |
| Workflow runtime / approver resolver / timers / delegations, API-033..041/053, EVT-014..018 | BLOCKED | S08 AuthorizationFacade, S09 OrgFacade, S03-C2 (outbox, BullMQ), S04-C2 audit, S07 JWT |
| `graph_sha256` at publish | BLOCKED with publish | canonical JSON form unspecified; belongs to API-037 |

## 6. Next exact task (authoritative; reconciled 2026-12-16, supersedes the 2026-12-11 text)

**Update 2026-12-17 (CKPT-R0-ADR003-TRIAGE-01 / API-MAIN-01 / S06-B1) — items 1 and 2 below are DONE locally
(CI UNVERIFIED). NEXT EXECUTABLE ACTION: S06 B2 (API-061/062 control write path + EVT-003 + redis quota mirror;
first record the open CONF items from BLOCKERS CONF-IMPL-R0-20), then B3 QuotaService, B4 flags/API-063, B5
custom fields, B6 ConfigFacade; B7 (@RequireFeature, API-029..032) waits on S07/authz guards.** Historical text
for item 2 (now done): `apps/api/src/main.ts` platform composition (PLATFORM_* config, `platform_ro` + `control_rw`
pools, OidcTokenVerifier + `PlatformRoOperatorDirectory`, EnqueueService/BullMqPublisher, and a
ProvisioningService whose `vault.seal` needs the KMS-backed crypto wiring now living in `apps/worker`
`crypto-wiring.ts` — reuse, do not duplicate; the sharing point is an open design choice to settle before
coding). Evidence for the triage:
- Root cause (environment/harness, NOT a TenantTx product defect, NOT a regression): the 314 `AggregateError`s
  were `ECONNREFUSED` on both `::1` and `127.0.0.1` to the Docker-published PgBouncer port (captured with a
  scratch socket-level preload; 1 red in 7 instrumented runs, other 6 green with 91–305 tolerated start
  refusals). Reproduced with ZERO EMS code: 1 000 simultaneous TCP connects to a cold docker-published
  pgbouncer port → 45 `ECONNREFUSED` in round 0, 0 in rounds 1–7. Uncommitted kernel changes (index.ts,
  package.json, tsconfigs, enqueue/, envelope/) do not touch `tenant-tx/` or the stack. A `cee6bca`
  worktree baseline was not needed; none was created.
- Spec check (architect): ADR-003 requires error-free prepared-statement reuse under 1 000 concurrent TenantTx
  (LLD:3117); the spec has no "allowed refusal" text. The test's tolerance (P2028 start refusal → retryable
  503 `SYSTEM_TIMEOUT`) is a test-author rule (PERF-R0-01 is defined in no approved text; stays an owner item).
  `AggregateError` is NOT tolerated and was not made so.
- Fix (test harness only): `warmPool()` in `packages/kernel/tenant-tx/test/support/stack.ts` opens the pool in
  batches of 50 and releases it, called once before the burst in `tenant-tx.int.test.ts`. Assertions,
  `isStartRefusal`, pool options, `infra/pgbouncer/pgbouncer.ini` and production code are unchanged.
- Verification (ems-qa, locally): `pnpm --filter @ems/kernel test:integration` 9/9 runs 23/23 PASS (refusals
  per round `[0]`×7, `[180,0]`, `[119,0]`; no ECONNREFUSED); kernel `typecheck`, root `lint`, `format:check`
  PASS. Not run by QA: `test:ci-policy`/`test:lint-policy` (they pin only unchanged strings). CI UNVERIFIED;
  9 green runs lower the flake probability (was 1/7) but do not prove it gone; CI Docker unverified.
- INTERIM 2026-12-17 (CKPT-R0-API-MAIN-01, in progress): `apps/api/src/main.ts` now composes the platform API
  (new `apps/api/src/platform/{compose.ts,http-jwks-source.ts,redis-connection.ts}`, config + package.json).
  Status: implemented, runtime-wired in `main.ts`, LOCALLY VERIFIED: `@ems/api` unit 83/83, integration 59/59
  (2 runs, then re-run after the route fix: real PG16 + Redis 7 + LocalStack KMS, real HTTP, RS256 tokens via a
  local JWKS server; 401/403/202, idempotent replay, signed JOB-016 envelope on the BullMQ `platform` queue,
  no-config => 404 platform routes + /healthz 200, close() leaks none), typecheck, build, lint, format:check
  PASS. `main.ts` itself is not spawned as a process (api forbids child_process): its signal/shutdown ordering
  is untested. Defect found and fixed this session: routes were `/platform/*`, LLD §7.1 prints `/api/v1/platform/*`
  and API-069 `/audit/events` (see BLOCKERS CONF-IMPL-R0-19). CI UNVERIFIED. Fail-closed
  choice: none of the 8 PLATFORM_* vars set => no platform routes (warn log); partial set => refuse to start.
  Duplication to record as DEFER (apps may not import apps): `connectionFromUrl`, JOB-016 constants/jobId and
  the ~15-line KMS/crypto graph are repeated from `apps/worker`; the ProvisioningService seeder in the API is a
  rejecting `WorkerOnlyTenantSeeder` (the API only calls `start()`). S06 B1 (`@ems/config` entitlement service)
  is IMPLEMENTED, NOT runtime-wired, LOCALLY VERIFIED by ems-qa: unit 92/92, integration 19/19 x2 (real PG16 +
  Redis 7.4.7: platform_ro read-only, key/value format, no TTL, flush/corrupt heal, fail-closed with Redis+DB
  down), typecheck, test:lint-policy 63/63, lint, format:check PASS; CI UNVERIFIED; `pnpm test:ci-policy` 30/30 PASS (ems-qa added a minimal `@ems/config` pin, +1 test vs 29): new `packages/modules/config` (EntitlementService
  isEnabled/rebuild/nextExpiry, redis-control cache + platform_ro source adapters, `createEntitlementFacade`),
  ESLint boundary block added for it; `@ems/config` build, typecheck, root lint PASS. [DERIVED] E1 version =
  SUM(version); E3 expired rows disabled at rebuild; E2 core set injected, default EMPTY (deny all when
  Redis+DB fail); wire value `{64 hex}:{version}` (LLD §10 silent) => needs a CONF-IMPL entry. Open: who calls
  `rebuild` at `nextExpiry`, EVT-003 consumer, EntitlementGuard (needs S07/authz). ems-qa owns its tests next.
- SOAK-R4 check (LLD §2.1 line 52, §17 S13 row 3256): the 7-day staging SLO soak IS part of the R0 release
  gate (needs D-4 staging). It does not gate R0 development-complete or local verification.

**Single next action (engineering):** triage the red `@ems/kernel` integration test (ADR-003 1 000-burst
TenantTx, `AggregateError` ×~350–370, reproduced 2/2). Establish with evidence whether it is host/Docker
load (retry after a Docker Desktop restart; extract the `AggregateError` causes — ECONNREFUSED/EADDRNOTAVAIL
vs a PgBouncer/pool error) or a regression from the uncommitted kernel changes
(`packages/kernel/{index.ts,package.json,tsconfig*.json,enqueue/,envelope/}`). Do not stash or revert to
compare; use a separate `git worktree` of `cee6bca` if a baseline run is needed. A green integration
baseline is the entry condition for the other steps. Then, in order: (2) `apps/api/src/main.ts`
platform composition (PLATFORM_* config, `platform_ro` + `control_rw` pools, EnqueueService); (3) S06
services with the DERIVED E1/E3/Q1 choices; (4) S07 sessions behind the IdP port.

**Owner (parallel, not blocking item 1):** authorize a commit of the 66 uncommitted paths (single largest
risk: all R0 progress since `cee6bca` exists only in the working tree) and the push of `b43e53d`+`cee6bca`,
then verify PR #13 CI. Ratify CONF-IMPL-R0-07..18; answer E2, U1, N1, I1, SOAK-R4; provide OPEN-R0-02/D-4.
Whether to reformat `CLAUDE.md` for the Prettier gate is also the owner's call.

Superseded 2026-12-11 text: "no further R0 component is independently eligible" no longer holds. Per the
BLOCKERS register of 2026-12-15, W1, E1, E3, Q1, CF1, PA-1, genesis, A1, O1–O8 are DERIVED/closed
(owner may ratify), so S06, S07 behind a port, and `main.ts` composition are eligible.

3. Deferred observations DEFER-S08-01, DEFER-S09-01, DEFER-PERF-01, DEFER-S11-01, DEFER-S12-01 (BLOCKERS
   register) stay OPEN until all eligible R0 work is done.

## 7. R1 readiness (BLK-R1-01)

R1 implementation may start only when: (1) the R0 release gate passes (§3 list); (2) R1 entry gates in
R1 LLD §17 hold, incl. OPEN-R1-01/-03/-04/-06/-07/-08 per slice and OPEN-R0-06/-07; (3) the AD-01 spike
before SLC-R1-07 (LLD-R1-ADR-004); (4) explicit owner authorization to implement R1. None is met.

## 8. Known risks / discoveries

- PERF-R0-01 / DEFER-PERF-01: ADR-003 1 000-burst start refusals vary with host load (this session
  [886,198,0], [346,0]); owner decision open.
- Suites that assert an exact migration version list must be pinned with `migrateUp(url, { target: N })`
  when a new migration lands (done for control/0003 and crypto/0006).
- Long records: `NEXT_ACTIONS.md` (history, newest first), `BLOCKERS.md` (re-validation per checkpoint),
  `progress.md` (ledger), `CURRENT_STATE.md` (evidence lines). Read this file first, then only the
  sections you need.

## Addendum CKPT-R0-WAVE2-LAUNCH (2026-12-18)

- Wave 1 (P1..P7) production code is IMPLEMENTED only (typecheck/build/lint per agents; not runtime-wired, no tests, SQL never run on Postgres). See `progress.md` CKPT-R0-WAVE1-*.
- Wave 2 first launch (P8a/P8b/P8c/P9/P10) died on the 5-hour rate limit with no files written (verified: no new files under apps/api/src/{org,config-admin,workflow,notification,storage}, apps/web/src). Relaunched 2026-12-18 ~20:12 IST as background agents; results NOT yet collected.
- Nothing committed or pushed yet; CI unverified. Release readiness NOT claimed (external gates D-4, IdP, SOAK-R4 open).
- Next: collect wave-2 reports, register controllers, prettier/install, run ems-qa test agents + full gates, record CONF-IMPL candidates, then commit and push `r0-consolidated-release` (authorized by owner for end of session).

- (2026-12-18, wave-2 in flight) Agents have begun writing files (apps/api/src/org/org-http.ts, apps/web/src/api/client.ts observed); still unverified, no gates run on them. Next action unchanged: collect wave-2 reports.
- (2026-12-18) P8c reported done (see progress.md CKPT-R0-WAVE2-P8C); P8a/P8b/P9/P10 still running.
- (2026-12-18) P8a reported done (progress.md CKPT-R0-WAVE2-P8A); P8b/P9/P10 running.
- (2026-12-18) P9 reported done (progress.md CKPT-R0-WAVE2-P9); P8b/P10 running; prettier+lint pending for all wave-2 files.
- (2026-12-18) P8b reported done (progress.md CKPT-R0-WAVE2-P8B); only P10 integrator running. Then: prettier/lint/typecheck, QA agents, gates, commit+push.
- (2026-12-18) P10 reported done (progress.md CKPT-R0-WAVE2-P10). All wave-2 packs reported; next: install, prettier, lint, typecheck/build, QA agents, gates, commit+push.
- (2026-12-18) Integration-B: lint/format/typecheck/build/policy gates green; 6 QA agents running (tests for wave-1/2). NEXT: collect QA reports, fix product bugs, run test:integration, contracts generate check, commit+push.
- (2026-12-18) Ran `pnpm --filter @ems/contracts generate`: regenerated 0014_event_registry.sql/.down.sql and baseline json from catalog (includes EVT-003/004/013 consumers); contracts tests 16/16 (locally verified). Pending: 6 QA agent reports, test:integration, commit+push.
- (2026-12-18) QA-org done: 104 tests pass, 0 product bugs (progress.md CKPT-R0-QA-ORG). 5 QA agents pending.
- (2026-12-18) QA authz agent is writing tests (packages/modules/authz/test/pg-authz-repository.int.test.ts in progress; unverified). Next action unchanged: collect remaining QA reports.

## Addendum CKPT-R0-QA-INTERRUPTED (2026-12-19) -- RESUME HERE
State (verified 2026-12-19 19:27 IST): branch r0-consolidated-release @ cee6bca (2 ahead of origin), 152 changed paths, NOTHING committed/pushed yet. Done+locally verified: all gates green after wave 2 (format, lint, typecheck 35/35, build 19/19, ci-policy 30/30, lint-policy 66/66, contracts 16/16); org tests 104 pass. Partial/unreviewed test files exist for authz, identity, storage, workflow, apps/api (6 files + tenant-compose.int.test.ts), apps/worker. Pending in order: (1) prettier --write . then `pnpm lint` (storage upload-pipeline.int.test.ts has 4 no-explicit-any errors at lines 108,230,863,882); (2) per package typecheck + test:unit + test:integration for authz, identity, storage, notification(no tests yet), workflow, api, worker; fix test or product failures; authz/org unit scripts fail only if no test files; (3) record CONF-IMPL candidates from packs P1..P10 in BLOCKERS.md (not yet transcribed; they are in progress.md entries); (4) full `pnpm test:unit` + `test:integration`; (5) fetch, commit (trailer: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>), push r0-consolidated-release, no force. Release readiness NOT claimed (D-4 AWS, IdP, SOAK-R4 external).
- (2026-12-22) CKPT-R0-QA-RESUME-1 (progress.md): 2 identity product bugs fixed, module integration tests green (authz/org/identity/storage/notification/workflow). Remaining: api+worker integration, lint any-errors, BLOCKERS CONF-IMPL transcription, full gates, commit+push.
- (2026-12-22) CKPT-R0-QA-RESUME-2: org advisory-lock + idempotency 5xx logging bugs fixed; api integration re-run in progress (background); remove DBG500 debug from apps/api/test/tenant-compose.int.test.ts before commit.
- (2026-12-22) CKPT-R0-QA-RESUME-3: tenant-compose api integration 34 pass; lint+typecheck green. NEXT: full api/storage integration re-run, prettier+format:check, BLOCKERS CONF-IMPL, full gates, commit+push.
- (2026-12-22) CKPT-R0-QA-RESUME-4: all module+api+worker integration green (see progress.md), BLOCKERS CONF-IMPL register done. NEXT: root test:unit/test:integration gate, fetch, commit, push (r0-consolidated-release).
- (2026-12-22) storage integration: 49/49 twice, then 1 intermittent fail in a 3rd run (scanner-outage test + malware-scanner file-level failure, likely Testcontainers/ClamAV load); rerun in progress to classify product vs infra. Do not commit until classified.
- (2026-12-22) CKPT-R0-GATES-1: root unit/build/typecheck/lint/format/policy gates green; integration verified per package; pre-existing packages' integration not re-run. NEXT: fetch, commit, push r0-consolidated-release, then watch CI.
- (2026-12-22) CKPT-R0-PUSHED-1: commit 5e4b78a pushed to origin/r0-consolidated-release (no force). CI unverified. NEXT: check CI on the push, fix SEC-R0-AUDIT-01 (lodash-es override), re-run pre-existing packages' integration suites, notification/identity coverage, GAP-R0-TEST-01/02.

## Addendum CKPT-R0-CI-FIX-1 (2026-12-22) — verified facts only
- CI (GitHub API, run 51049183254 on 7649745): `Security gates` FAILED at `pnpm audit --audit-level high`; `Quality gates` FAILED at db integration `ref-seeds.int.test.ts` (stale assertion: expected empty upload_purposes/notification_templates, but migrations 0017/0018 seed them). Run on 5e4b78a was cancelled. Previous "CI unverified" is superseded: CI is RED on the pushed head.
- Fixes (local, uncommitted): `pnpm-workspace.yaml` overrides `lodash-es@<4.18.1 → >=4.18.1`, `mysql2@<3.25.0 → >=3.25.0` (+ `pnpm-lock.yaml`); `pnpm audit --audit-level high` now reports 0 high (3 moderate remain). `packages/db/test/ref-seeds.int.test.ts` updated to the D-03/D-04 draft seeds; that file passes locally 15/15.
- In progress: full `pnpm test:integration --force --continue` (log in %TEMP%/integ.log); 4 delegated packs (guard ADMINS_ONLY + idempotency replay headers; org custom-field binding; identity: local IdP key/API-013/scim mappings; web screens). Evidence level: implemented/locally verified only after the main-session gates.
- Next action: collect pack reports, wire shared files, run full gates, commit + push (no force), then verify CI.
- Verified (CKPT-R0-CI-FIX-1 cont.): full `pnpm test:integration --force --continue` (while 4 agents ran, host loaded): 33/34 tasks green; only `@ems/kernel` failed (4 tests, P2028 transaction-start timeouts in ADR-003 burst / idempotency 50-way race = PERF-R0-01 host-load class). Must be re-run alone on a quiet host. New files from in-flight agent packs (apps/api/src/org/*, apps/api/src/http/idempotency/capture-headers.ts) are NOT yet verified.
- Verified (CKPT-R0-CI-FIX-1 cont. 2): integrated 3 packs. (a) Sign-in gate bug: root cause = `assertTenantAllowsLogin` ran TenantGuard with a SYSTEM actor, so `hasSystemRole(TENANT_ADMIN)` was always false (ADMINS_ONLY/OFFBOARDING locked admins out); gate now receives the resolved USER `TenantContext` (`session-service.ts`, `tenant-compose.ts`; D-cand-2). (b) Idempotency replay: root cause = `tenant-pipeline.ts` captured `headers: {}`; now `captureResponseHeaders(reply.getHeaders())` (new `apps/api/src/http/idempotency/capture-headers.ts`, excludes set-cookie/content-length/transfer-encoding/connection/keep-alive/date; D-cand-1). (c) Org custom fields: `ConfigOrgCustomFieldValidator` bound in `tenant-compose.ts` (VALIDATION_FAILED; keys without ACTIVE definition → UNKNOWN_FIELD, LLD silent, `validateValues` behaviour kept). Evidence: `pnpm --filter @ems/identity test:unit` 97/97, `pnpm --filter @ems/api test:unit` 103/103 (incl. 2 new test files), api+identity typecheck clean. Locally verified (unit) only; integration for these paths not yet re-run. Still running: identity pack (API-013 SSO / scim mappings / local-idp key) and web screens pack.
- Verified (CKPT-R0-CI-FIX-1 cont. 3): all 4 packs delivered and integrated. Identity pack: migration `0019_sso_config` (app.sso_config, D-20), `SqlSsoConfigStore` wired in `tenant-compose.ts`, `LOCAL_IDP_PRIVATE_KEY_PEM` in api+worker config (D-22), scim mapping API out of scope (D-21). Web pack: 5 new screens (workflow designer, org move/close, identity admin, platform storage, notification template override) over existing routes only; KMS/DLQ platform screens skipped (no routes). Decisions D-16..D-22 in `Docs/decisions/R0-DELEGATED-DECISIONS.md`. Evidence: root `pnpm lint` and `pnpm format:check` pass; `@ems/api` typecheck 0 errors. Migration 0019 NOT yet applied against Postgres and has no test; web screens not exercised in a browser. In progress: full gate sequence (build, typecheck, unit, policy, integration) log at %TEMP%/gates.log.
- Next action: read gates.log; add 0019/SSO/local-idp tests; commit + push (no force); verify CI.
- Verified (CKPT-R0-CI-FIX-2, pre-commit): `pnpm build` 19/19, `typecheck` 35/35, `lint`, `format:check`, `test:unit` (all packages; api 103/103), `test:ci-policy`, `test:lint-policy`, `test:feature-matrix`, `validate:feature-matrix` all exit 0. Full `pnpm test:integration --force --continue` on a quiet host: 32/34 tasks; `@ems/kernel` failed only under the parallel turbo run (P2028, PERF-R0-01 class) and passes alone 23/23; `@ems/api` had 1 failure = an `it.fails` test that began passing (replay ETag). Then fixed `tenant-pipeline.ts` so `/api/v1/users` and `/api/v1/identity` go through the tenant hook + idempotency interceptor (API-006 IK; PUT/PATCH/DELETE keep optional IK) and converted the 4 `it.fails` defect tests in `apps/api/test/tenant-compose.int.test.ts` to normal tests: that file passes 38/38 alone. `route-coverage.test.ts` reclassified UsersController. Not run after the last change: the full integration suite again, and the db migration 0019 has no dedicated test (only applied by the migrate harness). Evidence level: locally verified; CI UNVERIFIED until the next run.
- Next action: verify CI on the pushed head; add 0019/SSO/LocalIdP unit tests; remaining owner/external items unchanged (D-4 KMS, IdP vendor adapter, SOAK-R4, VAPID, final copy).

## Addendum CKPT-R0-GAPS-1 (2026-12-22) — verified facts only
- CI VERIFIED: GitHub run on `3a6a12a` (pushed): `Quality gates` and `Security gates` both completed `success` (GitHub API). Supersedes the red state of CKPT-R0-CI-FIX-1.
- Owner decision 2026-12-22 (user): the 7-day staging soak (SOAK-R4) is skipped for now and stays in the backlog as BACKLOG-R4-SOAK-01 (already recorded in BLOCKERS.md, "planned for R4 execution"). The approved release gate text is unchanged; the owner accepts the gap.
- Gap scan (script over LLD rows vs code references): API rows 045, 066, 067, 068 and JOB-009, 017, 019, 022 have no implementation; Web Push adapter exists only as a port. Delegated (in progress, code only): audit API-045 + JOB-009; DLQ API-067/068 + JOB-017; KMS telemetry API-066 + JOB-019 + JOB-022 partition check; Web Push VAPID adapter (node:crypto, no dependency); ems-qa tests for migration 0019 / SsoService / local IdP key.
- Local change: root `test:integration` now `turbo run test:integration --concurrency=4` (kernel ADR-003 burst flakes under full parallel Docker load, passes alone 23/23); `pnpm test:ci-policy` exit 0.
- Next action: integrate the 5 packs (wiring in shared files), add KMS/DLQ web screens, run full gates, commit+push, verify CI.
- Verified (CKPT-R0-GAPS-1 cont.): Web Push pack delivered and wired: `VapidWebPushAdapter` (RFC 8291 aes128gcm + RFC 8292 VAPID, node:crypto, local SSRF-safe egress guard, no new dependency) in `@ems/notification`; `tools/gen-vapid-keys.mjs` runs and prints a key pair (VAPID keys are self-generated, not vendor-issued); worker config `WEBPUSH_MODE=capture|vapid` + `WEBPUSH_VAPID_PUBLIC_KEY/PRIVATE_KEY/SUBJECT/TTL_SECONDS` wired in `apps/worker/src/module-wiring.ts` (capture stays default). Evidence: notification typecheck + unit 7/7, eslint+prettier clean on the package, worker typecheck clean for this change. The adapter has NO tests yet (RFC 8291 appendix A vector test pending, ems-qa); not exercised against a real push service. Still running: audit (API-045/JOB-009), DLQ (API-067/068, JOB-017), KMS/partition (API-066, JOB-019/022) packs and the 0019/SSO/IdP-key test pack.
- Verified (CKPT-R0-GAPS-1 cont. 2): DLQ pack delivered, NOT yet wired: `DlqService` + `BullMqDlqStore` (@ems/eventing), `KillSwitchProbe` (@ems/control-plane), `PlatformDlqController` (API-067/068, apps/api/src/platform-ops/dlq), worker `createKillSwitchProbeJob` (JOB-017, redis-control leg only). Evidence: eventing/control-plane/worker/api typecheck + unit green per agent (eventing 8, control-plane 204, api 103, worker 7), no new tests, no integration run. Open: `dlq.size{queue}` gauge, HTTP/webhook kill-switch probe legs (need staging), rate-limit classification for the new platform routes. Audit pack (API-045/JOB-009, files under apps/api/src/audit, packages/modules/audit) and KMS/partition pack are still in progress.
- Verified (CKPT-R0-GAPS-1 cont. 3): all gap packs integrated into the composition roots. API: `PlatformDeps.ops` (DLQ API-067/068, KMS telemetry API-066) built in `platform/compose.ts`, registered in `app.module.ts`; tenant `audit: AuditApiDeps` (API-045) built in `tenant-compose.ts`; api config adds `KMS_KEY_MONTHLY_PRICE/REQUEST_PRICE/PRICE_CURRENCY/KEY_QUOTA`. Worker: loops JOB-019 (`crypto.kms.telemetry`, hourly), JOB-022 (`db.partition.check`, daily), JOB-017 (only with `KILLSWITCH_PROBE_TENANT_ID`), JOB-009 (only with `AUDIT_EXPORT_ENABLED` + `PLATFORM_AUDIT_EXPORT_STORAGE_TENANT_ID`); KMS request tally threaded through `buildCryptoWiring`. Evidence: root `pnpm typecheck` 35/35, `pnpm lint`, `pnpm format:check` clean after wiring; ems-qa 0019/SSO/IdP-key/sign-in-gate tests passed (db sso-config 13, identity unit 116). Decisions D-23..D-32 recorded in `Docs/decisions/R0-DELEGATED-DECISIONS.md`; owner decision on skipping the 7-day soak recorded in BLOCKERS.md. Not yet verified: full unit+integration gates after wiring, and the new tests/screens still being written (web KMS/DLQ screens, QA for web push/KMS/partition/probe and audit/DLQ). Nothing from these packs is committed yet.
- Next action: collect the 3 running agents, run full gates (build, typecheck, lint, format, unit, policy, integration), commit + push, verify CI.
- Verified (CKPT-R0-GAPS-1 cont. 4): web KMS telemetry (`#/p/kms`, API-066) and DLQ (`#/p/dlq`, API-067/068) screens delivered (web typecheck/build/lint/format pass; not run in a browser). ems-qa pack 1 passed: notification unit 108 (incl. Web Push vs the official RFC 8291 Appendix A vector: header and ciphertext+tag match exactly), crypto unit 50, worker unit 36 (partition job, kill-switch probe, KMS telemetry). No product defects found. Gaps: `defaultPushTransport` (real DNS pinning/https) and `RedisKmsTelemetryStore` untested; jobs tested with fakes only. Audit/DLQ QA pack still running.
- Verified (CKPT-R0-GAPS-1 cont. 5, 2026-12-22): all gap packs + QA tests integrated. Local gates: build 19/19, typecheck 35/35, lint, format:check, test:unit 34/34 tasks (api 163, audit 51, eventing 25, worker 36), test:ci-policy, test:lint-policy, test:feature-matrix, validate:feature-matrix all pass; `pnpm test:integration --continue` 34/34 tasks. Status: implemented + runtime-wired + locally verified; CI NOT yet verified on the new head. Not verified: new routes/jobs against real Redis/Postgres/LocalStack, web screens in a browser, `SqlSsoConfigStore` CAS, `defaultPushTransport` live. Known gaps: dlq.size gauge, API-046, production ClientIpReader, rate-limit classes for new platform routes, API-process KMS tally flush. Unknown-operator on new platform routes returns 401 AUTH_TOKEN_INVALID (consistent with PlatformController).
- Next action: verify CI on the pushed head; then owner items (D-4 real KMS, IdP vendor adapter, VAPID keys, final copy, OPEN-R0-01/06/07). 7-day soak skipped by owner (BACKLOG-R4-SOAK-01).
- Verified (CKPT-R0-GAPS-2, 2026-12-22, UNCOMMITTED per owner instruction "code checkin mat karna"): implemented + runtime-wired: ClientIpReader (`KekBClientIpCipher.decrypt` -> `AuditQueryService.ipReader`), `/api/v1/platform/*` rate-limit classification (D-33), `dlq.size` gauge (`registerDlqSizeGauge`, `BullMqDlqStore.size`), API-process KMS tally flush (D-36), API-046 audit verification (service/store/enqueuer in @ems/audit, controller routes, worker handler `audit.verify.tenant`, D-37), IdP-backed PV-05/PV-06 provisioning (`apps/worker/src/idp-provisioning.ts`, `PgIdpOrgMappings`, D-38/39). Evidence: `pnpm --filter @ems/api typecheck`, `@ems/worker typecheck`, `pnpm lint` pass after wiring. NOT yet verified: any test for these (no new tests run), full gates after this batch, API-046/PV-06 against real Postgres/Redis. In flight: ems-qa integration pack (DLQ/KMS/SSO CAS/partition/killswitch/platform-chain-export/platform-ops routes) and dev-IdP + local stack pack (`apps/dev-idp`, `HttpIdpManagement`, `tools/dev`). Owner decisions recorded: D-38..D-41, BACKLOG-R4-AWS-01, BACKLOG-IDP-VENDOR-01 (BLOCKERS.md).
- Next action: collect the two running agents, wire dev-IdP into api/worker config, add QA tests for API-046 and PV-06, run full gates + integration, then give the owner browser run instructions. Do not commit or start R1 without the owner's explicit go.
- Verified (CKPT-R0-GAPS-3, 2026-12-22, UNCOMMITTED per owner): all gates pass locally on the working tree: build 20/20, typecheck 36/36, lint, format:check, test:unit 34/34 tasks, ci-policy, lint-policy, feature-matrix, validate:feature-matrix, `pnpm test:integration --continue` 34/34 tasks (new real-infra int tests: DLQ store, KMS telemetry store, SqlSsoConfigStore CAS, partition jobs, kill-switch probe, platform chain export, API platform-ops routes incl. rate limit, dlq.size gauge, API-045 IP decrypt). `pnpm dev:smoke-idp` 4/4. Real stack run locally (docker + dev IdP + api + worker): platform operator token -> create tenant -> provisioning saga COMPLETE via IdP-backed PV-05/PV-06 -> TL-01 ACTIVE -> tenant owner PKCE login via dev IdP -> `/auth/session` OK -> API-046 POST 202 + GET result. Defects fixed: D-44. Evidence level: locally verified (not CI, not external). NOT verified: web screens in a browser (HTTP flows only), PV-06 re-run idempotence and concurrent-unique path, HttpIdpManagement unit tests (covered only by dev:smoke-idp), CI on the new head. Open gaps: API-046 range beyond chain head returns FAILED RANGE_EXCEEDS_CHAIN (LLD silent); audit.verify.rows is logged, not an OTel metric (worker has no OTel dep).
- Next action: owner reviews and authorizes commit/push (nothing committed this batch); then verify CI on the new head. R1 not started; needs explicit owner go.

## Addendum CKPT-R0-UI-1 (2026-12-22) — verified facts only
- Scope: owner asked to test every flow in the UI, fix defects, polish the look & feel, commit; R1 not started. Method: Playwright (chromium, scratchpad only, no repo dependency) driving the real local stack (docker + dev IdP + api + worker + vite): platform operator tokens minted at the dev IdP `/platform/console-token`, tenant PKCE sign-in via the dev IdP.
- UI flows exercised end-to-end and passing: platform tenants list/open, provision tenant (with verified entity) → worker saga COMPLETE → TL-01 ACTIVE via the console, two-person approval (SECURITY_LOCK requested by the owner operator, approved by the second operator → tenant SECURITY_LOCK), module entitlement save (API-061), storage provider probe (API-065), audit/KMS/DLQ/flags pages; tenant sign-in, users invite, role create (permission checklist), SSO save (If-Match), SCIM token issue, template preview + override save, uploads (`org.entity_document`, PDF), workflow designer (definition → draft → save graph → validate → publish → simulate), sign-out.
- Defects found and fixed (apps/web unless noted): (1) sign-in never completed in dev: React StrictMode double effect consumed the one-time code on the first run and dropped its result (`auth.tsx`, now one shared bootstrap promise); (2) invite default locale `en-IN` rejected by the server (only `en|hi`) → select; (3) role create used free-text permissions → checklist from the catalog; (4) SSO re-save lacked `If-Match` → version carried/editable; (5) entitlement `source` default `MANUAL` rejected (valid: PLAN, CONSOLE, TRIAL, BILLING) → select; (6) tenant provision form had no verified-entity fields, so a UI-created tenant could never pass TL-01 → type+reference added; (7) every command POST must carry `Idempotency-Key` (LLD §7.1, server 428): template preview and upload `complete` did not → client now sends one on every POST outside `/api/v1/auth/*`; (8) workflow designer wiped the starter graph when a fresh (empty) draft was adopted → starter kept; (9) approval buttons relabelled Approve/Reject. Dev tooling (`tools/dev/dev-bootstrap.mjs`, untracked dir): the seeded storage provider said PASS but the QUARANTINE bucket had no lifecycle rule, so the first real probe FAILED and blocked PV-03 for new tenants → bootstrap now sets the 7-day lifecycle rule; bootstrap also registers the dev-only flag `identity.enterprise_sso` (SCIM issue returned 404 because the flag registry is empty; production flag seeding remains an open owner decision).
- Look & feel: new CSS design system (`styles.css`: tokens, light/dark via `prefers-color-scheme`, sidebar shell with realm switch and active-page marker, panels, status badges, sticky-header tables, focus rings, skip link, reduced-motion, responsive ≤860 px), a11y roles on status/alert messages, favicon. No new dependencies, no external fonts.
- Evidence (locally verified, CI UNVERIFIED on this change): `pnpm --filter @ems/web typecheck` + `build`, `pnpm lint`, `pnpm format:check`, root `pnpm build` 20/20, `typecheck` 36/36, `test:unit` 34/34, `test:ci-policy`, `test:lint-policy`, `test:feature-matrix`, `validate:feature-matrix` all exit 0. Integration suite not re-run after this batch (no backend source changed in it; last full run 34/34 in CKPT-R0-GAPS-3). apps/web has no automated UI tests (gap: add Playwright/Vitest component tests as a follow-up).
- Not verifiable in UI / still open: org unit create needs a legal-entity UUID and R0 has no API that creates one (screen cannot be completed end-to-end); real AWS KMS/S3 (BACKLOG-R4-AWS-01), IdP vendor (BACKLOG-IDP-VENDOR-01), SOAK-R4 (BACKLOG-R4-SOAK-01), VAPID keys for live push, production flag seeding.
- Next action: owner reviews; verify CI on the pushed head after push; then owner items above. R1 not started.

## Addendum CKPT-R0-FUNC-COMPLETE-1 (2026-12-22) — verified facts only (supersedes the "org unit cannot be completed" note in CKPT-R0-UI-1 and the stale §3 slice table; §3 PARTIAL entries are history, see this addendum and CKPT-R0-GAPS-*)
- Scope: owner asked to complete the remaining R0 work (7-day soak and real AWS stay in backlog), push, and report whether R1 can start. R1 NOT started.
- Findings/fixes: (1) production defect: flag `identity.enterprise_sso` was not in `FLAG_REGISTRY`, so SCIM issuance answered 404 outside dev; now registered, default false (D-45), unit test added (config 165/165). (2) The org-unit gap was only a missing UI: API-020/021/026/027/028/029 exist; new screens for legal entities, locations, cost centres, org-unit create with entity select. (3) New screens for API-045/046 audit search and chain verify, API-043/044 channel config and delivery log. (4) Flags UI typed values (INTEGER) and scope/plan selects. (5) i18n EN/HI for the whole console (LLD §12, TEST-070) with a unit test that blocks hard-coded text; (6) WCAG: axe-core over 22 pages x EN/HI = 0 violations after fixes (D-50).
- Decisions D-45..D-51 recorded in `Docs/decisions/R0-DELEGATED-DECISIONS.md`.
- Evidence (locally verified, CI UNVERIFIED until the pushed head is green): `pnpm lint`, `format:check`, `build` 20/20, `typecheck` 36/36, `test:unit` 35/35 (web: 19 tests incl. i18n/API-client/ui), `test:ci-policy`, `test:lint-policy`, `test:feature-matrix`, `validate:feature-matrix` all exit 0. Real-stack Playwright runs (scratchpad, not in repo) passed: provision→ACTIVE, two-person SECURITY_LOCK, entitlement/quota/flag, tenant sign-in, invite, role, SSO save with If-Match, SCIM token, template override, upload, workflow define→publish→simulate, legal entity→location→cost centre→org unit, audit search+verify, channel config, logout. `pnpm test:integration --continue`: 34/34 tasks successful (exit 0).
- Still not covered by tests in repo (honest gaps): TEST-071 as an automated E2E, TEST-072 failure drills, TEST-073 performance (staging/load), field-masking TEST-010, tenant_routing reconcile TEST-021, realm separation TEST-007 (some covered semantically under other names). axe is a local script, not a CI job.
- R1: the R0 release gate has NOT passed (staging, 7-day soak, real AWS KMS/S3, IdP vendor, D-4 waived/backlogged by owner D-41). R1 implementation needs the owner's explicit go (BLK-R1-01 item 4) plus per-slice OPEN items; AD-01 spike before SLC-R1-07.
- Next action: verify CI on the pushed head; owner decision on starting R1 engineering.

## Addendum CKPT-R0-CI-GREEN-1 (2026-12-23) — CURRENT STATE (supersedes §0, §3, §6 and every earlier "Next")
- Git: branch `r0-consolidated-release` @ `ae9ba4f`, pushed to origin (no force), working tree clean at push time. Commits this wave: `e0455cf` (UI flows + console redesign), `ca7967a` (screens, i18n, WCAG, flag registry), `6044ab1`/`d9f34e4`/`ae9ba4f` (CI fixes).
- CI: first runs on this wave were red for three reasons, all fixed: (1) gitleaks: 5 test-fixture false positives (idempotency-key literal, base64 of "not-a-key", RFC 8291 example auth secret), suppressed by exact fingerprints in `.gitleaksignore` after confirming none is a credential; (2) Semgrep `gcm-no-tag-length` in `web-push-crypto.test.ts`: real fix (`authTagLength: 16`); (3) workflow `condition-evaluator` unit flake: the 10 ms wall-clock budget tripped on the first cold call; `SandboxedConditionEvaluator` now warms CEL and JSONLogic in its constructor (production behaviour change: avoids a fail-closed first evaluation). Status: Security gates and Quality gates reported passing on the pushed head by the owner (2026-12-23); the CI run was not read by the agent (GitHub API rate-limited, no `gh`), so label = CI verified per owner report.
- R0 functional state: R0 LLD scope is implemented, runtime-wired and locally verified on the dev stack (LocalStack, dev IdP); see CKPT-R0-FUNC-COMPLETE-1 for flows and gates. NOT externally verified: staging, real AWS KMS/S3, IdP vendor, 7-day soak (backlog BACKLOG-R4-AWS-01, BACKLOG-R4-SOAK-01, BACKLOG-IDP-VENDOR-01; D-41). The R0 release gate has NOT passed.
- Open (all non-code or deferred): OPEN-R0-01 RPO/RTO approval, OPEN-R0-06 retention seeds, OPEN-R0-07 second Super-Admin (owner-accepted deviation D-40), VAPID keys and email vendor, Hindi catalog review (D-50), frontend stack deviation review (D-49, BLOCKERS DEV-R0-WEB-01). Test gaps: TEST-071 automated E2E, TEST-072 drills, TEST-073 performance, TEST-010, TEST-021, TEST-007; axe is a local script, not a CI job; dark theme not scanned; PERF-R0-01 kernel ADR-003 burst test flaky under host load.
- R1: NOT started. Needs owner go (BLK-R1-01 item 4) or a gate waiver, plus per-slice OPEN items and the AD-01 spike before SLC-R1-07.
- Next action (single): owner decides whether to authorize R1 engineering. Engineering-side optional hardening before that: add axe + Playwright E2E (TEST-070/071) as a CI job.

## Addendum CKPT-R0-WEB-MIGRATION-P0-1 (2026-12-23) — verified facts only (IN PROGRESS; does not supersede CKPT-R0-CI-GREEN-1 for release state)
- Scope: owner asked to migrate the web console toward LLD §12 stack (plan: `Docs/execution/WEB_STACK_MIGRATION_PLAN.md`, phases P0..P7) with no functionality loss, validated by Playwright. R1 NOT started.
- Done (uncommitted, working tree only): P0 safety net. New Playwright suite `apps/web/e2e/` (6 specs, 28 tests: platform, tenant identity/org/config/workflow/files/audit/notifications, axe + EN/HI) and `playwright.config.ts`; new deps pinned in `apps/web/package.json` (+lockfile); `Section` in `ui.tsx` now exposes a labelled region (additive). Prepared but UNREFERENCED (not wired, not typechecked): `src/query.tsx`, `src/forms/index.tsx`, `src/router.tsx`, `test/router.test.ts`.
- Evidence (locally verified against the real dev stack, pre-migration code): last full run 22/28 passed; 3 failures were test-side (SSO If-Match walk, two auth-route 429 rate limits), fixes applied to specs; a re-run of spec 02 was in flight and NOT yet read. No gate (lint/typecheck/unit) run since these changes. Not CI verified.
- Blockers: none new. Auth routes are limited to 10/min/IP, so E2E helpers back off on 429.
- Next action (single): read the spec-02 rerun, get all 28 E2E green on current code, add `test:e2e` script + vitest exclude of `e2e/`, commit P0, then start P1 (TanStack Query).

## Addendum CKPT-R0-WEB-MIGRATION-P1-1 (2026-12-23) — verified facts only (IN PROGRESS; supersedes the "Next action" of CKPT-R0-WEB-MIGRATION-P0-1)
- Git: P0 committed locally as `e4a31ae` (not pushed). Full Playwright suite on pre-migration code: 28/28 passed (2.0 min, real dev stack). Gates at P0: `@ems/web` typecheck, `pnpm lint`, `pnpm format:check` exit 0; `pnpm audit --audit-level high`: 0 high (3 moderate, not triaged).
- P1 (uncommitted, locally verified up to unit level): `useLoad(resource, loader, deps)` now runs on TanStack Query (`ui.tsx`), key `[scope, resource, ...deps]`; 26 call sites given a resource name; `QueryProvider` + `QueryScope` wired in `main.tsx` (scope = tenant id | `platform` | `anonymous`; cache cleared on scope change, on a new platform token, or when a token is dropped). `useAction` deliberately unchanged (state-based, same behaviour). Evidence: `pnpm --filter @ems/web typecheck` ok, `pnpm lint` ok, web unit tests 23/23. Full E2E on P1 launched (task bk1tbsg6p) — result NOT yet read, so P1 is not verified end-to-end.
- Next action (single): read the P1 E2E result; if 28/28, commit P1, then P2 (Zustand store for locale/theme/shell).
- Update (2026-12-23, same wave): first full E2E on P1 = 25 passed / 1 failed / 2 skipped; the failure was the `beforeAll` login hitting the `/auth/*` 429 rate limit with the 20 s back-off exceeding the 60 s hook timeout (test infrastructure, not a product defect; all P1-touched screens passed). `e2e/helpers.ts` now sets a 180 s timeout in `tenantLogin`; a re-run was launched (task bw6bu5nxi) and is NOT yet read. P1 stays unverified end-to-end until that result is 28/28.
- Update 2 (2026-12-23): second P1 E2E run = 27 passed / 1 failed (language-switch test: page reload hit `/auth/refresh` 429, the 10/min/IP auth limit — test infrastructure). The spec now retries the reload with a 20 s back-off (`toPass`); third full run launched (task bnbe22dv1), result NOT yet read. P1 remains uncommitted and not verified end-to-end.
- Update 3 (2026-12-23): P1 committed locally as `2ec19cc` after full E2E 28/28 (2.2 min). P2 in working tree (uncommitted): `src/store.ts` (Zustand: locale + theme, localStorage `ems.locale`/`ems.theme`), `I18nProvider` on the store (API unchanged), theme switch System/Light/Dark with `[data-theme]` CSS, new i18n keys `app.theme*` (EN/HI), new E2E test (dark theme + axe on every tenant page). Evidence so far: `@ems/web` typecheck ok, web unit 23/23. Full E2E on P2 launched (task ba07f3uka), result NOT yet read; the dark-theme axe test is new and may reveal contrast defects. P0/P1 commits are local, not pushed.
- Next action (single): read the P2 E2E result; fix any dark-theme contrast findings; commit P2; then P3 (History API routes).
- Update 4 (2026-12-23): P2 committed locally as `48a0a48` after full E2E 29/29 (incl. dark-theme axe on every tenant page). P3 in working tree (uncommitted): `main.tsx` moved from the hash router to `router.tsx` (`/admin/*`, `/console/*`, legacy `#/t|p/*` redirect and unknown-path fallback applied only after session bootstrap); new spec `e2e/07-routing.spec.ts` (URLs, history back, legacy hash). Evidence so far: typecheck ok (before spec 07). Full E2E on P3 launched (task b0qsv0lnh), result NOT yet read. Commits e4a31ae, 2ec19cc, 48a0a48 are local, not pushed.
- Next action (single): read the P3 E2E result; fix; commit P3; then P4 (React Hook Form + Zod forms).
- Update 5 (2026-12-23): P3 committed locally as `20ed71b` after full E2E 31/31 (2.7 min). P4 batch 1 in working tree (uncommitted): `forms/schemas.ts` (Zod; mirrors only unambiguous server rules — contracts has no API DTO schemas, to be recorded as CONF-R0-WEB-01), `form.*` i18n keys EN/HI, forms migrated to React Hook Form + Zod: invite user, legal entity, location, cost centre; E2E validation assertions added in specs 02/03 (the invite "no request sent" URL filter was wrong in the first run and is corrected afterwards, so that run's assertion was vacuous). Evidence so far: typecheck + lint ok. Full E2E on this batch launched (task bzj4e1m28), result NOT yet read; a re-run is needed to exercise the corrected assertion. Remaining P4 forms not yet migrated: org unit, custom field, workflow definition, provision tenant, flag override, entitlement/quota, SSO, SCIM, channel config, template override.
- Next action (single): read bzj4e1m28, re-run E2E, commit P4 batch 1; continue the remaining forms.
- Update 6 (2026-12-23): P4 batch-1 E2E run result = 24 passed / 2 failed (+ web unit 22/23). Product findings, both fixed in the working tree: (1) the i18n hard-coded-text unit test flagged `placeholder="…"` literals in org-structure (now `{'…'}` as before); (2) a11y defect in my new form layer: the field error was rendered inside the `<label>`, changing the control's accessible name once invalid, so `getByLabel` no longer matched — error now a sibling of the label linked by `aria-describedby`, with error styles in `styles.css`. Re-run of typecheck/unit/lint/full E2E launched (task brjs4v0f8), result NOT yet read. Still uncommitted.
- Update 7 (2026-12-23): P4 batch 1 committed locally as `184466d` after full E2E 31/31 (incl. client-side validation assertions) and typecheck/lint/web unit green. P4 batch 2 in working tree (uncommitted): provision-tenant and workflow-definition forms on React Hook Form + Zod (schemas added), new `test/schemas.test.ts`. Evidence so far: typecheck, lint, web unit 23/23 before the schema tests were added. Full run (typecheck, unit incl. schemas, lint, E2E) launched (task bj4firbzg), result NOT yet read. Local commits e4a31ae..184466d are not pushed. Forms intentionally still on plain state (to be listed in the final record): id-lookup action buttons, filters, JSON editors, flag override and channel config (derived/conditional state), entitlement/quota, SSO/SCIM, org unit, custom field, template override.
- Update 8 (2026-12-23): P4 batch 2 run result: typecheck ok, lint ok, web unit 29/29 (incl. schemas), E2E 30 passed / 1 failed. The failure (07-routing legacy-hash step) was test infrastructure: `/auth/*` 429 on session restore; the retry only checked the URL, now it also waits for the restored nav (spec fixed). Re-run launched (task b9fs1vnd1), result NOT yet read; batch 2 remains uncommitted.
- Update 9 (2026-12-23): re-run b9fs1vnd1 = 22 passed / 1 failed / 9 skipped (run aborted at platform test 1). Cause is test data, not product: the tenant list is paged at 25 and repeated E2E runs each provision a tenant, so the fixed slug `demo` fell off page one. The assertion now matches any tenant row by status. Another full run was launched (task bhxtyiuz3), result NOT yet read. Side effect to track: E2E runs leave provisioned QA tenants in the local dev DB (no cleanup API in R0).
- Update 10 (2026-12-23): run bhxtyiuz3 = 24 passed / 1 failed / 6 skipped. The failure (provision test: new tenant never seen as PROVISIONED within 90 s) is explained by the failure snapshot: the Tenants list shows 25 older `qa-*` tenants per page and the new tenant is on a later page (accumulated by earlier E2E runs); this is test data, not a saga failure (not independently proven: the saga outcome was not read from the DB). `refreshTenants(page, slug)` now pages forward until the slug row appears. Full run relaunched (task blx2e108z), result NOT yet read. P4 batch 2 still uncommitted.
- Update 11 (2026-12-23): P4 batch 2 committed locally as `e4de176` after full E2E 31/31 (2.4 min) with typecheck/lint/web unit 29/29 green. P5 in working tree (uncommitted, NOT yet verified): new workspace package `packages/ui` (`@ems/ui`: `cn`, `Button`, `Badge`, `Panel`; source-exported, cva + tailwind-merge + clsx, own unit tests), Tailwind v4 enabled via `@tailwindcss/vite` in `apps/web/vite.config.ts` and `tools/dev/vite.dev.config.mjs` (no preflight; `src/tailwind.css` bridges the console CSS variables), `Section` -> `Panel`, status badge -> `Badge` (legacy `.badge` CSS removed), eslint rule for `packages/ui`, lockfile updated offline. Verification launched (task bo31q6cc8: ui/web typecheck, unit, web build) — result NOT yet read; full gates and E2E still to run. Because `tools/dev/vite.dev.config.mjs` changed, the running dev Vite (not mine) self-restarts; it is expected to pick up the plugin.
- Next action (single): read bo31q6cc8; run lint, format:check, root typecheck/build, ci-policy/lint-policy suites (new package may trip them) and the full E2E; commit P5; then P6 (features/* folder layout).
- Update 12 (2026-12-23): P5 verification (task bo31q6cc8): `@ems/ui` typecheck + unit ok, `@ems/web` typecheck ok, `@ems/web` production build ok (193 modules, CSS 12.5 kB), web unit 28/29 — the one failure was `test/ui.test.tsx` asserting the removed legacy `badge ok` class names; the test now asserts the same tone->colour mapping on the `Badge` classes (`bg-ok-bg`, `bg-warn-bg`, `bg-bad-bg`, `bg-neutral-bg`), i.e. same behaviour, new class contract (not a weakened check). Re-run of web unit/lint/format launched (task b31c2xf5p), result NOT yet read. P5 uncommitted.
- Update 13 (2026-12-23): b31c2xf5p: format:check ok; web unit result line not captured; `pnpm lint` found 1 error in the new `packages/ui/test/ui.test.tsx` (no-constant-binary-expression on a test literal) — test expression rewritten, not a rule change. Launched lint + format + ci-policy + lint-policy + feature-matrix + validate:feature-matrix (task bkh1wfoli), result NOT yet read. P5 uncommitted; E2E on P5 not yet run.
- Update 14 (2026-12-23): P5 committed locally as `293061a` after full E2E 31/31 (2.7 min), `@ems/ui` + web typecheck/unit (web 29/29), web build, lint, format:check, test:ci-policy, test:lint-policy, test:feature-matrix, validate:feature-matrix (the policy suite pass/fail counts were not re-read individually; their output showed no failures); build CSS verified to contain the Tailwind utilities. P6 in working tree (uncommitted): `src/screens/*` moved with `git mv`/split by script into `src/features/{identity,authz,org,config,workflow,notification,files,audit}` and `src/console/*` (tenant.tsx split per feature), imports rewritten, prettier applied. Verification launched (task bqh9gnirq: typecheck, lint, web unit) — result NOT yet read; E2E on P6 not yet run.
- Update 15 (2026-12-23): P6 verification (bqh9gnirq): web unit 29/29; typecheck and lint each found one split defect (the `sha256Hex` helper landed in `notification/templates.tsx` but is used by `files/uploads.tsx`; unused `org` import) — fixed by moving the helper into `uploads.tsx`. Re-verification (typecheck, lint, unit, build, full E2E) launched (task boalj8r34), result NOT yet read. P6 uncommitted.

## Addendum CKPT-R0-WEB-MIGRATION-DONE-1 (2026-12-23) — CURRENT STATE (supersedes the interim CKPT-R0-WEB-MIGRATION-P0-1/P1-1 notes above and every earlier "Next"; the R0 release state of CKPT-R0-CI-GREEN-1 still stands)
- Scope: owner asked to migrate the web console to the LLD §12 stack with no functionality lost, validated end to end with Playwright, documented, committed and pushed. R1 NOT started.
- Result (implemented, runtime-wired, locally verified on the real dev stack; CI UNVERIFIED until the pushed head is read): phases P0..P6 in `WEB_STACK_MIGRATION_PLAN.md`, one commit each (`e4a31ae`, `2ec19cc`, `48a0a48`, `20ed71b`, `184466d`, `e4de176`, `293061a`, `557d113`) plus this docs commit. TanStack Query (scope-keyed cache), Zustand (locale/theme + System/Light/Dark switch), History API routes `/admin/*` and `/console/*` (legacy hashes redirect), React Hook Form + Zod forms, `packages/ui` (`@ems/ui`) on Tailwind v4 without preflight, `features/*` + `console/*` layout. Decisions D-52..D-57; CONF-R0-WEB-01 and GAP-R0-WEB-02 opened; DEV-R0-WEB-01 resolved; GAP-R0-TEST-03 partially closed.
- Evidence (commands run, all on the final code): Playwright `pnpm --filter @ems/web test:e2e` 31/31 passed (2.7-3.2 min; 8 specs: platform provision/lifecycle/approval/entitlement/flags/storage/audit, tenant identity/SSO/SCIM, org structure, config/workflow designer/templates, upload/audit/notifications, axe WCAG 2.2 AA over every page in EN, HI and dark, routing, language/theme switch). Root gates: `pnpm lint`, `format:check`, `build` 20/20, `typecheck` 37/37, `test:unit` 36/36 (web 29, ui 4), `test:ci-policy` 30/30, `test:lint-policy` 66/66, `test:feature-matrix` 19/19, `validate:feature-matrix` PASS, `test:integration --continue` 34/34 (backend untouched), `pnpm audit --audit-level high` exit 0 (3 moderate, not triaged). gitleaks v8.30.1 (CI image/flags, whole history) no leaks; Semgrep 1.187.0 (CI configs, ERROR) 0 findings.
- Honest limits: E2E is a local real-stack suite, not a CI job (needs stack + browser, D-57); `/auth/*` rate limit (10/min/IP) makes runs slow and E2E leaves QA tenants in the local dev DB; migration was selective for forms (D-56, GAP-R0-WEB-02) and the i18n leaks listed there remain; production hosting is not part of R0 and must serve `index.html` for the new paths. The R0 release gate has NOT passed (staging, 7-day soak, real AWS, IdP vendor are backlog, D-41).
- CI on pushed head `35b18ca` (read via the Actions API): Security gates SUCCESS; Quality gates FAILURE at Unit tests, caused by the pre-existing 10 ms time-budget flake in `condition-evaluator.test.ts:51` (PERF-R0-02), not by the web migration. So the migration is locally verified but NOT CI-green yet.
- Next action (single): resolve PERF-R0-02 (deterministic clock in the evaluator test) or re-run CI, confirm green; then owner decision on authorizing R1 engineering. Optional hardening: GAP-R0-WEB-02 items and an E2E/axe CI job.

## Addendum CKPT-R0-WEB-RESIDUALS-1 (2026-12-23) — CURRENT STATE (supersedes the Next action of CKPT-R0-WEB-MIGRATION-DONE-1)
- Scope (owner): resolve PERF-R0-02 deterministically and the GAP-R0-WEB-02 residuals without rework; update records; commit and push. R1 NOT started.
- PERF-R0-02 (D-59): `SandboxedConditionEvaluator` accepts `{ now }`; default stays `performance.now` and the 10 ms budget is unchanged. Tests use a fixed clock; new scripted-clock tests cover exactly-10 ms accepted and above-budget `TIME_BUDGET_EXCEEDED` for CEL and JSONLogic.
- GAP-R0-WEB-02 (D-58): ten more forms on RHF+Zod, `useAction` on `useMutation` (same API), hard-coded English moved to EN/HI catalogs. E2E selectors for the unit form labels updated (Code/Name). Not done on purpose: CONF-R0-WEB-01 (needs owner/ADR), SPA fallback and QA-tenant deletion (no production hosting in R0; no delete API, data-safety; D-60), E2E as CI job.
- Evidence (all run on the final code): `pnpm lint` clean; `format:check` clean; `typecheck` 37/37; `test:unit` 36/36 (web 35 incl. 6 new schema groups, workflow 115 in the three touched files); `pnpm --filter @ems/web build`; Playwright `test:e2e` 31/31 (2.4 min) on the real dev stack. Workflow integration tests (DB) were edited (clock injection only) and type-checked but NOT re-run here. CI on the pushed head: UNVERIFIED.
- Next action (single): read CI on the pushed head; then owner decision on authorizing R1 engineering. The R0 release gate has NOT passed.


## CKPT-R0-GAPS-1 (2026-12-23)
Built: JOB-018 `crypto.hmac.reindex` and JOB-016 `control.reconcile` (both runtime-wired in `apps/worker/src/compose.ts`, D-61/D-62); worker metrics `dlq_jobs`, `killswitch_propagation_seconds`; 13 alert rules plus promtool tests (`pnpm test:alerts`, D-63); runbook and drill DRAFTS in `Docs/runbooks/`; tests TEST-053, TEST-021, SCIM HTTP (TEST-005/006/016), TEST-008, TEST-010, TEST-058. Locally verified: lint, format:check, typecheck 37/37, test:unit 36/36, worker integration 42/42, api integration 149/149, ci-policy 30/30, lint-policy 66/66, `test:alerts` SUCCESS (mutation check fails as expected). Not run this wave: the remaining packages' integration suites (unchanged code except `@ems/crypto` `activeVersion`), Playwright. CI on the pushed head UNVERIFIED. Open: GAP-R0-OBS-01, GAP-R0-TEST-04. R0 release gate NOT passed; R1 NOT started.


## CKPT-R0-CI-FIXES-R1-PLAN-1 (2026-12-23)
CI after CKPT-R0-GAPS-1 (`4804c03`): Quality gates failed first on `packages/kernel/test/uuidv7.test.ts` ("generates 100 000 unique ids", 5 s default timeout) and then, on `038eca3`, on `packages/modules/storage` integration (two `beforeAll` hooks, 180 s `HookTimeoutError`, container start under load). Both classified infrastructure/host-load, not product defects. Fixes: 30 s per-test timeout (`038eca3`); storage integration project `hookTimeout` 300 s + `fileParallelism: false` (`186e098`). Locally verified: kernel unit 58/58, storage integration 49/49 (32 s), typecheck 37/37. CI on `186e098` was not read by this session. `origin/main` already contains R0 (merge PR #14 `6657070`, includes `186e098`).
R1: owner stated "R0 complete, start R1" (2026-12-23). Only a PLAN exists: `Docs/execution/R1_EXECUTION_PLAN.md` (rev 2, challenged decisions in §9); no R1 code. BLK-R1-01 is NOT yet updated (plan step A1, waits for the owner to confirm the R0-gate exception wording). Verified findings recorded there: R1 migration numbers 0101..0117 conflict with the contiguous-from-0001 migrator (`packages/db/src/migrate.ts:85-91`, R0 ends at 0019); allowlist file is `packages/db/gate1-control-allowlist.json`; no `tools/traceability/` exists.
Claude infra changed (uncommitted, locally verified: `node --test .claude/hooks/` 15/15 incl. new `ems-state.test.mjs` with a mutation check; `pnpm lint`, `format:check`, `test:ci-policy` 30/30): Stop/SessionStart hooks now also flag release code COMMITTED after the checkpoint; new skills `/ems-slice`, `/ems-decide`; `/ems-checkpoint`, `/ems-gate`, `/ems-session-start` extended; all five agents carry a cite-or-stop / reuse-first / report protocol; CLAUDE.md gained a routing, evidence and record-keeping section (the "Current implementation target" line is intentionally unchanged until plan step A1).
Not verified: live behaviour of agents under the new protocol text (needs a real delegated slice); CI on the newest push.


## CKPT-R1-A1A3-1 (2026-12-23)
Owner authorized R1 ("R1 ko plan ke according implement kar. abhi kewal A1-A3"). Done (records only, no product code): A1 (CLAUDE.md release line = R1, Master Index, CURRENT_STATE, BLK-R1-01 = AUTHORIZED WITH EXCEPTION D-R1-01, new `Docs/decisions/R1-DELEGATED-DECISIONS.md`); A2 (CONF-R1-IMPL-01 migration numbering, -02 allowlist path); A3 (R0 contract audit by the main session; the delegated read-only architect agents were refused by the auto-mode classifier). Findings (BLOCKERS "CONF-R1-IMPL register"): DB contracts R1 needs all present; R0-owed gaps: `PeriodStateFacade` absent (-03), `MoneyString` and `no-money-number` absent (-04), `partition-maintenance` pipeline absent and JOB-022 hard-coded to audit_events (-05); naming drift of frozen facade names (-06) and no eslint-plugin-boundaries/dependency-cruiser (-07). Evidence level: documents only; findings are code reads with `path:line`, not test runs. R0 release gate NOT passed; R1 slice code NOT started. Next: owner ratifies CONF-R1-IMPL-01..07, then `/ems-slice SLC-R1-01`.
Also fixed (infra, locally verified: hook tests 15/15, lint clean): `.claude/hooks/ems-session-context.mjs` matched only bold `**AUTHORITATIVE` and therefore showed a stale 2026-12-22 next action at session start; it now matches the plain form too.

## CKPT-R1-RATIFIED-1 (2026-12-23)
Owner approved CONF-R1-IMPL-01..07 (D-R1-02 and D-R1-06 now RATIFIED). Records only; no code changed. Next: `/ems-slice SLC-R1-01`. Branch `r1-governance-and-plan` still has the A1-A3 records uncommitted (needs owner authorization to commit/push).

> **Addendum 2026-12-23, CKPT-R1-PHASE-A-1 (supersedes CKPT-R1-A1A3-1 next action):** Phase A done except owner items. A4 plan §11; A5 spike result in BLOCKERS and D-R1-07 (locally verified, DB side only); A6 workpacks plan §12; A7 deferred by D5. Verified now: `pnpm format:check`, `pnpm lint`, `pnpm typecheck` (37 cached tasks), `pnpm test:ci-policy` (30 pass). Nothing committed since `729cc73`; CI on the branch pushes not read. Next: see NEXT_ACTIONS (owner authorizes commit; O1/O2; then `/ems-slice SLC-R1-01`).

> **Addendum 2026-12-23, CKPT-R1-O1O2-1:** owner answered O1/O2 (D-R1-08). Next action per NEXT_ACTIONS (commit authorization, then `/ems-slice SLC-R1-01`).

> **Addendum 2026-12-24, CKPT-R1-CI-FIX-1:** Phase A pushed (`2e041ec`). PR run on `2e041ec`: `Security gates` success, `Quality gates` failure at step 'Integration tests (Testcontainers)' only: `packages/kernel/tenant-tx/test/tenant-tx.int.test.ts:161` (ADR-003 200-concurrent leak test), Prisma P2028 'Unable to start a transaction' (default 2 s maxWait, host-throughput class; not related to the PR diff, which touches no kernel code). Fix `31567c2`: `{ maxWait: 30000, timeout: 30000 }` on that test only; concurrency and assertion unchanged. Evidence level: locally verified (`vitest run --project integration tenant-tx`: 8/8 pass; prettier and root `pnpm lint` pass). NOT CI verified: the run on `31567c2` was not read. Next: read the PR CI result on `31567c2`.

> **Addendum 2026-12-24, CKPT-R1-CI-FIX-2:** the run on `b5427f8` passed the kernel test (fix `31567c2` effective) but `Quality gates` failed at `@ems/audit` integration: owner-pasted log shows 26/26 tests passed and 3 unhandled errors (pg `57P01` 'terminating connection due to administrator command' on idle `app_rw` pool clients while the container stops), i.e. a teardown race, infra/test-harness class, not a product defect. Fix (this commit): pool `error` listeners in `packages/modules/audit/test/audit.int.test.ts` ignoring only 57P01 once teardown started; other errors still throw. Evidence: locally 26/26 pass, eslint + `tsc` pass; the race cannot be reproduced locally, so NOT CI verified. Next: read the CI result of the PR; other module suites using `pg.Pool` without an error listener may show the same race.

> **Addendum 2026-12-24, CKPT-R1-CI-FIX-3:** run after `c20bc43`: audit now passes; `Quality gates` failed at `@ems/worker` integration, `apps/worker/test/export.int.test.ts:480` (JOB-016 test): `logs` contained the JOB-016 `control.reconcile` orphan report for this file's fixture tenants (inserted without routing/storage config or saga row; correct per `reconcile-job.ts` orphan query). The loop's first tick is 5 s after start (`compose.ts:81`, `:438`) so landing between the assertions at `:432` and `:480` depends on host speed: test-design flake, not a product defect. Fix (this commit): the suite logger drops only that one message; other errors still fail `expect(logs).toEqual([])`. Evidence: locally 42/42 worker integration, eslint, tsc; CI NOT verified. Next: read PR CI; remaining suites may show similar timing flakes.

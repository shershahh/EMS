# EMS — Execution Checkpoint (resume here)

Single short entry point for a new session. Detail and history live in the files linked below; this
file is overwritten at each checkpoint (git history keeps the old versions). Last updated
**2026-12-11, CKPT-R0-S10-C3**.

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

## 3. R0 slice status (R0 LLD §17)

| Slice | Status | Evidence / what is left |
|---|---|---|
| S00 Foundation | DONE except vendor-gated | secret-store wiring, TEST-060, exporter, base dashboards ← D-3 / OPEN-R0-03 |
| S01 Kernel & roles | PARTIAL | TEST-022 BLOCKED (response crypto purpose + hashed headers, S05 decisions); TEST-023 mechanism-only |
| S02 Control plane | PARTIAL | C1 0003 + C2a TenantGuard/kill-switch done; transitions/approvals/platform audit ← PA-1, genesis, A1, d6; staging ← D-4 |
| S03 Eventing | PARTIAL | C1 0004 + IdempotencyStore done; C2a/C2b ← O1–O8, D-3 |
| S04 Audit | PARTIAL | C1 0005 done; C2 AuditFacade ← AUDIT-B key (PV-02), A1; C3 chainer ← A1; export ← S10, OPEN-R0-06 |
| S05 Crypto | PARTIAL | C1 0006 + CryptoFacade done (CI-verified); blind index ← normalize(); TEST-054 ← data dictionary; PV-01/02 ← S02 saga |
| S06 Config & entitlements | PARTIAL | C1 0007 DONE (CI-verified); C2 services BLOCKED (E1–E3, Q1, CF1, O1/O7, S04-C2, S07) |
| S07 Identity | PARTIAL | C1 0008 DONE (CI-verified); IdP adapter, sessions, SCIM, PV-05/06, API-001..013/055 ← OPEN-R0-02, PA-1, S06-C2, S03-C2 |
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

## 4. Last completed task — CKPT-R0-S10-C3 (2026-12-11)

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

## 6. Next exact task

1. **Owner:** authorize pushing `b43e53d` and the CKPT-R0-S10-C3 docs commit, then verify PR #13 CI.
   Ratify CONF-IMPL-R0-07/08/09/10 and the LocalStack-for-MinIO test deviation. Decide SOAK-R4 (new),
   W1, U1, N1, E1–E3, Q1, CF1, I1, PA-1, genesis, A1, O1–O8, d6, D-3, D-4, OPEN-R0-02/03.
2. **Engineering:** no further R0 component is independently eligible (all §5 items done or blocked on
   item 1). The day a decision lands, resume the slice it unblocks: O1–O8 + D-3 → S03-C2 (then S04-C2,
   JOB-010/013); OPEN-R0-02 → S07 adapter (then S08/S09 facades); W1 → TEST-035; U1/N1 → seeds.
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

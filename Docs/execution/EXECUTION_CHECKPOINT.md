# EMS — Execution Checkpoint (resume here)

Single short entry point for a new session. Detail and history live in the files linked below; this
file is overwritten at each checkpoint (git history keeps the old versions). Last updated
**2026-12-10, CKPT-R0-S12-C1**.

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
- Pushed 2026-12-10 with owner authorization (fast-forward `5bba8d8..5d876b3`, pre-push checks:
  clean tree, gitleaks 0 leaks / 39 commits, Semgrep 0 findings, `pnpm audit` 0 high). Remote head
  verified `5d876b3`. **CI-VERIFIED:** PR #13 run 48501455268 on `5d876b3` — `Quality gates` +
  `Security gates` SUCCESS (GitHub Actions API) ⇒ S06-C1 `f446e2e` and S07-C1 `c3007bb` CI-verified.
- **Local commits NOT pushed:** `2463317` (S08-C1), `03a2f29` (S09-C1), `b7f2f22` (docs), `a6aa0ca`
  (S10-C1), `497b7ed` (S11-C1), `96dc5cf` (S12-C1) and the CKPT-R0-S12-C1 docs commit — the owner
  authorized pushing only the four commits up to `5d876b3`; these need a new push authorization.
  Pre-push checks run 2026-12-10 on the S08/S09 commits: gitleaks 0 leaks (42 commits), Semgrep 0
  findings, `pnpm audit` 0 high (4 moderate). CI for them: UNVERIFIED.
- `gh` is not installed: CI via `https://api.github.com/repos/shershahh/EMS/actions/runs?branch=r0-consolidated-release`.
- Resume: `git status && git log --oneline -3 && pnpm install && pnpm test:unit && pnpm test:integration --force`
  (turbo `--force`). Docker Desktop must be running (Testcontainers; LocalStack for crypto).

## 3. R0 slice status (R0 LLD §17)

| Slice | Status | Evidence / what is left |
|---|---|---|
| S00 Foundation | DONE except vendor-gated | secret-store wiring, TEST-060, exporter, base dashboards ← D-3 / OPEN-R0-03 |
| S01 Kernel & roles | PARTIAL | TEST-022 BLOCKED (response crypto purpose + hashed headers, S05 decisions); TEST-023 mechanism-only |
| S02 Control plane | PARTIAL | C1 0003 + C2a TenantGuard/kill-switch done; transitions/approvals/platform audit ← PA-1, genesis, A1, d6; staging ← D-4 |
| S03 Eventing | PARTIAL | C1 0004 + IdempotencyStore done; C2a/C2b ← O1–O8, D-3 |
| S04 Audit | PARTIAL | C1 0005 done; C2 AuditFacade ← AUDIT-B key (PV-02), A1; C3 chainer ← A1; export ← S10, OPEN-R0-06 |
| S05 Crypto | PARTIAL | C1 0006 + CryptoFacade done (CI-verified); blind index ← normalize(); TEST-054 ← data dictionary; PV-01/02 ← S02 saga |
| S06 Config & entitlements | PARTIAL | C1 0007 DONE (`f446e2e`, CI-verified); C2 services BLOCKED — see §5 |
| S07 Identity | PARTIAL | C1 0008 DONE (`c3007bb`, CI-verified); IdP adapter, sessions, SCIM, PV-05/06, API-001..013/055 ← OPEN-R0-02 (IdP vendor), S02 saga (PA-1), S06-C2, S03-C2 (EVT-005..007); not yet gated in detail |
| S08 AuthZ | PARTIAL | **C1 0009 DONE locally (`2463317`)**; AuthorizationFacade, guards, field policy, PV-04, API-014..019, EVT-008, JOB-024 ← S07 (JWT/OPEN-R0-02), O1/O7, S04-C2 audit; not gated in detail |
| S09 Org | PARTIAL | **C1 0010 DONE locally (`03a2f29`)**; OrgFacade/hierarchy, API-020..028, EVT-009..012 ← S08 authz, O1/O4/O7 (EVT-009/011/012 change enums), S04-C2; not gated in detail |
| S10 Storage | PARTIAL | **C1 0011 DONE locally (`a6aa0ca`)**; seed BLOCKED (U1); C2 port + adapters + router PARTIALLY IMPLEMENTABLE (next); probe persistence/audit ← PA-1; credentials ← OPEN-R0-03/D-3; upload pipeline ← U1, S03-C2b, O1–O8, S04-C2, S07 |
| S11 Notifications | PARTIAL | **C1 0012 DONE locally (`497b7ed`)**; seed BLOCKED (N1); NotificationFacade/dispatcher ← N1, S03-C2b (JOB-013/014), email/push vendor (OPEN-R0-03); not gated in detail |
| S12 Workflow | PARTIAL | **C1 0013 DONE locally (`96dc5cf`)**; validator/runtime/resolver/timers ← S08 authz, S09 OrgFacade, S11, S03-C2 (EVT-014..018), S04-C2; not gated in detail |
| S13 Release verification | NOT STARTED | needs S00–S12 + staging (D-4) + 7-day SLO soak |

**R0 RELEASE GATE: NOT PASSED.** Missing: S00–S13 completion, staging deployment (D-4), Gates
1/2/3/4/10/12/13 green, 7 consecutive soak days, OPEN-R0-01 (RPO/RTO), OPEN-R0-07 (second Super-Admin).

## 4. Last completed tasks — CKPT-R0-S10-C1 + S11-C1 + S12-C1 (2026-12-10)

- **S10-C1** `a6aa0ca`: migration 0011 (DB-016 storage_providers, DB-017 tenant_storage_configs
  [control], DB-042 storage_objects [app]), LLD lines 1119–1154 and 1697–1728 verbatim (parity diff 0).
  Gate 1 allowlist +2. No seed (providers = deployment job §6.5; configs = PV-03; purposes = U1).
  `storage-tables.int.test.ts` 19 tests: control grant matrix + injection mutation, runtime-role
  matrix, `r0_single_provider` CHECK, app RLS, cross-tenant isolation, composite `created_by` FK,
  lifecycle CHECKs, indexes. Mutation: removing `r0_single_provider` and FORCE RLS → 2 failures.
- **S11-C1** `497b7ed`: migration 0012 (DB-043..046), LLD lines 1730–1789 verbatim. No seed (N1).
  `notification-tables.int.test.ts` 32 tests incl. DELETE-on-notifications-only grant, composite
  FKs to user_accounts, per-channel dedupe UNIQUE. Mutation: dedupe UNIQUE + FORCE RLS → 2 failures.
- **S12-C1** `96dc5cf`: migration 0013 (DB-047..053 + `app.workflow_version_freeze()`), LLD lines
  1791–1928 verbatim. `workflow-tables.int.test.ts` 55 tests incl. 10 composite FKs, published-version
  freeze (app_rw and owner), one-published / one-open partial UNIQUE, append-only timeline (owner
  stopped by `reject_mutation()` inside a tenant context). Mutation: freeze trigger + one-published
  index + FORCE RLS → 3 failures. All mutated files restored byte-identical (sha256).
- Gates (local, final tree): format:check, lint, test:ci-policy, test:lint-policy, feature-matrix,
  validate, typecheck, build, unit all PASS; integration --force db 393, api 26, kernel 23,
  control-plane 8, crypto 8. ADR-003 burst refusals [886,198,0] then [346,0] (DEFER-PERF-01).

## 4-prev. CKPT-R0-S08-C1 + CKPT-R0-S09-C1 (2026-12-10)

- **S08-C1** `2463317`: migration 0009 (DB-028 roles, -029 role_permissions, -030 role_assignments,
  -011 scim_group_mappings), each block byte-copied (per-block parity diff 0) and ordered by dependency
  because the LLD prints DB-011 before `app.roles` while its FK comment says roles come first. No seed
  (system-role copies = PV-04). `authz-tables.int.test.ts` 33 tests incl. SoD no-self-grant CHECK,
  composite FKs to the same tenant's role, effective-dated EXCLUDE. Mutation: removing the SoD CHECK
  and FORCE RLS → 2 failures; restored byte-identical. 0008 suite pinned to target 8.
- **S09-C1** `03a2f29`: migration 0010 (DB-031..035), LLD lines 1400–1484 verbatim (diff 0).
  `org-tables.int.test.ts` 43 tests incl. composite FKs (legal entity, head person, parent unit),
  PAN/GSTIN formats, self-parent CHECK, parent EXCLUDE + as-of-date re-parenting. Mutation: removing
  the EXCLUDE and self-parent CHECK → failure; restored byte-identical. 0009 suite pinned to target 9.
  Hierarchy cycles are OrgFacade logic, not DDL.
- Gates (local, final tree): format:check, lint, test:ci-policy, test:lint-policy, feature-matrix,
  validate, typecheck, build, unit all PASS; integration --force db 287, api 26, kernel 23,
  control-plane 8, crypto 8. ADR-003 burst refusals [314,0] (PERF-R0-01, host-load; 0 statement errors).

## 5. S06 remaining components — eligibility (2026-12-10)

| Component | Status | Reason (decision ID) |
|---|---|---|
| EntitlementFacade.isEnabled + bitmap `t:{tid}:ent` | BLOCKED | E1: §10 says value = "bitmap + version"; EVT-003 carries a tenant-level `version` but no DDL column holds one (only per-row `version`) — source and encoding unspecified. E2: §10 "if both fail → deny paid modules" — no paid/free classification exists (`ref.modules` has none). E3: `valid_until` evaluation vs a cached bitmap with TTL "none". |
| Bitmap rebuild on change | BLOCKED | EVT-003 outbox/inbox ← S03-C2a O1/O7 |
| QuotaService.consume / check | BLOCKED | Q1: limit lives in `control.tenant_quotas` (no app_rw grant) but `consume(tx, …)` runs inside the caller's TenantTx — read path unspecified; missing-limit semantics unspecified. Alerts = EVT-004 ← O1/O2/O7 |
| ConfigFacade.resolve | BLOCKED | org tables now exist (0010, 2026-12-10), but L0 namespace schemas: none defined in R0; L1 ceiling ← EntitlementFacade (E1–E3); writes: EVT-013 ← O1/O7, audit ← S04-C2; re-gate once E1–E3 are decided |
| CustomFieldFacade.definitions (read) | ELIGIBLE but low value alone | trivial read; no consumer until R1 |
| CustomFieldFacade.validate | BLOCKED | CF1: "regex (RE2 subset)" engine/dependency not selected |
| Custom-field publish / API-032 | BLOCKED | EVT-021 in the same tx ← O1/O7; audit ← S04-C2; JWT route ← S07 |
| API-029..031, 061..063 | BLOCKED | routes need PJWT/JWT (S07, OPEN-R0-02) and the services above |

## 6. Next exact task

1. **Owner:** authorize the push of `2463317`..HEAD (S08-C1, S09-C1, S10-C1, S11-C1, S12-C1 + two docs
   commits), then verify PR #13 CI. Decide U1, N1 (new) plus E1–E3, Q1, CF1, I1, PA-1, genesis, A1,
   O1–O8, d6, D-3, D-4, OPEN-R0-02.
2. **Engineering:** S10-C2 eligibility gate + partial implementation — `IStorageProvider` exactly as
   [BP] §3.4.2 p25 (read the Blueprint page first), `@aws-sdk/client-s3` adapters (CF-R2, S3
   ap-south-1, MinIO dev), key layout, `StorageRouterService.forTenant` (cache 30 s, fallback null),
   tested against a MinIO Testcontainer (R0 LLD §5.4.10). Isolate: probe persistence + platform audit
   (PA-1), credential resolution (OPEN-R0-03 / D-3), upload pipeline (U1, S03-C2b, O1–O8, S04-C2,
   S07). Then the same gate for S11-C2 and S12-C2 (workflow graph validator §11.1 is pure logic and
   may be eligible).
3. Deferred observations DEFER-S08-01, DEFER-S09-01, DEFER-PERF-01, DEFER-S11-01 (BLOCKERS register)
   stay OPEN until all eligible R0 work is done.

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

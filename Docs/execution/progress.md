# EMS — Execution Ledger (chronological)

Status vocabulary: PLANNED · IN_PROGRESS · PARTIALLY_COMPLETE · BLOCKED · VERIFIED · COMPLETE.

Each entry below is a snapshot as of its own checkpoint and is kept as written. Current status lives in the **Releases** table at the end and in `../architecture/CURRENT_STATE.md`.

## Phase 0 — Master Blueprint Architecture Readiness Audit

| Field | Value |
|---|---|
| Status | COMPLETE |
| Start | 2026-12-01 |
| Completion | 2026-12-01 |
| Output | `Docs/quality/EMS_Phase0_Readiness_Audit.md` |
| Completed sections | A Blueprint Understanding · B Release Inventory · C Traceability Baseline · D Dependency & Critical Path · E Architecture Inventory · F Contradictions & Gaps · G Propagating Risks · H Verdict · I Generation Order · J Missing Contract Categories |
| Validation performed | §14 row parse 221/221; §8.3 vs §14 release check (0 mismatches); dependency dangling/cycle/priority/release/band checks (0 violations); §12.2 rule 8 check (1 ambiguity → CONF-R5-01) |
| Requirements allocated | REQ-R0-001..014, REQ-R1-001..051, REQ-R2a-001..038, REQ-R2b-001..030, REQ-R3-001..033, REQ-R4-001..041, REQ-R5-001..014 |
| Conflicts | CONF-R0-01..18, CONF-R1-01..02, CONF-R5-01 (all Tier-2) |
| Open decisions | OPEN-R0-01..06, OPEN-R1-01..03, OPEN-R2a-01 |
| Blockers | none |
| Verdict | R0 LLD READY |
| Checkpoint | CKPT-PHASE0-01 |
| Next action | Wait for "Proceed with R0" |

## Phase 0 — Decision Closure and State Reconciliation

| Field | Value |
|---|---|
| Status | COMPLETE |
| Date | 2026-12-01 |
| Scope | Governance owners; disposition of CONF-R0-01..18, CONF-R1-01..02, CONF-R5-01; OPEN-R0-04 and OPEN-R0-05 closure; ADR requirements; state reconciliation. No R0 design work |
| Corrections | ERRATA-R0-01 (CONF-R0-05: no 60 s TenantTx profile), ERRATA-R0-02 (CONF-R0-06: publish outside transactions) |
| New IDs | OPEN-R0-07 (Super-Admin #2), OPEN-R2a-02 (specialist Compliance Owner / Payroll SME), ERRATA-R0-01..02, CKPT-PHASE0-02 |
| Files changed | `architecture/CURRENT_STATE.md` (governance, decision register, open decisions, ID registry); `architecture/ARCHITECTURE.md` (§5 line); `execution/NEXT_ACTIONS.md`; `execution/BLOCKERS.md`; `execution/progress.md`; `contracts/DB_CONTRACTS.md` (timeouts, BYPASSRLS, migrations, partitioning lines); `contracts/FROZEN_CONTRACTS.md` (note only, nothing frozen); `decisions/ADR-INDEX.md`; `traceability/TRACEABILITY_MATRIX.md` (R0 decision annotations); `quality/ERRATA.md`; `quality/ARCHITECTURE_AUDIT.md`; `master/EMS_LLD_Master_Index.md`; Phase 0 audit moved `master/` → `quality/` with a status banner (body unchanged) |
| R0 LLD | NOT_GENERATED — authorization pending the user command "Proceed with R0" |
| Checkpoint | CKPT-PHASE0-02 |

## Phase 0 — Decision-Closure Verification

| Field | Value |
|---|---|
| Status | COMPLETE |
| Date | 2026-12-01 |
| Verified | §10.1/§10.2 p43 Payroll SME independent review [BP]; OPEN-R0-07 / OPEN-R2a-02 non-duplicative; no Blueprint v5.2 in workspace; DR drill cadence [BP] §11.3 p46; R0 traceability rows; ADR materiality; audit path `Docs/quality/` only |
| Corrections | "Blueprint v5.2" wording → "EMS internal clarification / ERRATA" (NEXT_ACTIONS, ERRATA-R0-01, audit CONF-R0-04 row + banner note); ADR list: monorepo tool and config hierarchy reclassified as not-ADR, audit-chain concurrency merged into the `audit_events` ADR (12 → 9 R0 ADR topics); traceability annotations 9 → 11 rows (added REQ-R0-007, -008; OPEN-R0-03/-06 links added on -005, -011, -012, -013); [BP] tags added for governance and DR cadence in CURRENT_STATE |
| Decisions changed | None |
| R0 LLD | NOT_GENERATED — authorization pending |
| Checkpoint | CKPT-PHASE0-03 |

## R0 — Release LLD

| Field | Value |
|---|---|
| Status | COMPLETE (design) — Architecture Owner approval PENDING |
| Start / completion | 2026-12-01 / 2026-12-01 |
| Authorization | user command "Proceed with R0" |
| Output | `Docs/master/EMS_LLD_R0_v1.0.md` v1.0 |
| Parts / checkpoints | Part 1 §1–7 (CKPT-R0-P1), Part 2 §8–14 (CKPT-R0-P2), Part 3 §15–20 (CKPT-R0-P3) |
| Sections completed | 1–20 |
| DB objects | LLD-R0-DB-000..064 (roles/schemas + 19 control + 11 ref + 34 app tables incl. partitioned `audit_events`) |
| APIs | LLD-R0-API-001..069 |
| Events / jobs | EVT-001..022 / JOB-001..025 |
| Permissions | 37 permission keys, 7 system roles, 3 operator roles (§13.1) |
| Security | threats SEC-001..015 |
| Tests | TEST-001..073 |
| ADRs | LLD-R0-ADR-001..009 PROPOSED (ADR-010 added at CKPT-R0-REM-02) |
| Conflicts | CONF-R0-19, CONF-R0-20 (new, temporary decisions) |
| Patches | P3-PATCH-01 (schema `public` revoke, `search_path` pinning), P3-PATCH-02 (DLQ replay `force`) |
| Requirements allocated | REQ-R0-015..062; TRC-R0-001..048 |
| Frozen contracts | FC-R0-v1.0 FROZEN-PENDING-APPROVAL |
| Blockers | none |
| Next action | Wait for Architecture Owner approval and "Proceed with R1" |
| Superseded by | R0 Architecture Owner approval event (2026-12-01): approval GRANTED, ADR-001..010 APPROVED, FC-R0-v1.0 FROZEN |

## R0 — Architecture Approval Remediation (targeted)

| Field | Value |
|---|---|
| Status | COMPLETE — R0 still PENDING ARCHITECTURE APPROVAL |
| Date | 2026-12-01 |
| Checkpoint | CKPT-R0-REM-01 |
| Changes | §5.4.9 + new §5.4.9.1 (KMS proof, CONF-R0-19); §5.4.2, §7, API-009, TEST-005, §16.2, §18.1 (SCIM RFC 7644 paging, CONF-R0-20); new §6.2.7 DB count reconciliation, §18.3, §20; §6.6, §3.1, §19, §20 (config hierarchy PROVISIONAL, not frozen) |
| Errata | ERRATA-R0-03 (key hierarchy), ERRATA-R0-04 (SCIM paging) |
| Stable IDs changed | none renumbered |

## R0 — Final Architecture Approval Gate Review

| Field | Value |
|---|---|
| Status | COMPLETE — REMEDIATED, READY FOR ARCHITECTURE APPROVAL (approval not granted) |
| Date | 2026-12-01 |
| Checkpoint | CKPT-R0-REM-02 |
| Changes | §5.4.9.1: destruction flow covers every regional KMS resource; DR basis [BP] §11.3/§11.4 (active-passive, not active-active); key-count terminology; new LLD-R0-ADR-010. SCIM `count` 200 labelled EMS implementation limit. Historical markers on CKPT-R0-P1..P3 and the P3 handoff. Architecture audit finding ledger |
| New IDs | LLD-R0-ADR-010, CKPT-R0-REM-02 |

## R0 — Final Surgical Pre-Approval Gate

| Field | Value |
|---|---|
| Status | COMPLETE — READY FOR ARCHITECTURE APPROVAL (approval not granted) |
| Date | 2026-12-01 |
| Checkpoint | CKPT-R0-REM-03 (current) |
| Changes | R0 LLD §5.4.9 shred contract, §5.4.9.1 deletion phases (DisableKey vs ScheduleKeyDeletion, PendingReplicaDeletion, sequential 7-day windows), MRK = selected implementation (§5.4.9.1, ADR-010); historical markers point to REM-03; CURRENT_STATE stale fields refreshed; ERRATA-R0-03 follow-up; audit ledger |
| New IDs | CKPT-R0-REM-03 |

## R0 — Architecture Owner Approval (governance event)

| Field | Value |
|---|---|
| Event | Architecture Owner approved the R0 architecture baseline (explicit in-session approval) |
| Date | 2026-12-01 |
| Checkpoint | none allocated; recorded on top of CKPT-R0-REM-03 |
| Approved | R0 LLD v1.0; LLD-R0-ADR-001..010; FC-R0-v1.0 → FROZEN; CONF-R0-19 |
| Not approved (PROVISIONAL) | CONF-R0-20 (SCIM paging exception); configuration hierarchy (R0 LLD §6.6) |
| Unchanged | OPEN-R0-01, -02, -03, -06, -07; OPEN-R1-01..03; OPEN-R2a-01..02; ADR-003 spike; KMS price configuration |
| Result | R0 IMPLEMENTATION READY — first slice S00 Foundation (R0 LLD §17); implementation not started |

## R0 — Persistent Memory Layer Validation and State Reconciliation

| Field | Value |
|---|---|
| Status | COMPLETE |
| Date | 2026-12-02 |
| Checkpoint | CKPT-R0-SYNC-01 |
| Scope | Session Start protocol (prompt §10): read all 15 memory-layer files + R0 LLD header, §16.1, §17, §20; cross-checked statuses, counts and IDs |
| Validated consistent | Release/phase status; ADR-001..010 APPROVED (ADR-INDEX = R0 LLD §16.1); FC-R0-v1.0 FROZEN with the same exclusions everywhere; OPEN/CONF registers; ID registry next-free values; traceability 221 feature REQs (R0 14 IN_PROGRESS, others PLANNED), R0 sub-requirements 015..062 = 48 rows; no code in the workspace, matching "implementation not started" |
| Reconciled (stale pre-approval wording) | `CURRENT_STATE.md` (resume instruction made branch-explicit; OPEN-R0-02 "needed by" → before S07; ADR status in summary; ACTIVE CONFLICTS field); `ARCHITECTURE.md` (status line, §5, Law 9 note to CONF-R0-19); `ADR-INDEX.md` (identity anchor → ADR-006; configuration hierarchy not frozen); `ERRATA.md` (intro; current-status rows for R0-01..04); `EVENT_CONTRACTS.md` (R0 Blueprint-named events marked designed; empty stub table removed); `FROZEN_CONTRACTS.md` (API/event/queue/permission pointer rows); `BLOCKERS.md` (heading); `TRACEABILITY_MATRIX.md` (header); this ledger (historical-snapshot note, R0 LLD row superseded marker); `ARCHITECTURE_AUDIT.md` (log row) |
| Design / contract / decision changes | None. No IDs renumbered. Blueprint, master prompt and R0 LLD untouched |
| Observed risk | `Employee-management-system` is not a git repository, so the memory layer has no version history |
| Next action | Unchanged: S00 Foundation when the user instructs implementation; R1 LLD only on "Proceed with R1" |

## R0/R1 — Sequencing Decision (governance event)

| Field | Value |
|---|---|
| Event | Architecture Owner decided: R1 LLD design is completed before R0 S00 implementation proceeds |
| Date | 2026-12-02 |
| Nature | Sequencing only. Not an R0 architecture change, not a blocker, not a defect |
| Unchanged | R0 approval; R0 LLD v1.0; FC-R0-v1.0 FROZEN; DB/API/Event contracts; ADR-001..010; CONF-R0-20 and configuration hierarchy PROVISIONAL; all OPEN items |
| S00 | START READINESS = READY · IMPLEMENTATION STATUS = INTENTIONALLY PAUSED/DEFERRED FOR R1 LLD DESIGN · COMPLETION = GATED |

## R1 — Design Kickoff Turn 1 (scope, R0→R1 dependency, frozen-contract impact)

| Field | Value |
|---|---|
| Status | COMPLETE (pre-LLD analysis; no LLD section written) |
| Date | 2026-12-02 |
| Checkpoint | CKPT-R1-KO-01 |
| Output | `Docs/master/EMS_R1_Design_Kickoff.md` |
| Validation | Master prompt read in full (3,497 lines). Blueprint pp1–51 read as extracted text; §14 pp52–59 parsed by PDF word coordinates. R1 scope 51/51 features (= §8.3 p38), all P1, dependencies identical to TRACEABILITY_MATRIX; R0 baseline re-verified (approval, freeze, PROVISIONAL items, OPEN items, S00 semantics, OPEN-R1-03 gate) |
| Results | 0 Tier-1 blockers; 0 confirmed frozen-contract conflicts; 3 frozen-contract watch items for Turn 2 (PostGIS extension for `attendance_punches.geo_point`; confidential-case visibility within the frozen scope enum; configuration hierarchy still PROVISIONAL) |
| Stable IDs allocated | none (REQ-R1 next free 052; CONF-R1 03; OPEN-R1 04; LLD-R1-* 001) |
| Next action | Turn 2 — R1 Domain & LLD Work-Breakdown Analysis, on user instruction |

## R1 — Design Kickoff Turn 2 (domain & LLD work breakdown)

| Field | Value |
|---|---|
| Status | COMPLETE (pre-LLD analysis). R1 remains DESIGN IN PROGRESS — NOT APPROVED — NOT FROZEN |
| Date | 2026-12-02 |
| Checkpoint | CKPT-R1-KO-02 |
| Output | `Docs/master/EMS_R1_Design_Kickoff_Turn2.md` |
| Handoff discrepancy | Turn 1 placed GSP e-invoice / credit notes (BL-05), TDS receivable (BL-06) and Stripe (BL-10) in R1. Corrected on record in the Turn 1 file header and `NEXT_ACTIONS.md`; the "approved as part of R1 LLD" wording withdrawn |
| Results | 10 candidate R1 modules; candidate table set; W-1 → AD-01 (PostGIS in `ext` schema, no `search_path` change; CANDIDATE); 6 ADR candidates AD-01..06; 16 risks; LLD work breakdown §1–20; slices SLC-R1-01..15 covering 51/51 features; FC-R1-v1.0 freeze plan |
| Stable IDs allocated | OPEN-R1-04, -05, -06; SLC-R1-01..15 (new family) |
| Conflicts / blockers | none new / none |
| Design gate | READY TO GENERATE R1 LLD |
| Next action | On "Proceed with R1": generate `EMS_LLD_R1_v1.0.md` |

## R1 — Final pre-generation design gate (2026-12-02)

| Field | Value |
|---|---|
| Status | PASS — READY TO GENERATE R1 LLD. R1 remains NOT APPROVED, NOT FROZEN |
| Verification | Blueprint §14 parsed by word coordinates: 51/51 R1 features, each in exactly one slice, none out of scope; dependency check gives no cycles and no R2a dependency |
| Surgical corrections | (1) SLC-R1-08 now depends on 05 as well (MG-03 needs ES-11). (2) AD-04 reclassified to an LLD-decision (deep links already under LLD-R0-ADR-005). (3) AD-06 narrowed to outbound webhooks; API keys reuse ADR-005. (4) Prisma `db pull` / `Unsupported` handling of `geo_point` added as an `[ASSUMPTION]` in Turn 2 §4 |
| Noted, R0 unchanged | R0 LLD EVT-011 lists "attendance geofence (R1)" as a consumer, but geofence is AT-14 (R2a). This is an informational consumer note only; the frozen schema is unaffected. To be recorded in R1 LLD §19 |
| Checkpoint | unchanged — CKPT-R1-KO-02 |

## R1 — LLD generation Part 1 (Sections 1–7)

| Field | Value |
|---|---|
| Trigger | User command "Proceed with R1" (2026-12-02) |
| Status | Part 1 COMPLETE. R1 remains DRAFT — NOT APPROVED, NOT FROZEN |
| Checkpoint | CKPT-R1-P1 |
| Output | `Docs/master/EMS_LLD_R1_v1.0.md` (Sections 1–7, checkpoint block at the end) |
| Results | 51/51 features traced (REQ-R1-052..118, TRC-R1-001..051, TEST-001..080 allocated); 11 domains; 21 state machines; DDL: 83 DB entries, 82 tables (app 56, control 21, ref 5), 2 partitioned, 75 indexes, 58 RLS policies, 247 physical objects (counted mechanically); migrations 0101–0117; 102 APIs; 27 new error codes; EVT-001..033, JOB-001..029 allocated; LLD-R1-ADR-001..005 PROPOSED |
| New decisions / IDs | OPEN-R1-07, OPEN-R1-08; RK-17; btree_gin joins PostGIS in `ext` (ADR-004); module count corrected 10 → 11 |
| Cross-check | Every API and DB ID referenced in §3 exists in §6/§7; every DB ID is traced |
| R0 impact | none — no R0 table, API, event, queue, permission, facade signature or search_path changed; additive facade methods only (`WorkflowFacade.createDelegation`, `CustomFieldFacade.project`) |
| Next | Part 2: Sections 8–14 |

## R1 — LLD generation Part 2 (Sections 8–14)

| Field | Value |
|---|---|
| Status | Part 2 COMPLETE. R1 remains DRAFT — NOT APPROVED, NOT FROZEN |
| Checkpoint | CKPT-R1-P2 |
| Output | `Docs/master/EMS_LLD_R1_v1.0.md` Sections 8–14 appended (file 3942 lines) |
| Results | advisory-lock catalog + 20 aggregate rows; EVT-001..033 and JOB-001..029 fully specified (verified 33/33, 29/29); fair-share dispatcher; 12 R1 cache keys; 6 system workflow definitions; 20 notification templates; 8 upload purposes; search design; Razorpay inbound + outbound webhook controls; PWA design; billing precision rules; R1 permission catalog (no new scope or system role); 19 threats LLD-R1-SEC-001..019; SLO table separating [BP] values from assumptions; resilience rows; DR consistency steps; runbooks RB-R1-01..05 |
| Additive items | upload purpose `leave.attachment`; `StorageFacade.storeGenerated`; kernel `EgressClient`; config `core_hr.directory.show_work_email`; template `inbox.daily_digest` |
| R0 impact | none |
| Next | Part 3: Sections 15–20 |

## R1 — LLD generation Part 3 (Sections 15–20) — LLD COMPLETE

| Field | Value |
|---|---|
| Status | R1 LLD COMPLETE (Sections 1–20). DRAFT — NOT APPROVED, NOT FROZEN |
| Checkpoint | CKPT-R1-P3 |
| Output | `Docs/master/EMS_LLD_R1_v1.0.md` (4801 lines) |
| Results | 80 tests specified (80/80); isolation matrix; R1 gates + traceability gate; ADR-001..005 full text (PROPOSED); open decisions and RK-01..20; slice plan SLC-R1-01..15 + release verification; review findings R1-F-01..15; FC-R1-v1.0 snapshot (FROZEN-PENDING-APPROVAL) with table list (82) and API list (102) extracted mechanically from §6/§7 |
| Patches | R1-P3-PATCH-01 (HIGH: per-policy leave approval workflow definitions; leave policy code letters/underscore), -02 (tickets `requester_user_id` nullable), -03 (billing-owner emails via control-plane EmailPort) |
| R0 impact | none |
| Next | Architecture Owner approval |

## R1 — Correction pass R1-P3-PATCH-04 (final approval-readiness check)

| Field | Value |
|---|---|
| Status | COMPLETE. R1 DRAFT — NOT APPROVED, NOT FROZEN; FC-R1-v1.0 FROZEN-PENDING-APPROVAL |
| Checkpoint | CKPT-R1-P4 |
| Fix | R1-F-16 (HIGH): `StorageFacade.storeGenerated` runs R0 SO-01 → SO-02 → R0 scan → SO-03; `created_by` = real user (letters `requested_by_user_id`, probation `reviewer_user_id`, exports/imports `requested_by`); max_bytes 10 MiB / 100 MiB `[ASSUMPTION]` |
| Cleanup | PATCH-01 stale keys + DB-011 regex; PATCH-02 DDL + TK-T01 + TEST-081; PATCH-03 EVT-028..031 consumers; `leave.attachment` in §6.5 |
| Registries | TRACEABILITY_MATRIX (51 R1 rows design-traced, REQ-R1-052..118 appended), API/EVENT/DB_CONTRACTS, FROZEN_CONTRACTS (provisional portions), Master Index |
| R0 impact | none |
| Next | Architecture Owner approval |

## R1 — Approval, freeze and implementation readiness (2026-12-02)

| Field | Value |
|---|---|
| Event | Architecture Owner approved R1 LLD v1.0 (PATCH-01..04), LLD-R1-ADR-001..005 (ADR-004 spike-gated), CONFIG-HIERARCHY (R0 §6.6 as written) |
| Contracts | FC-R1-v1.0 FROZEN (provisional portions: OPEN-R1-07, -08, -02, -04, OPEN-R0-06); FC-R0-v1.0 unchanged |
| Checkpoint | CKPT-R1-APPROVAL |
| R1 design | APPROVED / FROZEN |
| R1 implementation | BLOCKED (BLK-R1-01) — repository has only Docs/ (true at 2026-12-02; R0 code now exists, gate = R0 release gate); R1-FIRST-IMPLEMENTATION-SLICE = NONE |
| Next | Architecture Owner instruction to resume R0 S00 |

## R0 — Implementation S00 (Foundation), checkpointed C0 → C10

Architecture Owner instructed R0 S00 to resume (2026-12-02), executed as checkpoints S00-C0 … S00-C10, each stopping for explicit approval. This lifts the 2026-12-02 sequencing pause on S00.

| Checkpoint | Date | Status | Summary |
|---|---|---|---|
| CKPT-R0-S00-C0 | 2026-12-02 | COMPLETE | Read-only reconnaissance; repository unchanged (report in session only, per instruction) |
| CKPT-R0-S00-C1 | 2026-12-02 | COMPLETE | Git (`main`, no commit), pnpm 12.25.1 workspace, Turborepo 2.11.13, `tsconfig.base.json`, shells `apps/web` (React 19.3.1 + Vite 8.4.0 + TS 5.9.3), `packages/contracts`, `packages/db` (empty). Verified: install, frozen-lockfile reinstall, workspace discovery, turbo task graph, typecheck, build, boundaries, secret scan. Lint N/A (S00-C3), tests N/A (S00-C5) |
| CKPT-R0-S00-C2 | 2026-12-02 | COMPLETE | Workspace/package hardening: library packages compile with `NodeNext` (output runnable by Node ESM; web keeps `Bundler`); `types: []` in base (no ambient type leakage), `declarationMap`; `exports` condition `import` → `default` (was `require` → ERR_PACKAGE_PATH_NOT_EXPORTED, needed for the NestJS backend); unused root `typescript` devDependency removed; turbo `typecheck` outputs `[]`. Verified: frozen install, standalone contracts/db build+typecheck, clean root typecheck/build (`--force`), Node CJS+ESM consumption, turbo graph, no cycles, git status (0 commits) |
| CKPT-R0-S00-C3 | 2026-12-02 | COMPLETE | Code-quality foundation: root ESLint 10.16.0 flat config (`@eslint/js` + `typescript-eslint` 8.74.0 recommended, `consistent-type-imports`, react-hooks 7.1.1 on web, unused-disable directives = error), boundaries via `no-restricted-imports` (web/contracts ↛ `@ems/db`, nothing imports `@ems/web`, no deep `@ems/*/*`, no relative cross-workspace paths); Prettier 3.10.1 with `Docs/` excluded; root scripts `lint`, `format`, `format:check`; root `typescript@5.9.3` re-declared (peer of typescript-eslint). Verified from clean state: frozen install, lint (5 files, 0 problems), format:check, typecheck, build; negative boundary test (web and contracts → `@ems/db` fail with the boundary message; files restored byte-identical; green after); `Docs/` hashes identical before/after formatting |
| CKPT-R0-S00-C4 | 2026-12-03 | COMPLETE | CI foundation: GitHub Actions (no prior provider) `.github/workflows/ci.yml`, one job on `pull_request` + push to `main`; `permissions: contents: read`, `persist-credentials: false`, no secrets/services/cache; actions pinned to commit SHAs (checkout v7.0.1, pnpm/action-setup v6.1.1, setup-node v7.2.0); Node from `.nvmrc` (26 → v26.14.0 LTS), pnpm from `packageManager` (12.25.1, not duplicated); gates = root scripts install `--frozen-lockfile` → lint → format:check → typecheck → build. Verified locally from clean state (all exit 0), YAML parse + 14 structural checks, negative tests (lint error → exit 1; manifest/lockfile mismatch → ERR_PNPM_OUTDATED_LOCKFILE; files restored byte-identical). NOT verified: a real GitHub run — repository has no remote and no commit; `actionlint` not run (binary download denied by the session permission policy) |
| CKPT-R0-S00-C4-CLOSURE | 2026-12-03 | PARTIALLY COMPLETE | `origin` = https://github.com/shershahh/EMS.git (public, default branch `main`, was empty). Initial commit `bea3bd7` "chore: initialize EMS repository foundation" (47 files) pushed to `main`, no force. Real GitHub Actions run 47125210175 (push, `main`, `bea3bd7`): job `Quality gates` SUCCESS, every step green (checkout, pnpm, Node, toolchain, frozen install, lint, format check, typecheck, build); check-run name `Quality gates` (app `github-actions`). Pre-commit: local gates green from clean state; no `node_modules`/`dist`/`.turbo`/env/secrets/test residue in the commit. Hygiene fix: `.gitattributes` `Docs/** -text` so the 13 CRLF governance files are stored byte-identical (verified: all staged `Docs/` blobs = raw file hashes). NOT done: `main` required check — `main` unprotected, no rulesets; needs an authenticated admin action (no `gh`; stored git credential not reused for admin API calls). `actionlint`: NOT RUN (not installed) |
| CKPT-R0-S00-C4-FINAL-CLOSURE | 2026-12-03 | CLOSED | Owner created ruleset `protect-main` (id 28665602, active, target `~DEFAULT_BRANCH` = `main`, saved 2026-12-03T14:39Z); independently verified via public API `rules/branches/main`: `required_status_checks` = context `Quality gates`, integration_id 15368 (= GitHub Actions app), plus `non_fast_forward` and `deletion`. Re-verified: remote/branch/tracking, workflow + config + lockfile unchanged since `bea3bd7`, 22/22 `Docs/` blobs byte-identical, hygiene, local gates from clean (all exit 0). Real CI green on `bea3bd7` and `eec4b57`; final-commit run recorded in the closure report. C4 IMPLEMENTATION / CI VERIFICATION / OPERATIONAL CLOSURE / GOVERNANCE = COMPLETE; C4 = CLOSED. `actionlint` still NOT RUN (non-blocking) |
| CKPT-R0-S00-C5 | 2026-12-03 | CLOSED (PR #2 merged as `5871934`; `main` CI run 47151578859 `Quality gates` SUCCESS, verified at CKPT-R0-S00-C6) | Test infrastructure foundation (R0 LLD §15.1 [LLD-DECISION] Vitest + Testcontainers PostgreSQL 16; §15.3 unit + integration gates). In `@ems/db` (devDependencies only, exact versions): `vitest` 5.1.2, `vite` 8.4.0 (required peer of Vitest 5; same version as `apps/web`), `testcontainers` + `@testcontainers/postgresql` 12.2.2, `pg` + `@types/pg` 8.23.1. `packages/db/vitest.config.ts` projects `unit` (`test/**/*.test.ts` minus `*.int.test.ts`) and `integration` (`test/**/*.int.test.ts`, hook timeout 180 s); `tsconfig.test.json` typechecks tests (build still emits `src` only); `test/support/postgres.ts` pins `postgres:16.16-alpine` and starts it with module defaults (random host port, ephemeral credentials, readiness = `pg_isready` health check + listening port). Tests: TEST-1 unit (image pin), TEST-2 start + dynamic URI/port, TEST-3 `SELECT 1` (+ server major = 16), TEST-4 `afterAll` asserts the container is removed (inspect → not found). Turbo tasks `test`, `test:unit` (cached), `test:integration` (`cache: false`, `passThroughEnv` `DOCKER_*`, `TESTCONTAINERS_*`); root scripts `test`, `test:unit`, `test:integration`. CI: steps `Unit tests`, `Docker`, `Integration tests (Testcontainers)` appended to job `Quality gates` (no service containers, no new workflow). `pnpm-workspace.yaml` `allowBuilds: false` for `cpu-features`, `protobufjs`, `ssh2` (optional native install scripts of the Docker client; pnpm 12 refuses unreviewed builds; not needed for the local socket / npipe). Verified locally (Windows, Docker Desktop): clean state (no `node_modules`/`dist`/`.turbo`, image removed) frozen install, lint, format:check, typecheck, build, test (4/4, cold incl. pull 18.6 s), test:unit, test:integration all exit 0; 5 consecutive `pnpm test` runs 4/4 (≈3 s each), 0 PostgreSQL containers left after every run; negative tests: wrong `SELECT 1` expectation → exit 1 with diff (file restored byte-identical, rerun green, container still removed), unreachable `DOCKER_HOST` → exit 1 "Could not find a working container runtime strategy". Boundaries unchanged (lint green; no new web/contracts → db edge) |
| CKPT-R0-S00-C6 | 2026-12-03 | CLOSED (PR #3 merged as `3ffb668`; `main` CI run 47156393662 `Quality gates` SUCCESS, verified at CKPT-R0-S00-C7) | RLS + transaction-local tenant-context verification foundation, test-only (`packages/db/test`; no `src` change, no migration, no new dependency, CI workflow unchanged — existing unit/integration steps collect the new files). Fixture on the throwaway container copies the frozen R0 LLD §6.2.1 contract (roles `migrator`/`app_rw` NOSUPERUSER NOBYPASSRLS, schema `app`, `app.current_tenant()`, ENABLE + FORCE RLS, `tenant_isolation` template, PK `(tenant_id, id)`, composite FK) on test-only tables `app.c6_probe`/`app.c6_probe_child`. Harness `withTenantContext` (`pg`): UUID check, then `set_config('app.current_tenant', $1, true)` in BEGIN…COMMIT/ROLLBACK. Verified locally: frozen install, lint, format, typecheck, build, unit 8/8, integration 25/25 (22 C6), 5 repeated full runs, 3 shuffled-order runs, serial-file run, 0 orphan containers; 7 deliberate breaks (no FORCE, no RLS, `USING (true)`, BYPASSRLS, session-level `set_config`, no context, no ROLLBACK) each failed the suite and were restored byte-exactly. C5 CLOSED in the same sweep (PR #2 merged `5871934`, `main` CI run 47151578859 SUCCESS). |
| CKPT-R0-S00-C7 | 2026-12-03 | MERGED / Enforcement VERIFIED (PR #4 as `a713e51`; PR run 47162813450 and `main` run 47163943854: `Quality gates` + `Security gates` SUCCESS; ruleset `protect-main` requires both checks, verified 2026-12-04T07:26Z at CKPT-R0-SYNC-02) | CI security gates (LLD-R0-TEST-059; R0 LLD §15.3 dependency + security rows; REQ-R0-055; Blueprint §11.8). Objective chosen by the Architecture Owner 2026-12-03 (no repository source mapped C7). New CI job `Security gates`: CI policy test (TEST-059, `tools/ci-policy/ci-policy.test.mjs`, 12 `node:test` cases), secret detection (gitleaks v8.30.1, full history), SAST (Semgrep 1.187.0), dependency audit (`pnpm audit --audit-level high`), SCA and container/IaC configuration scan (Trivy 0.76.2); images pinned by digest; no npm dependency added. Verified locally: frozen install, lint, format, typecheck, build, unit 8/8, integration 25/25, CI policy 12/12 (twice), all five scanners exit 0 on the repo, 0 orphan containers; 7 deliberate breaks in a throwaway clone (committed synthetic key, suppressions removed, workflow shell injection, lodash 4.17.20, root Dockerfile, SAST step removed + `continue-on-error`, audit threshold lowered) each failed their gate. C6 CLOSED in the same sweep (PR #3 merged `3ffb668`, `main` CI run 47156393662 SUCCESS). |
| CKPT-R0-SYNC-02 | 2026-12-04 | COMPLETE (governance/state sync; no code, design or contract change) | Post-C7 verification via public GitHub API: PR #4 merged 2026-12-03T17:34:26Z as `a713e51` (tree = `3bd7ec9`); both jobs green on PR and `main`. Ruleset `protect-main` (28665602) first required only `Quality gates` (no admin credential used, per C4 policy); after the Architecture Owner's change (ruleset updated 2026-12-04T07:23:18Z) re-verified 07:26Z: `Quality gates` + `Security gates` required, `non_fast_forward` + `deletion` kept. New ID family SECF-R0 (`ARCHITECTURE_AUDIT.md` ledger): SECF-R0-01 plain-TypeScript SAST coverage limitation (Semgrep community packs; CodeQL a future candidate, not installed); SECF-R0-02 test image `postgres:16.16-alpine` re-scanned with pinned Trivy 0.76.2: 40 fixable HIGH/CRITICAL (39/1), test-only, latest PG16 Alpine tag, no upgrade. C8..C10 re-searched: no repository source maps them (objectives UNDEFINED). Merged: PR #5 (CKPT-R0-SYNC-02 docs) merged 2026-12-04T07:32:57Z as `2ea5a4a` (parents `a713e51`, `16c7250`); PR run 47289873969 and `main` run 47290100144: `Quality gates` + `Security gates` SUCCESS (recorded at CKPT-R0-S00-C8). |
| CKPT-R0-S00-C8 | 2026-12-04 | IN PROGRESS — implementation MERGED (PR #6 merged 2026-12-04T08:09:47Z as `a58befd` (parents `2ea5a4a`, `547e6db`; tree identical to `547e6db`); PR run 47292694823: attempt 1 `Quality gates` FAILED in `Integration tests (Testcontainers)` (OBS-01, root cause not confirmed), attempts 2 and 3 both checks SUCCESS before merge (no bypass needed; ruleset unchanged since 2026-12-04T07:23:18Z); `main` run 47295139588 both checks SUCCESS (verified CKPT-R0-SYNC-03)); TEST-061 capacity criterion BLOCKED — PENDING PRODUCT OWNER INPUT `budget_points` | Static governance gates. Objective approved by the Architecture Owner 2026-12-04 (CKPT-R0-SYNC-02 proposal). Controls: ESLint `no-eval`, `no-implied-eval` (R0 LLD §15.3 lint row), PrismaClient import ban outside `packages/kernel/tenant-tx` and `packages/modules/*/infrastructure` (R0 LLD §4.4 [BP-CONSTRAINT]), `child_process` ban in `apps/api|worker|doc-worker` incl. `require()`/`import()` (LLD-R0-SEC-007), `$queryRawUnsafe`/`$executeRawUnsafe` only with a constant SQL literal (LLD-R0-SEC-006; `$executeRawUnsafe` [DERIVED], owner-approved C8 scope); each rule has failing and passing fixtures (`tools/lint-policy/lint-policy.test.mjs`, 28 `node:test` cases, inline code at virtual paths). LLD-R0-TEST-061 ([BP] §12.2–12.3, REQ-R0-057): `tools/feature-matrix/feature-matrix.yml` transcribed verbatim from Blueprint v5.1 §14 (pages 52–59; 221 rows, per-section counts equal the §14 legend, R0 rows equal R0 LLD §2.1), `validate.mjs` (unique IDs, no dangling dependencies, no cycles, rule 1 priority, rule 2 release by [BP] §8.3 order; deterministic; exit 0/1/2), `feature-matrix.test.mjs` (19 cases: real matrix, a negative per check, determinism, CLI exit codes, capacity logic on synthetic budgets). Capacity: the validator checks a `capacity-budget.yml` when present (positive `budget_points`, features equal the matrix release); absent → reported PENDING OWNER INPUT, `--require-capacity` fails. CI `Quality gates` steps: Lint policy, Feature matrix validator tests, Feature matrix (TEST-061); TEST-059 policy extended to require them. Dependency: `yaml` 2.9.1 (root devDependency; already in the lockfile via vite). Verified locally: frozen install, lint, lint policy 28/28, feature matrix 19/19, validator PASS (R0 14, R1 51, R2a 38, R2b 30, R3 33, R4 41, R5 14), format, typecheck, build, unit 8/8, integration 25/25, CI policy 12/12, `pnpm audit --audit-level high` exit 0 (3 moderate, unchanged from `main`); 6 rule removals each failed the lint policy tests. Deferred (governed code absent): no-tenant-literal, no-money-number, no-io-in-tenant-tx, `queue.add` ban. Remaining acceptance: PR CI green and owner merge; capacity criterion with the Product Owner's `budget_points`. |
| CKPT-R0-S00-C9 | 2026-12-04 | SPIKE EXECUTED — mode selection pending Architecture Owner | S00-C9 (ADR-003 pooling-mode spike, test-only; authorized by the owner master execution prompt 2026-12-04, step 2) SPIKE EXECUTED on branch `s00-c9-adr-003-pooling-spike` (CKPT-R0-S00-C9): harness `packages/adr-003-spike` (Prisma 7.10.1 + `@prisma/adapter-pg` 7.10.1, PgBouncer 1.26.1 digest-pinned, PostgreSQL 16.16, transaction pooling); Mode A and Mode B both pass pooled `set_config(…, true)` isolation, FORCE RLS, prepared-statement checks and 1 000 concurrent LLD-§5.4.1-shaped TenantTx with 0 failures (3 consecutive runs, 15/15 each); negative control fails as expected (42P05). Findings: Prisma 7 has no consumer for `pgbouncer=true` (ADR-003 text needs an update); Prisma `timeout` alone does not abort an in-flight statement (P2028 at ~7 s), the §5.4.1 server-side `statement_timeout` does (57014 at ~5.0 s); lint gap SECF-R0-03 (proposed); `effect` override for GHSA-7589-6fvf-x4pw. Recommendation Mode A [PROPOSED]; mode selection and ADR-003 text change await the Architecture Owner. Evidence: `Docs/quality/ADR-003_SPIKE_EVIDENCE.md`. TEST-068 NOT complete (production TenantTx + I/O guard are S01). |
| CKPT-R0-S00-C10 | 2026-12-06 | IMPLEMENTED — locally verified; PR pending | C9 MERGED (PR #7 merged 2026-12-04T11:56:52Z as `28079f5`; `main` run 47329735808 `Quality gates` + `Security gates` SUCCESS; verified via public GitHub API at CKPT-R0-S00-C10, 2026-12-06 — earlier records still said "PR pending"); ADR-003 mode selection and ADR-003 text update still pending the Architecture Owner. S00-C10 (runtime and observability bootstrap; objective as proposed in `Docs/execution/EXECUTION_PLAN.md` §6, authorized by the owner master execution prompt 2026-12-06 "complete every approved R0 … observability … work" [DERIVED: D-2 for C10 treated as satisfied by that prompt; the Architecture Owner confirms at PR review]) IMPLEMENTED, locally verified, on branch `s00-c10-runtime-observability-bootstrap` (CKPT-R0-S00-C10): `packages/modules/observability` (`@ems/observability`, R0 LLD §4.3, §14.1, DOM-013) — PII-masking structured logger (pino 10.4.0; LLD patterns email, phone, PAN, Aadhaar, IFSC/account, JWT plus sensitive keys; masked before serialization and again at the sink as parsed data), request context (`request_id` server-generated, validated `correlation_id`, `bindIdentity` for the S01 tenant/actor), OpenTelemetry SDK bootstrap (sdk-trace / sdk-metrics 3.1.2, OTLP/HTTP exporters 0.302.0, W3C trace context; no auto-instrumentation), `http_server_duration_seconds{route,method,status}` enforced by an SDK allowlist view; `apps/api` (`@ems/api`, NestJS 12.6.3 on Fastify 5.12.8) — LLD-R0-API-054 `/healthz` (liveness, no dependency) and `/readyz` (one port per dependency, DB now; Redis/KMS register with their adapters; 200/503; bounded timeout; no error detail in the body), edge hooks (server span continuing `traceparent`, `x-request-id`, route-template-only access log), framework logs routed through the masking logger; `infra/otel/collector.local.yaml` (core collector 0.166.0 digest-pinned, loopback, debug exporter only; `otelcol validate` exit 0). Tests: LLD-R0-TEST-055 PASS (CI unit suite; every entry point incl. child bindings and error stacks); LLD-R0-TEST-057 PASS at mechanism level (package + api edge; full pass after S01 binds real tenants/actors); API-054 unit (fake ports) and integration (Testcontainers PostgreSQL 16.16: up → 200, stopped → 503, credential absent from logs). Local gates all pass: frozen install, lint, lint policy 34/34, feature matrix, format, typecheck, build, unit, integration, CI policy, `pnpm audit` high/critical 0 (4 moderate, same as `main`), gitleaks, Semgrep, Trivy fs/config. End-to-end smoke (built api + PostgreSQL + collector 0.166.0): server spans with `request_id`, `http.route`, status received; inbound trace continued. Fixed during the smoke: pool error events attributed to a finished request (`runOutsideRequestContext`); error class lost to pino's standard `err` serializer. Excluded (D-3 / OPEN-R0-03): backend exporter, base dashboards, secret store + TEST-060. Deployment obligation [DERIVED]: the ingress must not expose `/healthz`, `/readyz` publicly (API-054 "network-restricted"). GitHub CI: not yet run (PR pending). |
| CKPT-R0-SYNC-04 | 2026-12-06 | C10 MERGED; ADR-003 Mode A SELECTED; C8 CLOSURE IMPLEMENTED — PR pending | C10 MERGED (PR #8 merged 2026-12-06T09:26:32Z as `1d2e354`; PR run 47632989340 and `main` run 47633134076: `Quality gates` + `Security gates` SUCCESS; ruleset `protect-main` unchanged — required checks `Quality gates`, `Security gates`, plus `non_fast_forward`, `deletion`; verified via public GitHub API at CKPT-R0-SYNC-04, 2026-12-06). ADR-003 Mode A SELECTED 2026-12-06 by Abhishek Sharma, who holds the Architecture Owner role (CURRENT_STATE owners table), in the owner directive of 2026-12-06 — this is the Architecture Owner decision ADR-003 item 4 awaited, not a pending recommendation; no further approval is required (ADR-003 was approved 2026-12-01 with the selection deferred to the spike; [BP] §12.4 dual approval applies to priority changes only). Recorded as ERRATA-R0-05 (selection, versions, Prisma 7 wording of the modes; frozen LLD text not rewritten). Implementation configuration: `infra/pgbouncer/pgbouncer.ini` (frozen Mode A settings, guarded by `packages/db/test/pgbouncer-config.test.ts`) and ESLint rule banning `statementNameGenerator` outside `packages/adr-003-spike` (5 lint-policy fixtures). Production TenantTx (S01) adopts Mode A; TEST-068 is re-run on it there. C8 CLOSURE IMPLEMENTED (closes when its PR merges with both checks green): `tools/feature-matrix/capacity-budget.yml` for all seven releases — `budget_points` = Blueprint §8.3 delivery-weeks (R0 6, R1 10, R2a 12, R2b 8, R3 10, R4 10, R5 10; total 66 = §8.2), set under the Product Owner's delegation in the owner directive 2026-12-06 (field compulsory: R0 LLD §15.3 file shape + validator); feature lists generated from the matrix; `pnpm validate:feature-matrix` now passes `--require-capacity`, so TEST-061 capacity is enforced in CI (capacity: PASS, 221 features). Unit rationale: [BP] §12.2 rule 7 trades scope against equal-effort scope or the release date, and EMS has one delivery lane, so the approved schedule is the only sourced capacity figure; no estimate was made. The 15-week target stays an optimisation objective (`Docs/execution/EXECUTION_PLAN.md` §2–§3, unchanged: R0 then R1 are the only releases that can fit; R2a is calendar-bound by pilot shadow-payroll cycles; R2a–R5 LLDs are not yet approved). S01 (Kernel & roles) ELIGIBLE [DERIVED]: R0 LLD §17 lists S00 as its only dependency and ADR-003 (its recorded prerequisite) is now selected; the S00 items still open — secret-store wiring + TEST-060, backend exporter, base dashboards — are vendor-gated (D-3 / OPEN-R0-03) and are not consumed by S01 deliverables. S01 starts under the owner directive 2026-12-06 (§3, §5: continue independent work while a dependency is blocked); S00 COMPLETION stays GATED on D-3. R1 BLOCKED (BLK-R1-01). |
| CKPT-R0-S01-C1 | 2026-12-06 | IMPLEMENTED — locally verified; PR pending | S01-C1 IMPLEMENTED — locally verified; PR pending (branch `s01-c1-migrations-gate1`, stacked on the SYNC-04 branch): `packages/db/bootstrap/0000_cluster_roles.sql` (five roles + settings verbatim from R0 LLD §6.2.1; [DERIVED] `GRANT CREATE ON DATABASE` to `migrator`, which §6.2.1 needs for its schemas and extension; no passwords — secret store, OPEN-R0-03); `packages/db/migrations/0001_foundation.sql` + `.down.sql` (§6.4 row 0001: extension, `control`/`app`/`ref` schemas, grants, `app.current_tenant()`, `app.reject_mutation()`); repo-pinned runner `packages/db/src/migrate.ts` (§6.4 [LLD-DECISION]: runs only as `migrator`, advisory lock, one transaction per file with `lock_timeout = 3s`, `-- ems:phase` / `-- ems:reversible` / `-- ems:rollback` headers, checksum-locked history in `ems_migrations.applied`); Gate 1 scanner `packages/db/src/gate1.ts` (LLD-R0-TEST-013 checks + F-11 helper body; [DERIVED] extra checks: no extra policy, no `tenant_id` in `ref`, no tenant data outside `app`/`control`) with the reviewed allowlist `packages/db/gate1-control-allowlist.json` (empty: no control table yet). Tests: `gate1.int.test.ts` (real schema 0 violations; template tables incl. partitioned table 0 violations; 21 negative fixtures, one per rule), `roles.int.test.ts` (LLD-R0-TEST-020), `migrate.int.test.ts` (refusal, apply, no-op, history hidden, `current_tenant()` semantics, `reject_mutation()`, checksum tamper, failed migration fully rolled back, irreversible refusal, down to empty + re-apply), unit tests for file validation and the allowlist; ci-policy guard asserts the three suites run in the integration gate unskipped. S01 completion criterion "Gate 1 scanner live" is met once this PR merges green. Local: lint, lint-policy, feature-matrix, ci-policy, format, typecheck, build, unit, integration (`@ems/db` 64/64) PASS. Not yet CI-verified. Noted for S01-C4 (not resolved here): R0 LLD §17 lists the idempotency interceptor (TEST-022) under S01 while the idempotency table is migration 0004 under S03. |

C10 decisions (implementation-level, no ADR; [LLD-DECISION] within R0 LLD §4.3, §14.1): the observability module sits at `packages/modules/observability` as §4.3 lays out (workspace glob `packages/modules/*` added); OTel SDK wired directly rather than `@opentelemetry/sdk-node` + auto-instrumentation, so every exported attribute is chosen in EMS code and nothing is monkey-patched (HTTP server spans come from Fastify hooks); pino as the logger (Fastify-native); request ids are server-generated UUIDs (an inbound `x-correlation-id` is kept separately only if it is a short plain token); the readiness probe uses its own one-connection `pg` pool so it neither competes with nor is starved by request traffic; liveness never checks dependencies; Nest decorators via `experimentalDecorators` with explicit `@Inject` tokens (no `emitDecoratorMetadata`); the TEST-055 JWT sample is assembled at runtime so no token literal sits in source (no gitleaks suppression needed).

C1 tooling decisions (implementation-level, no ADR): Node 26 Active LTS baseline (`.nvmrc`, `engines >=26 <27`; no Node version in R0 sources); TypeScript 5.x pinned because R0 LLD §12 states "TypeScript 5" (npm latest is 7.x); pnpm 12 release-age gate kept, newest gate-passing versions chosen (no `minimumReleaseAgeExclude`). Deferred C0 §H items: S00 tests TEST-055/059/060/061 and API-054 not yet placed in a checkpoint; C6 scope vs S01 TenantTx; Docker missing (needed from C5); OPEN-R0-03 vendors gate S00 completion.

Next: Architecture Owner ADR-003 mode selection and ADR-003 text update (`Docs/quality/ADR-003_SPIKE_EVIDENCE.md` §5–§6; CKPT-R0-S00-C9); Product Owner `budget_points` (C8 closure); C10 runtime/observability bootstrap. (Before C9: Architecture Owner approval of C9 (ADR-003 spike) and C10 (runtime/observability bootstrap) as proposed in `EXECUTION_PLAN.md` §6; Product Owner `budget_points` for the TEST-061 capacity criterion (C8 closure). (After C8 implementation: PR #6 merged as `a58befd` — done, verified CKPT-R0-SYNC-03.) (After C7 enforcement: S00-C8 approved 2026-12-04 — implemented, PR pending; after C7 merge: `Security gates` added to ruleset `protect-main` as a required check — done, verified 2026-12-04 at CKPT-R0-SYNC-02; after C7 implementation: owner merge of the S00-C7 PR — done, PR #4.) (After C6: S00-C7; after C5: S00-C6; after C1: S00-C2; after C2: S00-C3; after C3: S00-C4; after C4: S00-C5.))

C5 decisions (implementation-level, no ADR; [LLD-DECISION] within R0 LLD §15.1): test foundation lives in `@ems/db` (the only package with a PostgreSQL concern) rather than a new shared testing package; `*.int.test.ts` suffix separates integration from unit; image pinned by exact tag `postgres:16.16-alpine` (digest pinning deferred); `pg` used only as a test driver, not a runtime DB layer. C5 deferred: a shared Testcontainers package once a second package (e.g. the NestJS API) needs PostgreSQL; PgBouncer, Redis ×3, MinIO, ClamAV, LocalStack KMS containers (§15.1) with the slices that use them; per-test database isolation (template DB / `snapshot()`) with the first schema; migrations, Prisma, RLS, TenantTx (C6/S01+); coverage thresholds; Docker image caching in CI; `actionlint` (still open from C4).

C7 decisions (implementation-level, no ADR; [LLD-DECISION] — sources name gate categories, not tools): scanners run from digest-pinned images (no third-party action code), versions about a week old or more; HIGH/CRITICAL fails (LLD §15.3 "yes (critical/high)"; Semgrep ERROR); `.gitleaksignore` exact fingerprints only (policy-tested); test code kept in SAST scope. Findings recorded, not fixed in C7: the test image `postgres:16.16-alpine` has 40 fixable HIGH/CRITICAL CVEs (alpine packages, `gosu` Go stdlib) — it is never shipped, so it is not a blocking scan target; 3 moderate `pnpm audit` advisories (below threshold). C7 deferred: built-image scanning, SBOM and image signing (first deployable image); DAST nightly on staging; CodeQL or another engine for plain-TypeScript SAST coverage; `dependency-cruiser` and the EMS custom lint rules (with the code they govern); TEST-060 secret-rotation drill (OPEN-R0-03). Owner action: add `Security gates` as a required check on `main`.

C6 decisions (implementation-level, no ADR): production `tenantTx` is NOT implemented — R0 LLD §17 places it in S01 (Prisma, §5.4.1) and its pooling mode waits on the ADR-003 spike; C6 instead proves the frozen database contract it relies on with a test-only `pg` harness ([LLD-DECISION]). Policy uses `app.current_tenant()` (LLD §6.2.1 / F-11), the documented equivalent of the DB_CONTRACTS inline expression; a test asserts the function body is that expression. Missing context semantics taken from LLD §6.2.1/§6.3: unset or '' ⇒ zero rows and writes rejected (42501); a non-UUID value errors (22P02). Harness accepts any canonical UUID (UUIDv7 generation is S01). `app_rw` password is random per run. C6 deferred: production TenantTx, 5 s timeout and I/O guard (TEST-068, S01); Gate 1 scanner over real migrations (TEST-013, S01); replica `analytics_ro` path (TEST-014, S13); PgBouncer pooled-transaction isolation (ADR-003 spike); confirming CI logs show the C6 test count (job logs need an authenticated GitHub session; only step conclusions are public).

C4 deferred (updated at C4-CLOSURE: first real CI run DONE, run 47125210175 SUCCESS; updated at C4-FINAL-CLOSURE: required check on `main` DONE (ruleset `protect-main`); still open: `actionlint`): ~~first real CI run (needs a GitHub remote + initial commit, owner action)~~; `actionlint` validation; making the CI job a required check on `main` (branch protection, LLD §17 S00 completion criterion "CI gates required on `main`"); later LLD §15.3 gates (unit/integration tests C5+, migration, RLS, dependency/SCA, security scans TEST-059, feature-matrix TEST-061, SBOM/image signing) and dependency caching.

C3 deferred (R0 LLD §4.4, §15.3 lint gate, to be added when the governed code exists): `eslint-plugin-boundaries` and `dependency-cruiser` (Blueprint-named boundary tools; C3 uses ESLint core `no-restricted-imports`), EMS custom rules `no-tenant-literal`, `no-money-number`, `no-io-in-tenant-tx`, PrismaClient import ban, `queue.add` ban, `$queryRawUnsafe` ban; type-aware linting.

| CKPT-R0-S01-C2 | 2026-12-06 | IMPLEMENTED — locally verified; on `r0-consolidated-release` | S01-C1 MERGED (PR #10 merged 2026-12-06T10:05:21Z as `6d34edc`) and SYNC-04 MERGED (PR #9 merged 2026-12-06T10:00:41Z as `af8b72c`); `main` run on `6d34edc`: `Quality gates` + `Security gates` SUCCESS (2026-12-06T10:06Z), verified via public GitHub API at CKPT-R0-S01-C2. S01 completion criterion "Gate 1 scanner live" MET (Gate 1 runs in the required integration gate on every PR). S00-C8 CLOSED. S01-C2 IMPLEMENTED — locally verified (branch `r0-consolidated-release`, the single R0 integration branch per the owner directive 2026-12-06): `packages/db/migrations/0002_ref.sql` + `.down.sql` (R0 LLD §6.4 row 0002) — the 11 `ref` tables of §6.2.3 verbatim (LLD-R0-DB-054..064) and the S01 reference seeds: 39 permissions + 7 system roles + role grants (§13.1 matrix, §20 frozen lists), SOD-001/SOD-002, 16 module codes (bit_index 0..15 in §20 order), 6 quota codes, 24 retention policies (§6.5, all SEED, OPEN-R0-06). [DERIVED], labelled in the file: module `first_release` (feature matrix + Phase 0 §A.3 module map; informational only), quota unit/period (from the code names), permission descriptions, system-role `name_i18n_key`/`default_scope`, AFTER_EVENT basis where §6.5 gives only a period. Seeds owned by later slices per R0 LLD §17 "Seed" column stay empty here: `ref.event_registry` (S03, generated from packages/contracts), `ref.upload_purposes` (S10), `ref.notification_templates` (S11); `ref.data_dictionary` rows ship with each classified column (§6.5). SOD-002's TENANT_ADMIN exception is a service rule (S08). Tests: `ref-seeds.int.test.ts` (15: exact table set, no tenant_id, frozen-list equality, step-up/class cells, per-role counts, SoD invariants, CHECK ordering, module bits, quotas, retention SEED, slice-owned seeds empty, runtime roles SELECT-only via catalog + real write attempts); `migrate.int.test.ts` derives the latest version from disk; ci-policy guard enforces the new suite unskipped. Local: format, lint, ci-policy, lint-policy, feature-matrix (+capacity), typecheck, build, unit, integration PASS. |
| CKPT-R0-IDEM-STORE | 2026-12-08 | IMPLEMENTED — locally verified; on `r0-consolidated-release` (`ec898fd`); CI UNVERIFIED for `ec898fd` | PostgreSQL IdempotencyStore adapter in @ems/kernel (R0 LLD §8.3, DB-027), 15 integration tests incl. races, tenant isolation and a caught mutation; S02-C1/S03-C1 CI-VERIFIED by PR #13 run 47800188555 on `e46a53c`. CKPT-R0-S03-C2a-PREP: event contract derivation (22 events, 8 open items O1–O8) — C2a/C2b NOT implemented pending decisions. TEST-022 BLOCKED (S05). Next: S04-C1 migration 0005. |
## R0 — CKPT-R0-S04-C1 (2026-12-08)

| Field | Value |
|---|---|
| Status | VERIFIED locally; CI UNVERIFIED |
| Slice | S04 Audit — C1 migration 0005 (C2 AuditFacade, C3 chainer, export BLOCKED) |
| Evidence | CKPT-R0-S04-C1 (2026-12-08) / S04-C1 = migration 0005 audit tables / files: packages/db/migrations/0005_audit.sql + 0005_audit.down.sql (new), packages/db/test/audit-tables.int.test.ts (new, 33 tests), tools/ci-policy/ci-policy.test.mjs (pins the suite) / eligibility: §17 S04 depends on S01 + S03; 0005 DDL references only 0001 objects (`app.current_tenant()`, `app.reject_mutation()`) and the bootstrap roles, no FK into 0004, so S04-C1 does not depend on the open S03-C2a decisions O1–O8 / contract: DB-038..041 copied verbatim from R0 LLD §6.2.4 — line-parity script: 80/80 LLD lines present in order, 0 missing; the only extra lines are the 13-partition DO block; `CREATE FUNCTION app.reject_mutation()` printed inside DB-039 is NOT repeated because §6.4 row 0001 owns it (already applied; re-creating fails) / [DERIVED] CONF-IMPL-R0-05: §6.4/§6.2.7 require "13 monthly partitions + default" in 0005 but name no window; implemented as the month containing the apply time (UTC) + the next 12 (matches the partition-maintenance rule "12 months ahead"), bounds = UTC month starts, names `app.audit_events_yYYYYmMM` per the §6.2.4 comment, each child with the ENABLE+FORCE RLS + tenant_isolation block and no grants — owner may ratify or choose a fixed calendar window / IST bounds / `app.audit_chain_heads` genesis = the §6.2.4 column defaults (last_seq 0, last_hash 0^32); no rows seeded (per-tenant heads are created by their writers). `control.platform_audit_head` genesis row stays OPEN-DECISION (not touched) / tests (as app_rw via transaction-local tenant context, per table): own rows only; cross-tenant SELECT (even WHERE tenant_id = B) = 0; cross-tenant UPDATE = 0 rows on audit_chain_heads, 42501 elsewhere (not granted); cross-tenant DELETE = 0 rows on audit_pending, 42501 elsewhere; B's rows intact; INSERT with another tenant_id = 42501; no context = 0 visible and INSERT 42501; head re-point to B = 42501; direct SELECT on a partition child = 42501; analytics_ro: 0 rows without context, own tenant with context, write = 25006 (read-only role) and 42501 in a forced READ WRITE tx; control_rw/platform_ro 42501 on all 4 tables; exact grant matrix (app_rw: pending SID, events SI, heads SIU, exports SI; analytics_ro: events S); partition layout = RANGE(at), default + 13 contiguous UTC months; row routing current-month child vs DEFAULT; immutability: migrator (owner, NOBYPASSRLS) UPDATE/DELETE/TRUNCATE audit_events and UPDATE/DELETE audit_exports = P0001 EMS_LEDGER_IMMUTABLE, rows intact; app_rw UPDATE/DELETE/TRUNCATE audit_events and UPDATE audit_pending = 42501; 13 CHECK/PK/UNIQUE cases with exact SQLSTATEs; down to 0004 + up (reject_mutation survives; 14 partitions recreated) / MUTATION checks: policy weakened to USING (true) => cross-tenant count > 0, restored and re-verified; removing the audit_events_immutable trigger from 0005 => the immutability test FAILS (1 failed / 32 passed), file restored byte-identical / Gate 1 (TEST-013) zero violations with the 14 partitions / full gate suite PASS locally: format:check, lint, test:ci-policy, test:lint-policy, test:feature-matrix, validate:feature-matrix, typecheck, build, test:unit, test:integration --force (turbo flag; db 142 incl. 33 new, api 26, kernel 23) / Docker: org.testcontainers containers gone after the run (Ryuk), no other containers touched / PERF-R0-01 still UNRESOLVED: ADR-003 burst start refusals per round [999,819,415,0], 0 statement errors, 0 cross-tenant reads (refusals are transaction-start refusals, not statement errors) / CI: last green run 47898888529 is on `ec898fd`; docs commit `ef8353c` (ancestor of this commit, docs only) has no run; this checkpoint is VERIFIED locally, CI UNVERIFIED until PR #13's run on the new head passes. |
| Next action | see NEXT_ACTIONS.md (CKPT-R0-S04-C1) |

## R0 — CKPT-R0-S02-C2a (2026-12-08)

| Field | Value |
|---|---|
| Status | S02-C2 PARTIALLY IMPLEMENTED — S02-C2a VERIFIED locally; CI UNVERIFIED for `11e61e0` |
| Slice | S02 Control plane — C1 migration 0003 (done), C2a TenantGuard + kill-switch pub/sub (done); transitions, approvals, provisioning, API-056..060/069, EVT-001 write, platform audit chainer BLOCKED (BLOCKERS CKPT-R0-S02-C2a) |
| Evidence | commit `11e61e0`; files: packages/modules/control-plane/{domain/capability-policy.ts, application/tenant-status-resolver.ts, application/tenant-guard.ts, infrastructure/redis-control-status.ts, infrastructure/platform-ro-status-source.ts, ports/index.ts, public/index.ts, test/*} (new), eslint.config.mjs (module boundary block), tools/ci-policy/ci-policy.test.mjs (suite pin), pnpm-lock.yaml (importer only, no new third-party package) / tests: unit 116, integration 8 (TEST-043 service level PASS, TEST-045 mechanism PASS) / mutation checks 4/4 caught / full local gate suite PASS / no migration, frozen-contract or kernel file changed |
| Next action | see NEXT_ACTIONS.md (CKPT-R0-S02-C2a) |

## R0 — CKPT-R0-S05-C1 (2026-12-09)

| Field | Value |
|---|---|
| Status | S05 PARTIALLY IMPLEMENTED — S05-C1 VERIFIED locally; CI: CI-VERIFIED for `2f9198c` (PR #13 run 48290354873: `Quality gates` + `Security gates` SUCCESS, 2026-12-09, GitHub Actions API) |
| Slice | S05 Crypto — C1 migration 0006 + `@ems/crypto` (encryptField/decryptField, Class C, KMS adapter, scheduleClassShred 501); rest BLOCKED (see Docs/execution/S05_CRYPTO_ELIGIBILITY.md) |
| Evidence | commit `2f9198c`; files: packages/db/migrations/0006_crypto.sql + .down.sql (new, DDL verbatim LLD DB-018/019, no seed), packages/db/gate1-control-allowlist.json, packages/db/test/{crypto-tables.int.test.ts (new, 7), gate1-allowlist.test.ts, control.int.test.ts (pinned to target 3)}, packages/modules/crypto/** (new), eslint.config.mjs, tools/ci-policy/ci-policy.test.mjs, pnpm-lock.yaml (adds @aws-crypto/client-node 5.0.2, @aws-sdk/client-kms 3.1186.0, @opentelemetry/sdk-metrics dev) / tests: TEST-051 + TEST-052 PASS locally on LocalStack 4.9.2 (digest-pinned) + PostgreSQL 16; mutation checks M1 (context check), M2 (status filter), 0006 partial unique index each caught / gates: `pnpm format:check`, `pnpm lint`, `pnpm test:ci-policy` (19), `pnpm test:lint-policy` (56), `pnpm test:feature-matrix` (19), `pnpm validate:feature-matrix`, `pnpm typecheck`, `pnpm build`, `pnpm test:unit` (crypto 18, control-plane 116), `pnpm test:integration --force` (10/10 tasks: db 149, api 26, kernel 23, control-plane 8, crypto 8), `pnpm install --frozen-lockfile` all PASS locally / derived: CONF-IMPL-R0-07 (8 items) / blocked: blindIndex / JOB-018 / TEST-053 (`normalize()` unspecified, OPEN-DECISION); TEST-054 (no data-dictionary rows in 0001–0005, OPEN-DECISION); PV-01/02 step code (S02 saga JOB-016 → PA-1, OPEN-R0-02; key policy partly specified); key-event platform audit (PA-1); JOB-019 / API-066 / TEST-056 (S03-C2b worker, PJWT, prices OPEN-DECISION); console KMS + dashboard; exit on real KMS (D-4, STAGING ONLY); TEST-022 (purpose label + hashed headers, OPEN-DECISION) |
| Next action | see NEXT_ACTIONS.md (CKPT-R0-S05-C1) |

## Releases

| Release | Status | Start | Completion | Features | Sections done | Last checkpoint |
|---|---|---|---|---|---|---|
| R0 | APPROVED 2026-12-01; baseline FROZEN; implementation IN_PROGRESS — S00 C0..C10 done except vendor-gated items (C10 MERGED; ADR-003 Mode A SELECTED; C8 CLOSED); S00 completion gated on OPEN-R0-03 vendors; S02 IN_PROGRESS (C1 migration 0003 `6d8c9bc`; staging-gated D-4); S03 IN_PROGRESS (C1 migration 0004 `fd1da54`; C2a BLOCKED on O1–O8); S04 IN_PROGRESS (C1 migration 0005; C2/C3/export BLOCKED); S05 IN_PROGRESS (C1 migration 0006 + CryptoFacade `2f9198c`, CI-verified; rest BLOCKED); S06 IN_PROGRESS (C1 migration 0007 `f446e2e`, CI-verified run 48501455268; C2 services BLOCKED on E1–E3, Q1, CF1, O1/O7, S09, S07); S08 IN_PROGRESS (C1 migration 0009 `2463317`, local, CI UNVERIFIED); S09 IN_PROGRESS (C1 migration 0010 `03a2f29`, local, CI UNVERIFIED); S10 IN_PROGRESS (C1 migration 0011 `a6aa0ca` CI-verified run 48554877834; C2 port/adapter/router/probe `1e9b7d7` local, CI UNVERIFIED; seed BLOCKED U1); S11 IN_PROGRESS (C1 migration 0012 `497b7ed` CI-verified; C2a renderer + NotificationFacade.request `ac02050` local, CI UNVERIFIED; seed BLOCKED N1); S12 IN_PROGRESS (C1 migration 0013 `96dc5cf` CI-verified; C2a graph validator `7fdf281`/`0ee3bee` local, CI UNVERIFIED; condition engine BLOCKED W1); S07 IN_PROGRESS (C1 migration 0008 `c3007bb`, CI-verified run 48501455268; rest gated by OPEN-R0-02, PA-1, O1/O7, S06-C2; note I1); S01 PARTIAL (exit assessment CKPT-R0-S01-EXIT; C1 MERGED, C2 MERGED via PR #11 `e834612`, C3 implemented `bc388b0`, C4a rate limiter `f444515` (CI-verified via PR #12), C4b ETag `3f48576` (TEST-023 mechanism-only), C4c idempotency scaffolding `f0b7acd` (TEST-022 blocked), C4d TEST-024 `1fe9a2d`) (S00 previously paused for R1 LLD design, 2026-12-02) | 2026-12-01 | 2026-12-01 | 14 | 20/20 | CKPT-R0-S12-C2a (last sync CKPT-R0-SYNC-05, 2026-12-10; design: CKPT-R0-REM-03) |
| R1 | DESIGN APPROVED / FROZEN; IMPLEMENTATION BLOCKED (BLK-R1-01) | 2026-12-02 | 2026-12-02 | 51 | 20/20 | CKPT-R1-APPROVAL |
| R2a | NOT_STARTED | — | — | 38 | 0/20 | — |
| R2b | NOT_STARTED | — | — | 30 | 0/20 | — |
| R3 | NOT_STARTED | — | — | 33 | 0/20 | — |
| R4 | NOT_STARTED | — | — | 41 | 0/20 | — |
| R5 | NOT_STARTED | — | — | 14 | 0/20 | — |

Per-release detail (sections, DB objects, APIs, events, permissions, tests, ADRs) is appended here when each release starts.

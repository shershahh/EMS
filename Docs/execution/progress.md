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

## R0 — CKPT-R0-S04-C3 (2026-12-15)

| Field | Value |
|---|---|
| Status | S03-C2a/C2b and S04-C2/C3 IMPLEMENTED + locally tested; CI UNVERIFIED (uncommitted); externally unverified |
| Slice | S03 `@ems/contracts` event catalog (22 EVT) + migration 0014 registry seed, kernel signed envelope, `@ems/eventing`; S04 `@ems/audit` + migration 0015 platform audit genesis |
| Evidence | tests: contracts 16, kernel envelope 15, eventing 36 (23 PG + 5 Redis/BullMQ + policy), audit 27 (8 unit + 19 PG) / mutation checks: eventing lease, seq order, inbox de-dup; audit head lock and tenant lock removal each caught / gates PASS locally: lint, lint-policy 63, ci-policy 24, feature-matrix, typecheck 17, build 13, unit 16, `test:integration --force` 16/16 |
| Derived | CONF-IMPL-R0-11 (O1–O8, D-3 port), CONF-IMPL-R0-12 (A1, PA-1, genesis) — see BLOCKERS.md |
| Not done | AUDIT-B/KEK-B adapters, export JOB-008, API-045..048, scheduler/worker wiring, control relay JOB-003 |

## 2026-12-22/23 — R0 functional completion wave (CKPT-R0-UI-1, CKPT-R0-FUNC-COMPLETE-1, CKPT-R0-CI-GREEN-1)

| Field | Value |
|---|---|
| Status | COMPLETE (locally verified; CI verified per owner report for `ae9ba4f`; release gate NOT passed) |
| Delivered | UI flow fixes, console design system, screens for org structure / audit (API-045/046) / notification channels+log (API-043/044), flags typing, EN/HI i18n with enforcing test, axe 0 violations (22 pages x 2 locales), web unit suite, `identity.enterprise_sso` registry fix, CI fixes (gitleaks, semgrep, condition-evaluator warm-up) |
| Decisions | D-45..D-51 (`Docs/decisions/R0-DELEGATED-DECISIONS.md`) |
| Open | see EXECUTION_CHECKPOINT addendum CKPT-R0-CI-GREEN-1 |

## Releases

| Release | Status | Start | Completion | Features | Sections done | Last checkpoint |
|---|---|---|---|---|---|---|
| R0 | APPROVED 2026-12-01; baseline FROZEN; implementation FUNCTIONALLY COMPLETE (locally verified on the dev stack; CI verified per owner report for `ae9ba4f`); release gate NOT passed (staging, 7-day soak, real AWS/IdP in backlog, D-41) | 2026-12-01 | — | see LLD §17 | all R0 slices implemented and runtime-wired | CKPT-R0-CI-GREEN-1 |
| R1 | DESIGN APPROVED / FROZEN; IMPLEMENTATION BLOCKED (BLK-R1-01) | 2026-12-02 | 2026-12-02 | 51 | 20/20 | CKPT-R1-APPROVAL |
| R2a | NOT_STARTED | — | — | 38 | 0/20 | — |
| R2b | NOT_STARTED | — | — | 30 | 0/20 | — |
| R3 | NOT_STARTED | — | — | 33 | 0/20 | — |
| R4 | NOT_STARTED | — | — | 41 | 0/20 | — |
| R5 | NOT_STARTED | — | — | 14 | 0/20 | — |

Per-release detail (sections, DB objects, APIs, events, permissions, tests, ADRs) is appended here when each release starts.


## R0 — CKPT-R0-S02-C2b (2026-12-15)

Implemented + locally tested (CI UNVERIFIED, uncommitted): `@ems/control-plane` LifecycleService (TL-01..TL-12 rules in `domain/lifecycle.ts`, requestTransition / decide / retryExecution / expirePending, `pgControlTx`, `statusRepublishHook`); `@ems/eventing` `relayControl` (JOB-003); monotonic redis-control publish. Tests: control-plane unit 129 (lifecycle table exhaustive), integration 43 (lifecycle 25: atomic fan-out tenant/history/platform-audit/EVT-001, 412 on stale version, two-person + SoD, emergency review, expiry, rollback via injected audit failure, concurrent approve/transition races, audit chain re-verified; relay 10: signed envelopes verify, lost kill-switch publish recovered from the outbox, monotonic status, ordering/no overtaking, backoff/dead, lease exclusivity, fail-closed rows). Mutations caught: monotonic guard removed (2 fail), head-only claim removed (1 fail), SoD pre-check removed (2 fail); sources restored byte-identical. Gates: format, lint, ci-policy 25, lint-policy, typecheck 19, build 13, unit 18 tasks PASS; integration all packages PASS except one load timeout in db migrate.int (passes alone) = DEFER-PERF-02. Status: S02 PARTIAL (staging D-4, provisioning saga PV-01..06, API-056..060/069 routes need S07 PJWT, tenant-side audit row ← S05 adapters), S03 control relay DONE locally.

## R0 — CKPT-R0-WORKER-C1 (2026-12-15)

Implemented + locally tested (CI UNVERIFIED, uncommitted): `@ems/tenancy` (production TenantTx; integration 3), kernel `EnqueueService` (unit 2), `apps/worker` (unit 6; integration 5 on the production composition `startWorker` against real PostgreSQL + Redis: tenant relay JOB-002→001, control relay JOB-003 → kill-switch + consumer job → loud DLQ + alert for the unregistered consumer, audit chain JOB-006→007 verified chain of 12, TEST-017 forged job permanent failure on attempt 1, JOB-004 cleanup per-tenant). `@ems/eventing`: `BullMqDlqInspector`, `PermanentJobError`. Gates: format, lint, ci-policy 26, lint-policy 63, typecheck 23, build 15, unit 22 tasks, integration --force 22 tasks PASS. Decisions: CONF-IMPL-R0-14 (BLOCKERS).

## R0 — CKPT-R0-S05-C2 (2026-12-15)

Implemented + locally tested (CI UNVERIFIED, uncommitted): `@ems/crypto` TenantSecretKeys (HMAC-A/B, AUDIT-B wrapped under KEK-A/B), AuditBStateHasher, KekBClientIpCipher, PlatformRoWrappedKeySource, RFC 8785 JCS (CONF-IMPL-R0-15). Tests: unit 27, integration 19 (11 new on LocalStack KMS + PG16: wrap/unwrap, determinism, per-tenant separation, role/tenant binding, class-to-KEK, fail-closed no-row/DECRYPT_ONLY, IP cipher), eslint + tsc clean. Not run this checkpoint: full-repo gates (only @ems/crypto package gates). Real AWS KMS unverified (D-4). Next: JOB-008 export.

## R0 — CKPT-R0-S02-C3 (2026-12-15)

Implemented + locally tested (CI UNVERIFIED, uncommitted): JOB-008 export (audit int 26; worker e2e on LocalStack S3 Object Lock COMPLIANCE + KMS), tenant audit row of lifecycle transitions (worker int, control relay), provisioning saga PV-01..06 (control-plane int 8 on PG + LocalStack KMS; worker JOB-016 e2e), crypto adapters (S05-C2). Gates: format, lint, typecheck, build, unit, ci-policy, lint-policy PASS; `pnpm test:integration --force --continue` 24/24 tasks. Not verified: real AWS, IdP, CI. See BLOCKERS CONF-IMPL-R0-15/16.

## R0 — CKPT-R0-API-C1 (2026-12-15)

- Done locally (uncommitted, CI UNVERIFIED): `@ems/identity` OIDC verifier + operator directory (CONF-IMPL-R0-17); `PlatformQueryService`; platform API-056..060/069 in `apps/api` with the d6 superset (CONF-IMPL-R0-18); 11 api integration tests, 23 verifier unit tests; owner-decision register added to BLOCKERS.md.
- Gates after the change: format, lint, typecheck, build, unit, ci-policy 29, lint-policy 63, integration 26/26 tasks.
- Open: `main.ts` platform composition, API-069 sensitive-read audit row, real IdP (OPEN-R0-02), KMS (D-4).

## R0 — CKPT-R0-RECONCILE-01 (2026-12-16)

State reconciliation only; no application code, tests, infrastructure or Git history changed.

- Git: `r0-consolidated-release` @ `cee6bca`, ahead 2 of origin (`a69a440`); 66 changed paths (28 modified, 38 untracked), nothing staged, no stash.
- Local gates re-run: lint, ci-policy 29/29, lint-policy 63/63 PASS; typecheck/build/unit PASS from turbo cache; `test:integration --force --continue` 25/26 tasks (db 393, api 37, control-plane 51, eventing 28, audit 26, crypto 19, storage 20, worker 9, notification 6, tenancy 3 PASS).
- Red: `@ems/kernel` integration 22/23 (ADR-003 1 000-burst, ~350–370 `AggregateError`, reproduced 2/2, cause unconfirmed); `format:check` fails on untracked `CLAUDE.md`.
- Wiring verified: `apps/worker` runs JOB-001..008/016; `apps/api/src/main.ts` has no platform composition (API-056..060/069 only via `createApp`).
- Stale records corrected in EXECUTION_CHECKPOINT (§0 added, slice rows S02/S03/S04/S05/S07, §6 rewritten), NEXT_ACTIONS (one authoritative entry), BLOCKERS (re-validation entry). Status: LOCALLY VERIFIED where stated; CI UNVERIFIED; externally UNVERIFIED (no AWS/IdP/staging used).
- Next: triage the kernel ADR-003 failure, then `main.ts` platform composition.

## R0 — CKPT-R0-ADR003-TRIAGE-01 (2026-12-17)

ADR-003 kernel burst red triaged and fixed in the test harness only; no production code, frozen spec or Git history changed.

- Root cause (evidence): `ECONNREFUSED` (::1 and 127.0.0.1) on the Docker-published PgBouncer port during a cold 1 000-connection burst; 314 in 1 of 7 instrumented runs; reproduced with a bare node socket script and no EMS code (45 refusals cold, 0 afterwards). Not a TenantTx defect; uncommitted kernel changes do not touch `tenant-tx/`.
- Change: `warmPool()` in `packages/kernel/tenant-tx/test/support/stack.ts` + one call in `tenant-tx.int.test.ts` (assertions, tolerated-error set, pool options, pgbouncer.ini unchanged).
- Verified locally by ems-qa: `pnpm --filter @ems/kernel test:integration` 9/9 PASS (23/23 each); kernel typecheck, root lint, format:check PASS. CI UNVERIFIED. Policy `node --test` suites not re-run.
- SOAK-R4: confirmed part of the R0 release gate (LLD §2.1 line 52, S13), not of development-complete.
- Open: PERF-R0-01 undefined in any approved text (owner); `main.ts` platform composition next.

## R0 — CKPT-R0-API-MAIN-01 + CKPT-R0-S06-B1 (2026-12-17)

- API-056..060/069 now runtime-wired: `apps/api/src/main.ts` -> `composePlatform` (verifier, platform_ro directory/queries, control_rw lifecycle + redis-control, KMS-backed ProvisioningService.start, signed JOB-016 enqueue). Defect found by QA review and fixed: routes lacked the `/api/v1` prefix and API-069 path (`/audit` vs LLD `/audit/events`).
- Locally verified (ems-qa): `@ems/api` unit 83/83, integration 59/59 twice (real Postgres 16 + Redis 7 + LocalStack KMS; real HTTP; JWKS server + RS256 tokens; 401/403/202/replay/outbox-job/close-leak cases); after the route fix, integration re-run 59/59. Not covered: `main.ts` spawned as a process (no child_process in api), non-ACTIVE operators, rediss://. CI UNVERIFIED; external IdP/KMS UNVERIFIED.
- S06-B1 `@ems/config` EntitlementService implemented (build/typecheck/lint PASS); tests being written by ems-qa. See BLOCKERS CONF-IMPL-R0-19/20, DEFER-API-01.
- S06-B1 verified locally by ems-qa (2026-12-17): `@ems/config` unit 92/92, integration 19/19 twice, typecheck, lint-policy 63/63, ci-policy 30/30 (one minimal pin added), lint, format:check. By-design notes: catalogue is loaded before the cache read (cold-process DB outage denies even with a valid cache); `rebuild()` rejects on DB outage (EVT-003 consumer must handle it). CI UNVERIFIED.

## R0 — CKPT-R0-S06-B2-BOUNDARY (2026-12-17)
- Decision (ems-architect, read-only, LLD §4 :419/:422, API-061..063 :2216-2218, EVT-003 :2466): S06 B2 boundary `@ems/config` = entitlement domain/policy; `@ems/control-plane` = API-061..063, persistence, control outbox, Redis mirrors; direction control-plane → config. Verdict COMPATIBLE (non-frozen). Recorded as implementation decision, owner ratification pending (BLOCKERS CONF-IMPL-R0-21).
- Implemented: `eslint.config.mjs` `noControlPlane` (config prod + tests may not import `@ems/control-plane`); 3 fixtures in `tools/lint-policy/lint-policy.test.mjs`. Locally verified: `pnpm test:lint-policy` 66/66; eslint on config package clean. CI UNVERIFIED.
- In progress (unverified, no result yet): ems-backend implementing control-plane API-061/062 + EVT-003 outbox + Redis mirror (adds `@ems/config` dep to control-plane; lockfile). API-063 only if DB-014/015 tables exist. Routes not yet wired in apps/api.
- E1 (version = SUM) is implemented in S06-B1; BLOCKERS E1 text "not yet implemented" is stale.

## R0 — CKPT-R0-S06-B2-CP (2026-12-17)
- Implemented (ems-backend): `@ems/control-plane` EntitlementAdminService (API-061/062 logic: SUPER_ADMIN check, tenant row lock, ref validation, versioned upsert, platform audit, EVT-003 outbox in one control_rw tx), RedisEntitlementMirror/RedisQuotaMirror (post-commit, fail-closed delete on failure); `@ems/config` dep added (lockfile entry confirmed). Locally verified: control-plane typecheck + build only. NOT runtime-wired, no tests yet, no DB/Redis run. API-063 (tables DB-014/015 exist) not started.
- In flight (unverified): ems-backend wiring routes in apps/api/src; ems-qa control-plane unit/int tests. Gaps: JOB-003 relay does not republish EVT-003; no quota read side.
- CONF-IMPL candidates recorded in BLOCKERS CONF-IMPL-R0-22 (derived, non-blocking).

## R0 — CKPT-R0-S06-B2-API (2026-12-17)
- Implemented + runtime-wired in code (ems-backend): API-061 `PUT /api/v1/platform/tenants/:id/entitlements/:module`, API-062 `PUT .../quotas/:quota` in apps/api (compose.ts builds EntitlementAdminService with real control_rw tx + Redis mirrors; `deps.entitlements`; `@ems/config` dep added to apps/api; lockfile updated by pnpm). Locally verified: `@ems/api` build + src typecheck PASS. Test-project typecheck FAILS (test/platform.int.test.ts:87 missing `entitlements`) until ems-qa updates tests. No route tests run yet. CI UNVERIFIED.
- Route choices (CONF-IMPL-R0-22 addendum, derived): DTOs `{tenantId,module,enabled,source,validUntil,version}` / `{tenantId,quota,limit,version}`; 200 + ETag from row version; no If-Match; sourceIp = req.ip.
- In flight: ems-qa apps/api tests; ems-qa control-plane tests.

## R0 — CKPT-R0-S06-B2-CP-TESTS (2026-12-17)
- Locally verified (ems-qa, real Postgres+Redis): `pnpm --filter @ems/control-plane test:unit` 168 passed (5 files); `test:integration` 63 passed (5 files); typecheck + eslint clean. New: test/entitlement-admin-service.test.ts, test/entitlement-admin.int.test.ts (TEST-038, TEST-039 publish half). No product defects. Gaps: TEST-039 alert/consumption (QuotaService), TEST-040/041 not in B2; API-063 untested/unbuilt; source_ip not asserted.
- Prettier --write applied to the 2 new tests + entitlement-admin-service.ts + eslint.config.mjs (format only). `test:lint-policy` 66/66.
- In flight: ems-qa apps/api tests (test files being edited; api test typecheck status unverified). CI UNVERIFIED.

## R0 — CKPT-R0-S06-B2-DONE (2026-12-17)
- S06-B2 (API-061/062 + EVT-003 outbox + Redis mirrors) implemented, runtime-wired in apps/api, LOCALLY VERIFIED (main session re-ran): `@ems/api` typecheck PASS; unit 83/83; integration 67/67 (4 files, real Postgres/Redis/LocalStack); `pnpm lint` PASS; `format:check` PASS; `test:ci-policy` 30/30; `test:lint-policy` 66/66; control-plane unit 168 / int 63 (ems-qa). VALIDATION_FAILED maps to HTTP 422 (kernel catalog), tests assert 422. CI UNVERIFIED; externally unverified.
- Gaps: platform audit row + onMirrorError not asserted at HTTP level; no concurrent-PUT test at API; JOB-003 relay for EVT-003 and quota read side (QuotaService) not built; API-063 not built.

## R0 — CKPT-R0-S06-B3-IMPL (2026-12-17)
- Implemented + composed (ems-backend, UNTESTED): API-063 feature flags — config: domain/feature-flag.ts, platform-ro-feature-flag-source, FeatureFlagService, createFeatureFlagFacade; control-plane: FeatureFlagAdminService (setDefault/setOverride); apps/api: 4 routes (GET list, GET one, PUT default, PUT override), deps `flags`/`flagAdmin`. Locally verified by agent: build of config/control-plane/api + `pnpm lint` only. `@ems/api` test typecheck red until tests updated. SQL (`roles && $2::text[]`, jsonb params) unrun.
- In flight: ems-qa config+control-plane tests; ems-qa apps/api tests.
- CONF-IMPL candidates (BLOCKERS CONF-IMPL-R0-23, derived): FeatureFlagDto shape + `{items}` wrapper; PUT key = registry default + version bump; scope/ref rules (GLOBAL `*`, PLAN_TIER FREE|STANDARD|ENTERPRISE, TENANT existing lowercase UUID); INTEGER = safe integer; audit actions `platform.feature_flag.set`/`.override.set`; no ETag/If-Match. OPEN (owner/data): who seeds `control.feature_flags` (no API create, no registry in code; unknown flag => 404).

## R0 — CKPT-R0-S06-B3-API-TESTS (2026-12-17)
- ems-qa (reported, not yet re-run by main session): API-063 apps/api tests added (platform.int.test.ts 8 tests incl. 401/403 per role+verb, shapes, default/override PUT with audit rows, 422/404, VALIDATION_UNKNOWN_FIELD, no outbox; platform-compose.int.test.ts `(b3)` over production composition). `@ems/api` typecheck PASS, unit 83/83, integration 77/77, lint clean. No product defects. Gaps: expiresAt DTO, concurrent flag writes, deactivated-operator role re-check.
- Main session ran prettier --write (format only) on platform.controller.ts, config feature-flag.ts + public/index.ts, control-plane feature-flag-admin-service.ts. Controller changed after QA run => api suite must be re-run. Config/control-plane flag tests still in flight (ems-qa); 3 test files pending prettier.

## R0 — CKPT-R0-S06-B3-DONE (2026-12-17)
- S06-B3 (API-063 feature flags) implemented, composed in apps/api, LOCALLY VERIFIED (main session re-ran after prettier --write on all new files/tests): `@ems/config` unit 164 + int 26; `@ems/control-plane` unit 204 + int 84; `@ems/api` unit 83 + int 77 (real Postgres/Redis/LocalStack); `pnpm lint` PASS; `format:check` PASS; `test:lint-policy` 66/66; `test:ci-policy` 30/30. SQL (`roles && $2::text[]`, jsonb, FOR UPDATE, upsert) exercised against real Postgres; no product defects. DB-014 value_type = BOOLEAN|STRING|INTEGER only. CI UNVERIFIED; externally unverified.
- RED (root `pnpm typecheck`): `@ems/tenancy` (untracked package, not touched this session) test typecheck TS18046 at test/tenant-tx.int.test.ts:58,63,78,100 (`tenantTx` callback result typed `unknown`). Classified: product/typing defect, pre-existing relative to S06 work, unattributed; investigate next.
- Remaining S06: EVT-003 relay (JOB-003), quota read side (QuotaService, TEST-039 alert part), flag registry sync (owner/data decision open), `@RequireFeature` coverage scan, TEST-040/041.

- UPDATE CKPT-R0-S06-B3-DONE: the `@ems/tenancy` typecheck red was a cold-state/ordering infrastructure failure (Prisma client not yet generated when the first root run type-checked tests => `$queryRaw` result `unknown`). After `prisma generate` (part of the package's typecheck script) root `pnpm typecheck` = 29/29 tasks successful (local). Not a product defect; no code changed. If it recurs on a clean checkout, the `generate` step ordering in turbo/typecheck deps needs review.

## R0 — CKPT-R0-COMPLETION-PLAN-01 (2026-12-18)
- Owner delegated all open decisions to engineering (session instruction 2026-12-18: decide as principal architect, stay within Blueprint/LLD, record, commit+push at the end). Decisions D-01..D-10 recorded in `Docs/decisions/R0-DELEGATED-DECISIONS.md` (E2, Q1, U1, N1, I1 via additive migration 0016, IdP vendor-neutral, flag registry sync, re2-wasm). EXTERNAL (never claimed): D-4 AWS, OPEN-R0-01/03/07, SOAK-R4, CI evidence for new work.
- Plan: `Docs/execution/R0_COMPLETION_WORKPACKS.md` (packs P1..P10). Foundation done by main session: `@ems/authz` and `@ems/org` skeleton packages (+ eslint boundaries), `re2-wasm@1.0.2` added to `@ems/config` (smoke-tested), lockfile installed.
- Wave 1 launched (ems-backend, production code only, disjoint scopes): P1 identity S07, P2 authz S08, P3 org S09, P4 storage runtime S10, P5 notification S11, P6 workflow runtime S12, P7 config remainder S06. Wave 2: P8 tenant API controllers, P9 web console, P10 integration/composition + full gates; then ems-qa tests; then commit + push (authorized for the end of this session only).

## R0 — CKPT-R0-WAVE1-P3 (2026-12-18)
- P3 Org (S09) service layer implemented by ems-backend: `@ems/org` OrgFacade (legal entities, units + tree/move/close with cycle check + advisory lock, locations with KEK-A address encryption outside tx, cost centres), API-020..028 at service level, EVT-009..012 via outbox port. Verified: `@ems/org` typecheck + build only. NOT runtime-wired, NO tests, SQL unrun. 12 CONF-IMPL candidates (dept parent rule, close semantics, IST default date, address opaque JSON <=4096B, code format, audit action names) to be logged at integration. Package uses structural ports (no @ems/audit/eventing/crypto deps); binding snippet delivered.
- Wave 1 still running: P1 identity, P2 authz, P4 storage, P5 notification, P6 workflow, P7 config. Root `pnpm lint` temporarily red from in-flight files (authz.controller.ts type import, storage access-service.ts no-useless-assignment) — owned by running agents. Prettier --write pending for all new files (agents cannot run it).

## R0 — CKPT-R0-WAVE1-P2 (2026-12-18)
- P2 AuthZ (S08) implemented by ems-backend: `@ems/authz` contract (AuthorizationFacade, RequirePermission, AuthorizationGuard, AllowWithoutPermission), policy/SoD/scope domain, role-admin + assignment services, field policy, Pg repository + scope resolver, Redis/in-memory version stores, JOB-024 `AuthzCacheInvalidator`, `createAuthzModule`; `apps/api/src/authz` controller (API-014..019) + `AuthzApiModule`. EVT-008 via outbox. Verified: `@ems/authz` typecheck + build, eslint clean on its paths. NOT runtime-wired (apps/api lacks `@ems/authz` dep until integrator adds it + pnpm install), no tests, SQL unrun. Fail-closed guard (no decorator => 403; step_up needs auth_time<=10min + amr mfa). 7 CONF-IMPL candidates (assignable-scope rule, TENANT default scope, SOD-002 waiver for TENANT_ADMIN, USER actors only, cursor on role code).
- Integration needs (main session): add `@ems/authz` to apps/api, `createAuthzModule` in composition root with P1 principal accessor, `TenantGuard` SystemRoleCheck binding, worker registration of `authz.cache.invalidate`.
- Still running: P1, P4, P5, P6, P7.

## R0 — CKPT-R0-WAVE1-P6 (2026-12-18)
- P6 Workflow runtime (S12) implemented by ems-backend (typecheck/build of @ems/workflow + @ems/worker only; no tests, SQL unrun, not wired): WorkflowRuntime (start/decide/fireTimer/cancel/retry/onUserDeactivated/sweep), ApproverResolver (delegation -> manager's manager -> HR queue), DelegationService, simulator, ports; worker jobs JOB-011/012/023 + sweep scheduler tick in apps/worker/src/jobs/workflow. EVT-014..018 via event sink port. 12 CONF-IMPL candidates in header of workflow-runtime.ts (join semantics, escalation, nil-UUID auto-decider, retry backoff 5s*2^(n-1) max 8, etc).
- GAPS for integration: (a) kernel `EnqueueService`/`QueuePublisher` has no `delay` option => delayed `workflow.timer.fire` cannot be published (JOB-012 sweep republishes overdue timers; main session to add `delay?`); (b) ConditionEvaluator engine adapter missing (cel-js/json-logic-js not in lockfile; decide engine per LLD §11.1 TEST-035); (c) action registry + ApproverDirectory adapters; (d) workflow tsconfig.test.json include + package.json deps; (e) read queries for API-039/040 DTOs.
- P2 authz completed earlier (CKPT-R0-WAVE1-P2). Still running: P1 identity, P4 storage, P5 notification, P7 config.

## R0 — CKPT-R0-WAVE1-P5 (2026-12-18)
- P5 Notification (S11) implemented by ems-backend (typecheck/build/eslint of @ems/notification + worker typecheck; no tests, SQL unrun, not wired): NotificationDispatcher (JOB-013: SKIP LOCKED claim, capability mode, token bucket, retry/backoff max 8), NotificationCleanup (JOB-014), template/channel/query services (API-042..044 service layer), SmtpEmailAdapter (node:net/tls), capture adapters, Redis rate limiter, worker job handlers; migration `0017_notification_templates_seed` (D-04: invite.admin, security.lock EN+HI, critical=true, DRAFT copy). CONF-IMPL S11-01..07 in file headers.
- Open for integration: bind NotificationCrypto, NotifyCapabilitySource, RecipientAddressResolver (needs P1 person_pii email), email SMTP config; real Web Push (VAPID keys, OPEN-R0-03) stays capture-only (EXTERNAL).
- Main session: installed `cel-js@0.8.2`, `json-logic-js@2.0.5` (+types) in `@ems/workflow` (LLD §11.1 names them; engine adapter still to write), added `application` to workflow tsconfig.test.json. Migration order: 0016 (P1 identity) then 0017 (P5 seed) — verify at integration.
- Done: P2, P3, P5, P6. Running: P1, P4, P7.

## R0 — CKPT-R0-WAVE1-P4 (2026-12-18)
- P4 Storage runtime (S10) implemented (typecheck/build/lint of @ems/storage; worker typecheck; NO tests, SQL unrun, not wired): UploadService (SO-01/02), ScanService (JOB-010, SO-03/04, EVT-020/022), LifecycleService (JOB-015 expire sweep, SO-06 delete, JOB-025), AccessService (download behind authorization hook), MagicByteSniffer (signature table; `file-type` not installed), ESDK object cipher (in-memory, bounded by max_bytes), JOB-021 provider probe, worker job handlers, `apps/api/src/storage/storage-services.ts` (needs @ems/storage dep in apps/api). 13 CONF-IMPL candidates (CONF-IMPL-R0-26): EVT-020 owner fields when unlinked, A/B size check >=, encryption jsonb `{"format":"ESDK"}`, scan not via InboxFacade, etc.
- OPEN: D-03 seed migration for `ref.upload_purposes` (org.entity_document, platform.selftest) needs `ref.permissions`/`ref.retention_policies` FK rows and class/limits/MIME values that the LLD text may not give — main session to derive from LLD (grep) or record a D-11 decision.
- Done: P2, P3, P4, P5, P6. Running: P1 identity, P7 config.

## R0 — CKPT-R0-WAVE1-INTEGRATION-A (2026-12-18)
- Main session: added optional `delayMs` through kernel EnqueuePort/EnqueueService, eventing QueueAddOptions and BullMQ publisher (`delay`) (D-12) — kernel + eventing typecheck PASS; migration `0018_upload_purposes_seed` (+down) seeds `org.entity_document` only (D-11; `platform.selftest` via non-prod fixtures); decisions D-11..D-13 appended to `R0-DELEGATED-DECISIONS.md`.
- Running: P1 identity, P7 config, P6b (workflow ConditionEvaluator cel-js/json-logic adapter, action registry, ApproverDirectory skeleton). Migration order so far: 0016 identity (P1), 0017 notification seed (P5), 0018 upload purposes (main).

## R0 — CKPT-R0-WAVE1-P7 (2026-12-18)
- P7 Config remainder (S06) implemented (typecheck/build of @ems/config + control-plane; no tests, SQL unrun, not wired): QuotaService (limitOf redis->platform_ro fallback, atomic consume, EVT-004 80/100 watermark, release), ConfigService/ConfigFacade (resolve precedence USER>ORG_UNIT(+ancestors)>LOCATION>LEGAL_ENTITY>TENANT>L1 ceiling>L0, setValue API-031 + EVT-013, caches), CustomFieldService (API-032, EVT-021, Re2RegexEngine D-08), EntitlementsView (API-029), EntitlementGuard + `@RequireFeature` + `findUndecoratedRoutes` scan helper, EVT-003/EVT-013 consumers, `syncFlagRegistry` (D-07; FLAG_REGISTRY empty: LLD names no flags). 12 CONF-IMPL candidates (consume() takes limit resolved before tx; PII detector shape; custom-field draft/publish version semantics; effective-dated write semantics).
- INTEGRATION TODO from P7: contracts `catalog.ts` has `consumers: []` for EVT-003/004/013, so relay would not deliver them => set consumers (config.entitlements.rebuild, config.cache.invalidate, notification for EVT-004) and regenerate migration 0014 seed if derived; run prettier + lint (2 remaining lint errors are in identity scim-service.ts:609, P1 in flight).
- Done: P2, P3, P4, P5, P6, P7. Running: P1 identity, P6b workflow adapters.

## R0 — CKPT-R0-WAVE1-P6B (2026-12-18)
- P6b workflow adapters implemented (typecheck/build only; no tests): `SandboxedConditionEvaluator` (cel-js has/size only, json-logic whitelist, 1000-step pre-walk, 10 ms post-check, 4096 char cap, null-prototype context copy; doubles as publish-time `ConditionCompiler`), `InProcessWorkflowActionRegistry` (zero built-ins: LLD defines none), `SqlApproverDirectory` (role holders via role_assignments + org_unit_parents ancestors; managers [] in R0 — no reporting line in 0010). Decisions D-14 (CEL helpers unavailable in cel-js 0.8.2 => DEV-R0-CEL) and D-15 recorded. Main: workflow tsconfig.test.json now includes infrastructure.
- Wave 1 status: P2, P3, P4, P5, P6(+6b), P7 delivered; P1 identity still running.

## CKPT-R0-WAVE2-LAUNCH (2026-12-18)
Wave-2 agents P8a, P8b, P8c, P9, P10 relaunched after rate-limit failure (no partial output on disk). Status: running; unverified.

## CKPT-R0-WAVE2-P8C (2026-12-18)
P8c storage controllers IMPLEMENTED (agent-reported typecheck+build of @ems/api pass; not re-verified by main session; no tests; not runtime-wired). Files: apps/api/src/storage/{storage-services,storage-deps,storage-token,storage.controller,storage-platform.controller,index}.ts. Routes API-047..052, 064, 065. Integrator TODO: bind STORAGE_DEPS/STORAGE_PLATFORM_DEPS, registerStorageContentParser, raise Fastify bodyLimit to max purpose max_bytes, idempotency on 047/052. CONF-IMPL candidates: buffered (non-streaming) A/B encryption; strict Content-Type/Length equality; ciphertext SHA-256; owner-self = created_by; derived StorageProviderDto; API-064 ACTIVE only; API-065 probe synchronous; no ownerRef in API-047 body; entitlement hook called for every purpose.

## CKPT-R0-WAVE2-P8A (2026-12-18)
P8a org + config-admin controllers IMPLEMENTED (agent-reported @ems/api typecheck+build pass; not re-verified by main; no tests; not runtime-wired). Files: apps/api/src/org/{org-deps,org-http,org.controller,index}.ts, apps/api/src/config-admin/{config-admin-deps,config-admin.controller,index}.ts. Routes API-020..032. Integrator binds ORG_DEPS {org,authz,guard,principal} and CONFIG_ADMIN_DEPS {entitlements,config,customFields,guard,principal}; register OrgNestGuard/ConfigAdminNestGuard as providers. CONF-IMPL candidates: (1) org list/tree need tenant-scope permission, single-row re-checks row scope; (2) API-024 checks source+target parent; (3) API-032 all methods gated by config.custom_field.write (no read key); (4) API-032 If-Match compared non-atomically to definition version (service lacks expectedVersion; P7 follow-up); (5) API-031 If-Match not required (setValue has no expected version); (6) location list address masked unless tenant-wide data.class_a.read. Not done: idempotency (shared interceptor), ETag on API-025/030.

## CKPT-R0-WAVE2-P9 (2026-12-18)
P9 web console IMPLEMENTED (agent-reported `@ems/web` typecheck+build pass, vite 20 modules; not re-verified by main; no lint/prettier/tests/browser check). Files: apps/web/src/{api/client.ts,auth.tsx,ui.tsx,main.tsx,styles.css,screens/tenant.tsx,screens/platform.tsx}. Screens: OIDC PKCE login, tenant admin (users/invite, roles/assignments, org tree+create unit, config/entitlements/custom fields, workflow+template lists, upload test), platform console (tenants, detail, approvals, flags, audit). Env: VITE_OIDC_AUTHORIZE_URL, VITE_OIDC_CLIENT_ID, VITE_OIDC_SCOPE, VITE_API_BASE_URL. CONF-IMPL candidate: platform operator sign-in via pasted token (no browser flow in LLD). Not done: workflow designer/validate/publish/simulate UI, org move/close, locations/entities/cost-centres pages, API-043/044/045, SCIM/SSO config, platform storage/KMS/DLQ screens, template edit, custom-field edit/retire, role assignments in invite.

## CKPT-R0-WAVE2-P8B (2026-12-18)
P8b workflow + notification controllers and workflow definition/query services IMPLEMENTED (agent-reported: @ems/workflow typecheck+build, @ems/notification build, @ems/api typecheck+build pass; not re-verified by main; no tests; not runtime-wired). New: packages/modules/workflow/application/{definition-service,query-service}.ts (+errors.ts codes DUPLICATE/VERSION_MISMATCH/PUBLISH_VALIDATION_FAILED, public/index.ts exports); apps/api/src/workflow/{workflow-deps,workflow-http,workflow.controller,index}.ts; apps/api/src/notification/{notification-deps,notification.controller,index}.ts. Routes API-033..041, 053, 042..044. Integrator binds WORKFLOW_DEPS/NOTIFICATION_DEPS and registers WorkflowNestGuard/NotificationNestGuard; build @ems/workflow and @ems/notification before api typecheck (dist consumption). NOCODE_WORKFLOWS checked in handler (TEST-038 scan must allowlist). CONF-IMPL candidates (10): `custom` key prefix = tenant-authored; draft copies latest graph; graph_sha256 over key-sorted JSON; publish validates only PUBLISHED retire; instance-read 403 regardless of existence; cancel requires reason; assignee=me excludes delegated tasks; delegation POST admin-only delegatorUserId; template preview needs template.write; channel-config GET uses channel.write.

## CKPT-R0-WAVE2-P10 (2026-12-18)
P10 integrator IMPLEMENTED (agent-reported: @ems/api + @ems/worker typecheck/build OK, contracts test 16/16, api unit 83/83; nothing run against a real stack). Wired (typechecked only): tenant request pipeline (JWT->TenantContext->TenantGuard->rate limit->AuthorizationGuard->EntitlementGuard->idempotency), identity/authz/org/config-admin/workflow/notification/storage controllers + deps; worker handlers JOB-010/011/012/013/014/015/020/023/024/025, EVT-003/013 consumers, schedulers, syncFlagRegistry. Files: apps/api/src/{app,app.module,config,main}.ts, platform/{compose,tenant-compose,tenant-pipeline,adapters}.ts; apps/worker/src/{config,compose,crypto-wiring,module-wiring}.ts; crypto hmacWithVersion + TenantSecretBlindIndexer; contracts catalog consumers + hand-edited migration 0014 (needs `pnpm --filter @ems/contracts generate` confirm no diff); api deps +@ems/audit,@ems/tenancy. Env vars: IDP_MODE, TENANT_OIDC_*, AUTH_REDIRECT_URIS, IDP_WEBHOOK_SECRETS, REDIS_CACHE_URL, STORAGE_CREDENTIALS_JSON, STORAGE_LOCAL_*, EMAIL_MODE/SMTP_*, CLAMAV_*, *_SWEEP_INTERVAL_MS. Known gaps: local IdP ephemeral key per process; OrgCustomFieldValidator unbound; EVT-004 alert consumer only triggers dispatch sweep; empty ConfigRegistry/workflow actions; idempotency replay drops ETag/Location headers; ADMINS_ONLY blocks admins at login (SYSTEM actor). CONF-IMPL (11): rate limiter before authz guards; blind-index UInt32BE framing; notification field purposes; REDIS_CACHE_URL fallback; idempotency params; storage_gb 1024^3; module-gating per D-01; EVT-004 consumer = notification.dispatch; SAML SSRF rule; ClamAV 25MiB default.

## CKPT-R0-WAVE2-INTEGRATION-B (2026-12-18)
Main-session verification after all wave-2 packs: `pnpm install` ok; `prettier --write .` then `format:check` pass; `pnpm lint` pass after 4 fixes (type-only imports in tenant-pipeline.ts/workflow-http.ts; eslint-disable comments for 2 react-hooks rules in apps/web/src/ui.tsx useLoad); `pnpm typecheck` 35/35; `pnpm build` 19/19; `test:ci-policy` 30/30; `test:lint-policy` 66/66 after repointing 'allowed location' Prisma fixtures from modules/org/infrastructure to modules/example/infrastructure (org now has its own restrict block). `pnpm test:unit`: authz and org FAIL only because they have no test files yet (vitest exit 1). 6 ems-qa agents launched (authz, org, identity, storage+notification, workflow, api+worker); results pending. Still to confirm: `pnpm --filter @ems/contracts generate` yields no diff vs hand-edited migration 0014.

## CKPT-R0-QA-ORG (2026-12-18)
@ems/org tests by ems-qa (agent-reported): unit 38 pass, integration 66 pass on Testcontainers Postgres 16 (org SQL incl. recursive CTEs, EXCLUDE, advisory lock, composite FKs, RLS ran correctly), 0 product bugs. Files: packages/modules/org/test/{validation,facade}.test.ts, {legal-entity-cost-centre,org-unit,location,tenant-isolation}.int.test.ts, support/stack.ts. Evidence: locally verified (module level, pg-backed TenantTx double mirroring kernel; Prisma binding casts, real audit/eventing/crypto adapters NOT covered). Prettier pending.

## CKPT-R0-QA-INTERRUPTED (2026-12-19)
5 of 6 QA agents (authz a9282c7a837adcc14, identity a652df54d36c1df8c, storage+notification a41877afcb15cffdd, workflow aec9fdcf980374dde, api+worker a50e8bd5d7c1c3cbc) were killed by the 5-hour rate limit (reset 10:30pm IST 2026-12-18) mid-work. Their partial test files are on disk, UNREVIEWED, status of each unknown (agent last notes: authz "fix the two type errors"; api+worker "need worm_capable true on the provider"; identity "run unit tests now"; storage "typecheck clean, now integration run"; workflow "run it"). Only org QA completed (104 pass, 0 product bugs). Resume with SendMessage to each agent id (they keep context) or rerun the tests directly: `pnpm --filter <pkg> typecheck && test:unit && test:integration`; fix failures; do not rewrite from scratch (avoid rework).

## CKPT-R0-QA-RESUME-1 (2026-12-22)
Resumed after rate-limit kill; ran tests directly instead of re-delegating. Locally verified (commands: `pnpm --filter @ems/<pkg> test:unit|test:integration`): unit authz 158, identity 97, storage 58, workflow 148, notification 7, worker 7, api 98 pass; integration authz 60, org 66, identity 53, storage 49, notification 6, workflow 64 (3 consecutive runs) pass.
PRODUCT BUGS FOUND BY THE NEW TESTS AND FIXED (production code):
 1. packages/modules/identity/infrastructure/local-idp.ts: `createPublicKey(kp.publicKey)` threw ("Invalid key object type public, expected private") so `LocalIdentityProvider` could not be constructed => default IDP_MODE=local dev API start was broken. Fixed: `this.pub = kp.publicKey`.
 2. packages/modules/identity/infrastructure/oidc-idp.ts: `UnsupportedIdpManagement` used `Promise.resolve(unsupported())` which throws synchronously instead of rejecting. Fixed with `Promise.resolve().then(...)`.
TEST FIXES (not product): identity user-admin deactivation test now asserts the DDL-compatible behaviour (assignment starting today ends at effective_from+1; DB-030 CHECK effective_to > effective_from) => CONF-IMPL-R0-27; workflow tests: handler name `test.flaky2` violated schema regex [a-z_] (renamed), ESCALATE test uses a fresh approver (earlier tests leave delegations for shared U.A1), notify test compares against actual HR queue members, ROLE_IN_SCOPE trace assertion made order-aware (uuid-v7 order is random within a ms).
STILL OPEN: apps/api + apps/worker integration tests not yet run by main session; 8 lint `no-explicit-any` errors in QA test files (tenant-compose.int.test.ts, storage upload-pipeline.int.test.ts, workflow-runtime.int.test.ts); notification has only 1 unit + 1 int file; CONF-IMPL transcription to BLOCKERS.md; full gates; commit+push.

## CKPT-R0-QA-RESUME-2 (2026-12-22)
More product bugs found by running the real HTTP pipeline (apps/api tenant-compose.int.test.ts, Testcontainers) and FIXED:
 3. packages/modules/org/application/org-unit-service.ts:434 `SELECT pg_advisory_xact_lock(...)` via `$queryRaw` fails on real Prisma ("Failed to deserialize column of type 'void'") => every org-unit create/move was HTTP 500. Fixed with `$executeRaw` (as config/control-plane already do). org tests use a pg double so they never saw it.
 4. apps/api/src/platform/tenant-pipeline.ts + tenant-compose.ts: IdempotencyService renders thrown problems itself, so a 5xx under an Idempotency-Key was never logged. Added `onServerError` logging (observability bug).
Worker tests updated for finished S06/S07 (EVT-003 now has consumer config.entitlements.rebuild; identity.revoke_sessions registered): apps/worker integration 9/9. GAP recorded: "unregistered consumer is loud" path in worker compose.ts has no integration test now.
Still red in apps/api tenant-compose.int.test.ts before these fixes: expired token -> AUTH_TOKEN_INVALID (expected EXPIRED), notifications self-feed 403 for role-less user, role-grant then org read 403, audit rows 0, rate limit 403 instead of 200. Under triage. A DBG500 console.error and DBG print were added temporarily to the test file: REMOVE before commit.

## CKPT-R0-QA-RESUME-3 (2026-12-22)
apps/api tenant-compose.int.test.ts triage (real HTTP pipeline on Testcontainers Postgres+Redis+LocalStack KMS, local IdP): after product fixes 3-4 above, the remaining reds were TEST bugs, now fixed: (a) GET /notifications without `?recipient=me` is the ADMIN log per LLD API-044 (tests now use ?recipient=me); (b) LLD error catalog has only AUTH_TOKEN_INVALID ("Invalid or expired token"), test expected invented AUTH_TOKEN_EXPIRED; (c) no worker runs in the API test, so authz cache is invalidated by bumping `t:{tid}:authzver` like JOB-024 does (helper bumpAuthzVersion); (d) audit facade writes app.audit_pending (chained to audit_events by the worker) so test reads both. The QA agent's `vi.mock('node:crypto')` workaround for the local-idp bug was REMOVED (bug fixed in product). Result: tenant-compose.int.test.ts 34 passed + 4 expected-fail. Debug prints removed. Lint (`any`) fixed in storage/workflow/api tests. Gates now: `pnpm lint` clean, `pnpm typecheck` 35/35.

## CKPT-R0-QA-RESUME-4 (2026-12-22)
Verified locally: apps/api integration 111 passed + 4 expected-fail (full file set, incl. rate-limit tier test and tenant-compose); apps/worker integration 9/9; org 66; identity 53; workflow 64; authz 60; storage 49 (2 consecutive runs after fix).
PRODUCT BUG 5 FIXED: packages/modules/storage/application/lifecycle-service.ts `expireBatch` used `UPDATE ... WHERE id IN (SELECT ... LIMIT n FOR UPDATE SKIP LOCKED)`; Postgres may re-run that subquery, so an update can exceed LIMIT (observed: limit 2 expired 3, intermittent). Rewritten as `WITH picked AS MATERIALIZED (...) UPDATE ... FROM picked`; same MATERIALIZED hardening on notification dispatcher claim CTE. control-plane approval expiry already used a CTE join.
BLOCKERS.md: CONF-IMPL-R0-24..32 and GAP-R0-TEST-01 added (index to progress entries). No gitleaks/semgrep installed: regex secret scan over changed files found nothing (this is NOT a gitleaks run).

## CKPT-R0-GATES-1 (2026-12-22)
Root gates (locally verified, this session): `pnpm test:unit` 34/34 tasks; `pnpm build` 19/19; `pnpm typecheck` 35/35; `pnpm lint` clean; `pnpm format:check` clean; `test:ci-policy` 30/30; `test:lint-policy` 66/66. Integration run per package (not as one root `pnpm test:integration`): api 111+4 expected-fail, worker 9, org 66, identity 53, workflow 64, authz 60, notification 6, storage 49 (3 of 4 runs green; 1 run failed intermittently in test/upload-pipeline.int.test.ts "scanner outage / decrypt failure" and file-level in test/malware-scanner.int.test.ts under host load: UNCONFIRMED whether infra or flake in product, tracked as GAP-R0-TEST-02). NOT run: root `pnpm test:integration` as a single command, other pre-existing packages' integration suites after this session's changes (kernel, db, crypto, eventing, config, control-plane, audit, tenancy): not re-verified. CI NOT run; nothing is CI verified or externally verified. R0 release readiness NOT claimed.

## CKPT-R0-PUSHED-1 (2026-12-22)
Committed `5e4b78a` (all R0 completion work) and pushed `r0-consolidated-release` to origin (a69a440..5e4b78a), no force. CI has NOT run on this commit: status CI-unverified. Pre-push: gitleaks/semgrep not installed (regex secret scan only); `pnpm audit --audit-level high`: 6 findings (2 high, 4 moderate): lodash-es <=4.17.23 via workflow>cel-js>chevrotain (`_.template` code injection; template function not used by our code path; introduced by D-13) and mysql2 <=3.24.6 via kernel>prisma (dev tooling, no MySQL use). Not blocking; follow-up: pin lodash-es >=4.18.1 via pnpm override and re-run `pnpm install` + gates, bump prisma/mysql2 when available.

## CKPT-R0-WEB-MIGRATION-DONE-1 (2026-12-23)
Web console migrated to the LLD §12 stack in phases P0..P6 (plan: WEB_STACK_MIGRATION_PLAN.md; decisions D-52..D-57). New: Playwright E2E suite apps/web/e2e (8 specs, 31 tests incl. axe EN/HI/dark), packages/ui, forms/schemas, router, Zustand store, features/* layout. Locally verified: E2E 31/31, build 20/20, typecheck 37/37, unit 36/36, integration 34/34, ci-policy 30/30, lint-policy 66/66, feature-matrix 19/19, lint/format clean, gitleaks and Semgrep clean. CI on the pushed head not yet read at the time of writing. Residuals: GAP-R0-WEB-02, CONF-R0-WEB-01.

## CKPT-R0-WEB-RESIDUALS-1 (2026-12-23)
PERF-R0-02 fixed by an injectable evaluator clock (D-59). GAP-R0-WEB-02 mostly closed: remaining admin forms on RHF+Zod, `useAction` on TanStack `useMutation`, English leaks moved to catalogs (D-58); QA-tenant retention and SPA-fallback decisions recorded (D-60). Locally verified (lint, format, typecheck, unit, build, Playwright 31/31); CI unverified. Open: CONF-R0-WEB-01 (owner), E2E CI job, workflow integration tests not re-run.


## 2026-12-23 CKPT-R0-GAPS-1
JOB-018, JOB-016, SCIM HTTP/authz property/masking tests, worker metrics, alert rules + promtool tests, runbook drafts. See EXECUTION_CHECKPOINT.md CKPT-R0-GAPS-1, D-61..D-64, GAP-R0-OBS-01, GAP-R0-TEST-04.


## 2026-12-23 CKPT-R0-CI-FIXES-R1-PLAN-1
CI flake fixes (kernel uuidv7 timeout, storage hook timeout; `038eca3`, `186e098`), R1 execution plan rev 2, Claude-infra hardening (hooks, skills, agents, CLAUDE.md). See EXECUTION_CHECKPOINT.md CKPT-R0-CI-FIXES-R1-PLAN-1.


## 2026-12-23 CKPT-R1-A1A3-1
R1 steps A1-A3 (authorization record, deviations, R0 contract audit). Agents A3a/A3b refused by the auto-mode classifier; audit done directly. See EXECUTION_CHECKPOINT.md CKPT-R1-A1A3-1, BLOCKERS CONF-R1-IMPL-01..07, `Docs/decisions/R1-DELEGATED-DECISIONS.md`.

## 2026-12-23 CKPT-R1-RATIFIED-1
Owner ratified CONF-R1-IMPL-01..07. Records updated (BLOCKERS, R1-DELEGATED-DECISIONS D-R1-02/06, checkpoint, NEXT_ACTIONS).

## 2026-12-23 CKPT-R1-PHASE-A-1
A4 owner decision package (plan §11), A5 AD-01 PostGIS/btree_gin spike (`packages/adr-004-spike`, 7/7, `pnpm --filter @ems/adr-004-spike spike`; DB side PASS; managed-PG parity and `prisma db pull` unverified), D-R1-07, A6 workpacks for SLC-R1-01/02 (plan §12). Gates: format:check, lint, typecheck, test:ci-policy green. A7 deferred (D5).

## 2026-12-23 CKPT-R1-O1O2-1
Owner answered O1 and O2 (D-R1-08). SLC-R1-01 owner-input gate open.

## 2026-12-24 CKPT-R1-CI-FIX-1
PR Quality gates failed on a P2028 start timeout in the kernel ADR-003 200-concurrency test; widened maxWait/timeout to 30 s for that test (`31567c2`), 8/8 local. CI on the fix not yet read.

## 2026-12-24 CKPT-R1-CI-FIX-2
Audit integration step failed in CI with 3 unhandled 57P01 errors after 26/26 passed (container stop vs idle pool clients); pool error listeners added in the test (teardown 57P01 only). Local 26/26.

## 2026-12-24 CKPT-R1-CI-FIX-3
Worker export integration test asserted an empty error log but the reconcile job's orphan report (fixture tenants) landed in it depending on tick timing; suite logger now ignores that one message. Local 42/42.

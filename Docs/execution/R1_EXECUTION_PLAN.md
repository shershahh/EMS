# EMS — R1 Execution Plan (rev 3, 2026-12-23: APPROVED by owner instruction; steps A0-A3 DONE; see §9 and §10)

Status: **PROPOSAL for owner approval. No R1 code has been written.** Sources read in full for this plan: R1 LLD §1–2, §4.3–4.4,
§6.4–6.5, §15.3, §16.2–16.4, §17 (`Docs/master/EMS_LLD_R1_v1.0.md`, APPROVED/FROZEN 2026-12-02), `EMS_LLD_Master_Index.md`,
Blueprint v5.1 §8.1–8.6 (pp. 37–39), `Docs/execution/{EXECUTION_CHECKPOINT §7, BLOCKERS BLK-R1-01}`, `.claude/*`. Not re-read line by
line: R1 LLD §5.4 domain details, §6.2 DDL, §7 API catalog, §9 events, §13 security — each slice's Definition-of-Ready step reads
its own sections first (Step A-slice below). Nothing in this plan changes scope: R1 = exactly the 51 features tagged R1 in
Blueprint §14 / R1 LLD §2.1.

All numbers below (51 features, 118 REQ, 15 slices SLC-R1-01..15, migrations 0101..0117, 56 new tables, EVT-001..033,
LLD-R1-ADR-001..005) are quoted from the LLD, not recomputed. **No calendar dates are given**: the Blueprint window is weeks 7–16
for a team of 8–10 engineers (BP §8.1/§8.2); this environment is one owner plus AI agents, so the plan is ordered by dependency, not time.

## 1. Gate status (BLK-R1-01) — what is true today

BLK-R1-01 clears when (checkpoint §7): (1) R0 release gate passed; (2) R1 slice entry gates hold; (3) AD-01 PostGIS spike before
SLC-R1-07; (4) explicit owner authorization to implement R1.

| Gate | Status 2026-12-23 | Evidence |
|---|---|---|
| (4) owner authorization | **Given in chat 2026-12-23**: "R0 complete ho gaya hai. Ab R1 start karna hai." To be recorded (A1). | owner message |
| (1) R0 release gate | **Not passed on paper.** Locally verified + CI green (owner-reported); 7-day staging soak (BACKLOG-R4-SOAK-01), real AWS (BACKLOG-R4-AWS-01), IdP vendor are backlog (D-41); GAP-R0-OBS-01 (most metrics unemitted) open. | BLOCKERS, checkpoint |
| (2) slice entry gates | per slice, §5 below; several need owner inputs | R1 LLD §17, §16.3 |
| (3) AD-01 spike | not run | — |

Plan decision (needs owner confirmation, step A1): treat (4) as the owner's **explicit exception** to (1) — R1 engineering may start
now, while the R0 gate items stay recorded as backlog and **block R1's own release gate** (R1 cannot be released, and BP §8.1 requires
the previous release's gate + 7 green staging days anyway). We must never write "R0 release gate passed" anywhere.

Repository fact (verified 2026-12-23 after `git fetch`): `origin/main` already contains R0 (merge PR #14 `6657070`, includes `186e098`);
`git rev-list origin/main..HEAD` = 0. So R1 branches from **`origin/main`**, not from `r0-consolidated-release`. The repo merges via
"Merge pull request" commits; `protect-main` requires `Quality gates` and `Security gates`; `gh` is not installed, so the owner opens PRs
from the compare URL.

## 2. Verified findings that change the plan (each checked against code in this session)

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| F1 | **Migration numbering conflict.** R1 LLD §6.4 numbers R1 migrations 0101..0117 "continuing after R0 0013". The real migrator requires versions contiguous from 0001, and R0 shipped 0001..0019. | `packages/db/src/migrate.ts:85-91` (throws unless `version === position`); `packages/db/migrations/` ends at `0019_sso_config` | R1 migrations are numbered **by merge order starting at 0020**, not by a fixed table: the LLD's `0101..0117` become stable *IDs* (`R1-M0101` …) and the real file number is the next free integer when the slice's PR is rebased (expected order if slices merge in LLD order: 0101→0020 … 0117→0036). Content/order rules unchanged. Frozen LLD ⇒ record via `/ems-deviation` as CONF-R1-IMPL-01 (A2), no LLD edit. A gap-tolerant migrator was considered and rejected (§9 D2). Every test that pins `migrateUp(..., {target: N})` must be re-checked when R1 lands. |
| F2 | Allowlist path differs: LLD says `packages/db/control-allowlist.txt`; real file is `packages/db/gate1-control-allowlist.json` (exact-match reviewed list). | `packages/db/gate1-control-allowlist.json` | Billing/control migrations (0114) must update this JSON in the same change. CONF-R1-IMPL-02 (cosmetic). |
| F3 | R1 needs PostGIS + btree_gin (ADR-004). All integration tests use `postgres:16.16-alpine`. | `packages/db/test/support/postgres.ts:8`, many `*POSTGRES_IMAGE*` hits | The AD-01 spike must choose a digest-pinned image with PostGIS (CI-policy pins images), prove `prisma db pull` stability with `ext` excluded, and show every existing suite still runs on it or keeps its own image. Only SLC-R1-07 (attendance) depends on it. |
| F4 | LLD §15.3 says the traceability gate `tools/traceability/check.ts` is "R0, extended". **No `tools/traceability/` exists.** | `ls tools` | R0 never shipped it. Plan builds it once for R0+R1 (step A7) as a CI-policy-style `node --test` tool; adding a CI step is gated by the ci-policy pins (owner approval, as in D-64). |
| F5 | R0 as built differs from the pristine FC-R0-v1.0 in recorded, additive ways (migrations 0014–0019, D-xx derived decisions). R1 "consumes FC-R0-v1.0 unchanged" and TEST-080 forbids ALTER/DROP on R0 objects. | migrations 0014..0019; `Docs/decisions/R0-DELEGATED-DECISIONS.md` | A3: one read-only audit (ems-architect) of the R0 facades/ports R1 consumes (R1 LLD §2.3 list) against actual code, listing real signature differences. Output = CONF items, not code. |
| F6 | R0 forward-hook ports exist in code (`ApproverResolverPort`, `NotificationPreferencePort`, authz scope types, control-plane ports); `PeriodStateFacade`/`AvailabilityPort`/`ReportingLinePort` implementations are what R1 supplies. | grep hits in workflow, notification, authz, control-plane | Confirmed to exist; exact shapes verified per slice in DoR. |
| F7 | Observability: R1 slices each require dashboards/alerts, but only a subset of LLD §14.1 metrics have emitters. | GAP-R0-OBS-01 | Owner/architect decision on the metric-emitter design is needed **before** SLC-R1-02's "directory/REPORTS metrics" and SLC-R1-05 "inbox p95" (TEST-079) can be evidenced. |
| F8 | Master Index and `CLAUDE.md` still say R1 implementation is gated ("R1-FIRST-IMPLEMENTATION-SLICE = NONE"). | `EMS_LLD_Master_Index.md`, `CLAUDE.md` | A1 updates: CLAUDE.md active-release line + LLD list, `Docs/execution/*`, Master Index row. Master Index is not hook-frozen; CLAUDE.md edit is owner-visible. LLD/Contracts/ADRs stay untouched. |

## 3. Owner inputs (cannot be inferred; never invented)

| Needed | Blocks | When latest |
|---|---|---|
| Confirm the R0-gate exception wording (§1) | start of any R1 code | **now** (A1) |
| CONFIG-HIERARCHY / R0-§6.6 L0–L5 is *approved* per LLD header; confirm no change | SLC-R1-01 | before 01 |
| OPEN-R1-02 module codes (CORE_HR/LEAVE/ATTENDANCE provisional map) | 01 seeds, FREE plan | before 01 freeze of seeds |
| Metric-emitter design (GAP-R0-OBS-01) | dashboards/TEST-079 | before 05 |
| OPEN-R0-03 vendors (email/push, secret store, e-sign) | 11 (push), 15 (secrets), 09 e-sign | before each adapter |
| OPEN-R1-03 counsel DPA | production uploads (09) | before first prod upload |
| OPEN-R1-01 plans/prices/trial; OPEN-R1-04 GST rates/SAC/GSTIN/entity; Razorpay sandbox | 12 exit / first paid invoice | before 12 exit |
| OPEN-R1-05 entity verification (manual adapter acceptable) | 13 / public signup | before launch |
| OPEN-R1-07 billable treatment of exits | first paid invoice | before 13 exit |
| OPEN-R1-08 competitor export format(s) | 14 exit (R1 exit criterion) | before 14 exit |
| OPEN-R1-06 load profile / capacity budget | TEST-079, R1 exit | before release verification |
| OPEN-R0-06 retention values; OPEN-R0-07 Super-Admin #2; OPEN-R0-01 RPO/RTO | launch | before launch |
| Staging environment + 7 green SLO days | R1 release gate | before release verification |

Slices that can start without a new owner input: 01 (on the LLD's *provisional* OPEN-R1-02 module map — recorded as provisional, not approved), 02, 03, 04, 06, 08, 10; 05 and 07 need the metric design (F7) / A5 spike respectively.

**Request-now items (long lead time, needed late):** Razorpay account + sandbox, tax advisor for GST rates/SAC/state list (OPEN-R1-04), counsel DPA (OPEN-R1-03), entity-verification process (OPEN-R1-05), staging environment. These go out in A4, because billing exit (slice 12/13) and the R1 release gate cannot be shortened once engineering is done.

## 4. Operating model (project tooling — what is used, where)

| Tool | Use in R1 |
|---|---|
| `CLAUDE.md` + `.claude/rules/*` (backend, database, testing, frontend, contracts-events, governance-docs) | auto-loaded constraints; R1 adds no rule files. |
| Skill `/ems-session-start` | every new session/after compaction (ran this session). |
| Skill `/ems-gate` | after each slice and each wave: lint, format, typecheck, build, unit, integration, ci-policy, lint-policy, feature-matrix; records exact outcomes. |
| Skill `/ems-checkpoint` | after every slice/decision/failure; Stop hook flags stale state. One authoritative next action. |
| Skill `/ems-deviation` | A2 (migration numbering, allowlist path) and any LLD/contract conflict found later; never edit frozen files. |
| Hook `ems-guard.mjs` (PreToolUse Bash/Edit/Write) | denies edits to frozen LLDs/contracts/ADRs/Blueprint, destructive git/rm/prisma, and enforces **agent scopes**: `ems-architect`, `ems-security` read-only; `ems-backend` production source+migrations only (not tests/docs); `ems-frontend` `apps/web/` only; `ems-qa` test files only. |
| Hook `ems-state-sync.mjs` (Stop) / `ems-session-context.mjs` (SessionStart) | stale-state warning; session context pointers. |
| Agent `ems-architect` | per-slice DoR (acceptance criteria from LLD §5/§6/§7/§9/§13/§15 + conflicts) and a pre-merge boundary review; also A3 contract audit. Read-only. |
| Agent `ems-backend` | one bounded slice at a time: migration + repo + service + API + events/worker + **runtime wiring** (rule: "done" needs composition-root wiring). Never commits. |
| Agent `ems-frontend` | slice UI in `apps/web` after the API exists; i18n EN/HI catalogs + axe expectations (D-50). |
| Agent `ems-qa` | tests from TEST-IDs in LLD §15.1 (negative, isolation, authz, idempotency), runs focused gates, classifies product vs infra failures. For **04 (ledger) and 12 (billing money)** it writes the invariant/property tests (fast-check is already a repo dev dependency) *before* `ems-backend` implements. |
| Agent `ems-security` | review of every diff touching RLS/PII/crypto/money/egress/deep links/file parsing: slices 02, 04, 08, 09, 10, 12, 13, 14, 15 mandatory. |
| Main session | orchestrates, owns shared/integration files (`apps/*/compose.ts`, `tenant-compose.ts`, contracts catalog, authz seed registries, web router, lockfile), runs gates, commits, writes records. |
| `Workflow` multi-agent tool | **not used** unless the owner explicitly asks (costly fan-out). |

Known operational constraints (from memory/R0 experience, not assumptions): (a) in auto mode, `Agent` fan-out can be refused by the
context-mode hook — if it returns "no verdict … a hook changed this call's input", reissue the exact call once; if still refused, the
main session does the work directly; (b) R0 wave-1 agents died on the 5-hour rate limit with no files written — so **max 2
concurrent write-agents, disjoint paths, each handed one slice-sized task with a written brief**; (c) agent-written code was "typecheck
only, not wired" in R0 — the main session must verify wiring + tests before claiming anything; (d) Docker-backed integration suites flake under host load
(PERF-R0-01, kernel/storage CI timeouts) — run packages serially when verifying.

## 5. Phases and order

### Phase A — Governance and decisions (no product code; main session + ems-architect)
- **A1** Record the owner authorization and the §1 exception: `BLOCKERS.md` (BLK-R1-01 → "OPEN→AUTHORIZED WITH EXCEPTION, R0 gate items remain backlog"), `NEXT_ACTIONS.md`, checkpoint addendum CKPT-R1-START-1, Master Index row, `CLAUDE.md` active-release line + LLD list (these are the only places CLAUDE.md says to change). Memory pointer.
- **A2** `/ems-deviation` ×2: CONF-R1-IMPL-01 (migration numbers 0101..0117 → 0020..0036, contiguity), CONF-R1-IMPL-02 (allowlist file). Owner ratifies; LLD untouched.
- **A3** `ems-architect` read-only audit of every R0 contract R1 consumes (LLD §2.3 table, §19.1, §20 "Frozen Module Facades") vs as-built R0 code; output: table of exact differences + CONF items.
- **A4** Owner decision package (§3), exactly the items that gate slices 01–05 first.
- **A0** Branching (SUPERSEDED by D-R1-03: records live on `r1-governance-and-plan`, no `r1-implementation` branch): ~~create `r1-implementation` from `origin/main`~~; one short-lived branch + PR per slice (`r1/slc-NN-name`), merge-commit style like R0, each PR must pass the two required checks. No long-lived R1 mega-PR (R0's single consolidated PR was hard to review and CI-flaky).
- **A5** AD-01 spike (PostGIS image, `prisma db pull` with `ext` excluded, RLS on partitioned table) as a throw-away package test; result recorded as a decision. Schedule before SLC-R1-07; may run in parallel with 01–02.
- **A6** (as built: workpacks live in §12 of this file, D-R1-05; no separate `R1_WORKPACKS.md`) written **just-in-time**, only for the slices about to start (01, 02, and the next pair), each with path ownership, agent briefs, TEST-IDs, owner inputs, entry gate. Later slices get theirs when their predecessors land, so briefs never go stale (no rework).
- **A7** (deferred until after slice 02 merges) Traceability checker (F4) as a local `node --test` tool over `Docs/traceability/TRACEABILITY_MATRIX.md`; a CI step is added only with owner approval (ci-policy pins). R1 feature-matrix entry: verify what `pnpm validate:feature-matrix` already covers before extending.
- **Track E (parallel, not slice-bound):** (E1) **WP-OBS**: metric emitters for LLD §14.1 (GAP-R0-OBS-01). Proposed design, to be ratified by owner/architect before coding: a worker sampling job that reads per-tenant counts through tenant-scoped transactions with signed envelopes (the JOB-017/JOB-018 pattern) and publishes aggregate gauges; `platform_ro` stays unable to read `app.*`. Must land before slice 05's TEST-079 evidence. (E2) **Staging** environment + SLO dashboards: owner/infra action; the R1 release gate (7 green days) cannot start without it.

### Phase B — Build (dependency graph from LLD §17; slice numbers are LLD's)
```
01 ─► 02 ─┬─► 03 ─► 04 ─┐
          ├─► 05 ───────┼─► 06
          ├─► 07 (spike)│
          ├─► 08 (02,05)│        ─► 14 (02,04)
          ├─► 09 ─► 10  │
          ├─► 11 (05)   │
01 ─► 12 ─┴─► 13 (02,12)┘        ─► 15 (05,12)
```
- **Wave 0 (serial, critical path):** SLC-R1-01 Foundation → SLC-R1-02 Employee master. (Employee master is the Blueprint critical-path item HR-01 and every other slice reads it.) 12 may start right after 01 because it depends only on 01.
- **Wave 1:** 03, 05, 09, 12 (+07 once A5 passes).
- **Wave 2:** 04, 08, 10, 11, 13.
- **Wave 3:** 06, 14, 15.
- **Release verification:** TEST-075, 078, 079, full regression, staging 7 green SLO days, exit criteria (BP §8.3: free tier live; first paid subscription via Rail 1 or 3; competitor-export import; inbox 300 ms p95 for 40 items).

Concurrency rule (derived from F1 + R0 lessons): at most **two** slices in flight, and the pair must be **one tenant-plane slice + one control-plane/other-plane slice or otherwise disjoint package sets** (e.g. 02 ∥ 12, 03/04 ∥ 13, 09 ∥ 14-prep), never two slices that both edit `core-hr`, `authz` seeds or the web router at once; each slice branch takes its migration number last (at merge), then rebases.

### Per-slice loop (identical for all 15; this is what "the workflow" means)
1. **DoR** (`ems-architect`): read the slice's rows in LLD §5.4/§6.2/§7/§9/§11/§13/§15.1; list acceptance criteria as TEST-IDs; check entry gate + owner inputs; list conflicts. Output → workpack.
2. **Migration + seed** (`ems-backend`, then main reviews SQL; applied on Testcontainers, never on an unclear DB): reversible `-- ems:*` headers, RLS block, grants, allowlist JSON for control tables, TEST-076/080 checks.
3. **Domain/application/API/events/jobs** (`ems-backend`) with **runtime wiring** in api/worker composition (main session wires shared files).
4. **Tests** (`ems-qa`) from the TEST-IDs, incl. isolation (TEST-075 matrix rows), leak (TEST-078), authz, idempotency.
5. **Security review** (`ems-security`) where mandatory (see §4).
6. **UI** (`ems-frontend`) + EN/HI catalogs + axe (D-50) — only against endpoints in the LLD §7 catalog.
7. **Gates + records** (`/ems-gate`, `/ems-checkpoint`), then commit. Evidence words per CLAUDE.md: implemented · runtime-wired · locally verified · CI verified.
8. Each slice merges **behind its feature flag** (LLD DoD).

## 6. Slice table (order, owner inputs, special gates)

| Slice | Features | Needs before start | Special risk / gate (from LLD) | Mandatory security review |
|---|---|---|---|---|
| 01 Foundation | PA-25 | A1–A4; OPEN-R1-02 map; migrations 0102/0103 (→ 0021/0022 after F1) | Gate 1 green incl. `ext` exclusion; i18n + a11y on shells; **PWA scaffold** | no |
| 02 Employee master | HR-01, HR-08, HR-18, ES-02 | 01 | as-of reads, PII leak tests (TEST-055/056), query budgets (Gate 8); `ReportingLinePort` makes REPORTS scope live | **yes** (PII, scopes) |
| 03 Calendars + leave policy | AT-02, HR-04 | 02 | ≥2 policies concurrently active; quota race test | no |
| 04 Leave ledger | LV-01, HR-05 | 03; ADR-005 approved ✔ | append-only (no UPDATE/DELETE), `NUMERIC(10,4)`, partitions + maintenance job (JOB-026), drift = 0 | **yes** (money-like ledger) |
| 05 Action inbox | ES-11, ES-06 | 02; metric design (F7) | deep links single-use; 300 ms p95 (TEST-079 preview) | **yes** (deep links) |
| 06 Leave requests | LV-02, MG-02, HR-06, HR-07, MG-05, MG-01 | 04, 05 | leave E2E journey; arrears branch with stub (`ArrearsRoutingPort`) | no |
| 07 Attendance | AT-01 | 02; **A5 spike passed**; ADR-004 | PostGIS column always NULL in R1; dedupe + isolation | no |
| 08 Tickets | TK-01, TK-02, ES-04, ES-05, MG-03, HR-24 | 02, 05; ADR-002 ✔ | **zero confidential-case leaks across all paths** (inbox, notify, export, search, webhooks) | **yes** |
| 09 Policies + documents | CL-01, CL-02, HR-12, HR-11, ES-03 | 02; OPEN-R1-03 before prod uploads | renderer sandbox; letters pass the R0 scan lifecycle; Gate 10 classification | **yes** |
| 10 Onboarding/probation/data changes | HR-02, HR-17, MG-07, HR-22 | 09 | onboarding E2E; data-change PII (hashes only in audit) | **yes** (PII write path) |
| 11 ESS, comms, push | ES-08, PA-08, ES-01, ES-12 | 05; OPEN-R0-03 push vendor | PWA kill-switch probe (CONF-R0-10); no API caching in service worker | no |
| 12 Billing core | BL-01, BL-02, BL-04, BL-12, PA-14, PA-15 | 01; OPEN-R1-01/04; Razorpay sandbox; ADR-001 ✔ | **control plane**: no cross-plane FK/tx, no network I/O in tx, fail closed on missing tax config; Gate 3; first paid sub on staging | **yes** (money, webhooks) |
| 13 Free tier + dunning | PA-17, BL-11, BL-09 | 02, 12; OPEN-R1-05 (manual adapter ok), OPEN-R1-07 | free-tier cap + dunning with controlled clock; two-person grace | **yes** (public endpoints) |
| 14 Data I/O + reports | PA-19, HR-13 | 02, 04; OPEN-R1-08 before exit | competitor-export migration demonstrated (R1 exit criterion); batch rollback; untrusted file parsing + bulk PII | **yes** |
| 15 Integrations/ops/fairness | PA-10, PA-11, PA-30 | 05, 12; ADR-003 ✔; egress proxy; secret store (OPEN-R0-03) | SSRF suite, `EgressClient` only egress path; Gate 12 | **yes** (egress, secrets) |

## 7. Risks of this plan

1. R0 release gate items (soak, AWS, IdP vendor, OBS emitters) are open: building R1 on them accepts that R0 production-readiness can still move. Mitigation: they gate R1's *release*, tracked in BLOCKERS.
2. R1 LLD scale (51 features, ~56 tables, 17 migrations) vs one-owner-plus-agents capacity (LLD RK-13 already High). Mitigation: strict 2-slice concurrency, descoping only via owner (never silently).
3. Migration contiguity + parallel slices → renumber/rebase churn (F1). Mitigation: assign numbers at merge; one migration PR per slice.
4. Agent reliability (rate limits, unwired code). Mitigation: briefs per slice, main-session wiring and verification, no completion claims without evidence.
5. External inputs (GST values, vendor choices, legal DPA) arrive late → slices 12/13 reach "implemented" but not "launchable". Mitigation: staging uses clearly fake values per LLD §6.5.
6. PostGIS image change could destabilise every Testcontainers suite (F3). Mitigation: spike first, keep the alpine image for non-attendance suites.

6. Required-check flakiness: R0 CI showed Docker-timeout flakes (kernel uuidv7, storage hooks). With one PR per slice, a flake blocks a merge; policy: classify, fix the test infra (as done), never skip the test.
7. Plan rev 2 adds Track E; if the owner declines E1/E2, slices 05 (TEST-079) and the release gate cannot be evidenced — they would be "implemented, locally verified" only.

## 8. Immediate next action (single)

Owner ratifies CONF-R1-IMPL-01..07 (BLOCKERS.md) and merges the A1-A3 records PR; then start SLC-R1-01 with `/ems-slice SLC-R1-01` (DoR first; it must also decide/deliver the R0-owed items of §10). No product code before that.

## 9. Challenged decisions (rev 2)

Each row: the decision in rev 1, the strongest objection, alternatives considered, verdict.

| # | Rev-1 decision | Challenge | Alternatives | Verdict |
|---|---|---|---|---|
| D1 | Treat owner's "start R1" as an exception to the R0 gate | Starting on an unpassed gate could later force rework if R0 soak/staging reveals defects in contracts R1 consumes | (a) wait for soak/AWS; (b) design-only; (c) start with exception | **(c) kept, narrowed**: R0 items become blockers of R1's *release* gate, A3 audits the R0 contracts R1 consumes first, and no "R0 gate passed" claim is ever written. (a) wastes the owner's explicit instruction; (b) is what the LLD already is. |
| D2 | Renumber R1 migrations instead of relaxing the migrator | Renumbering touches every cross-reference to "0102" etc. in LLD text; relaxing contiguity in `migrate.ts` is one line | (a) gap-tolerant migrator; (b) renumber; (c) renumber + treat LLD numbers as IDs | **(c)**: contiguity is a safety property (`verifyHistory`, no silently missing migration); changing R0 tooling to fit a document inverts the hierarchy. LLD numbers become stable IDs; real number = next free at merge. |
| D3 | Branch from `r0-consolidated-release` (implicit in rev 1) | Wrong: R0 is already on `main` (PR #14) | — | **Changed**: branch from `origin/main`, one branch+PR per slice (A0). |
| D4 | Write workpacks for all 15 slices up front (A6) | Premature detail goes stale as R0-contract audit (A3) and earlier slices change shapes: that is rework | JIT workpacks | **Changed** to just-in-time for the next pair only. |
| D5 | Build the traceability checker in Phase A (A7) | Costs effort before any code exists to trace; CI wiring is pinned by ci-policy anyway | defer | **Changed**: after slice 02; local-only until owner approves a CI step. |
| D6 | Max 2 concurrent slices | Maybe 1 is safer after R0's agent failures; maybe 3 is faster | 1 / 2 / 3 | **2, with a disjointness rule** (tenant-plane ∥ control-plane): R0's failures were rate-limit and unwired code, not parallelism itself; 3 would multiply shared-file conflicts (compose, seeds, router, migration numbers). |
| D7 | Security review list: 02, 04, 08, 09, 12, 13, 15 | Missed untrusted-input and PII-write paths | add 10, 14 | **Added 10 and 14.** 06/07 stay on the standard QA isolation matrix (TEST-075) — no new trust boundary. |
| D8 | QA after implementation for every slice | For ledger and money, post-hoc tests tend to mirror the implementation | invariants first for 04 and 12 | **Changed** for 04 and 12 only (property tests first); other slices keep implement→test, by a different agent for independence. |
| D9 | Observability emitters as a vague "decision needed" | Leaves R1's own observability DoD and TEST-079 unevidenceable | schedule as work | **Changed**: explicit Track E1 with a proposed design and a deadline (before 05); design still needs ratification, not invented as final. |
| D10 | Staging implicit | The release gate needs 7 green staging days; no staging exists and AWS is backlog | make it a tracked dependency | **Changed**: Track E2, owner action, flagged as the long pole. |
| D11 | Slice 01 listed as "no owner input" | It needs OPEN-R1-02's module codes, which the LLD marks provisional | proceed on provisional map | **Corrected**: starts on the provisional map, stays labelled provisional. |
| D12 | Order: 01 → 02 then waves | Billing (12) has the longest external lead time and only depends on 01 | start 12 right after 01 | **Kept**: 12 may run ∥ 02 (disjoint planes); the *requests* for its external inputs go out in A4 immediately. |
| D13 | No dates | An approver may want a forecast | give estimate | **Kept, no dates**: no velocity data exists for this team shape; the Blueprint's weeks assume 8–10 engineers. A forecast would be invented. |
| D14 | Edit `CLAUDE.md` in A1 | It is the guardrail file | leave it, update only records | **Kept**: CLAUDE.md itself says the release transition changes that one line + LLD list + `Docs/execution/*`; owner sees the diff before commit. |


## 10. Steps A0-A3 result (2026-12-23, CKPT-R1-A1A3-1) and plan changes

Owner instruction "R1 ko plan ke according implement kar. abhi kewal A1-A3" = approval of this plan and of the §1 exception wording (recorded as D-R1-01).

| Step | Status | Evidence |
|---|---|---|
| A0 branching | DONE for governance work (branch `r1-governance-and-plan` from `origin/main`); slice branches `r1/slc-NN-*` are created per slice | `Docs/decisions/R1-DELEGATED-DECISIONS.md` D-R1-03 |
| A1 records | DONE: `CLAUDE.md` active release = R1, Master Index R1 row, `CURRENT_STATE.md`, BLK-R1-01 (authorized with exception), checkpoint, NEXT_ACTIONS, progress, memory pointer | BLOCKERS "BLK-R1-01 update" |
| A2 deviations | DONE: CONF-R1-IMPL-01 (migration numbers), -02 (allowlist path) recorded AWAITING-OWNER; no frozen file edited | BLOCKERS "CONF-R1-IMPL register" |
| A3 R0 contract audit | DONE, partial depth (see "not examined" there): DB side fully matched (14/14 FK targets, CHECK values, extension, roles); code side found 3 R0-owed gaps and 2 info items | CONF-R1-IMPL-03..07 |

**Plan changes caused by A3 (new prerequisites, each decided with `/ems-decide` in the slice DoR, not invented here):**
- **SLC-R1-01 grows a "foundation gaps" package**: `MoneyString` + kernel `DecimalString` + `no-money-number` lint rule with fixtures (CONF-R1-IMPL-04) and the `PeriodStateFacade` no-op port + default binding (CONF-R1-IMPL-03), plus boundary entries in `eslint.config.mjs` for each new package (CONF-R1-IMPL-07).
- **WP-PART (new, before SLC-R1-04 and SLC-R1-07)**: table-parameterised partition-creation script (as `migrator`) and generalisation of JOB-022/JOB-026 (CONF-R1-IMPL-05). A scheduled CI step needs owner approval (ci-policy pins).
- The A3 agent audits were refused by the auto-mode classifier (a hook rewrites every Agent input); the main session did the audit. For later slices delegation may hit the same refusal: per CLAUDE.md, reissue once, then continue directly and tell the owner.
- Deeper A3 items still to verify inside each slice DoR (not yet compared): per-method facade signatures, EVT-001..022 payloads, API-055 `razorpay` body, enum counts.

## 11. A4 — Owner decision package (2026-12-23)

Source: R1 LLD §16.3 (decisions, owners, recommendations, deadlines are quoted from it, not invented) plus the two engineering tracks of this plan. "Needed by" = the latest point the slice can still exit; the **Ask now** column is what must be started early because of lead time. Nothing below is decided by engineering; unanswered items keep their slice at "implemented, not launchable".

| # | Decision / action | Owner (LLD) | LLD recommendation | Needed by | Ask now? |
|---|---|---|---|---|---|
| O1 | OPEN-R1-02 module entitlement codes: confirm the provisional map `CORE_HR`, `LEAVE`, `ATTENDANCE` (tickets under `CORE_HR`) and the FREE plan modules | Product Owner | provisional map (LLD §13.1) | before SLC-R1-01 seeds | **ANSWERED 2026-12-23 (D-R1-08): confirmed as provisional, FREE = all three** |
| O2 | CONFIG-HIERARCHY: LLD header records it APPROVED as written; confirm no change (R1 config namespaces rest on it, RK-01) | Architecture Owner | approve as written | before SLC-R1-01 | **ANSWERED 2026-12-23 (D-R1-08): approved as written** |
| O3 | OPEN-R1-01 plans, prices, payroll minimum, trial length, free/paid boundary | Product Owner | enter as plan versions in the console (two-person publish) | SLC-R1-12 exit / first paid subscription | later; staging uses clearly fake values |
| O4 | OPEN-R1-04 GST rates, SAC per plan, platform billing entity / GSTIN / state; review of the GST state-code list | Business owner + tax advisor | enter as configuration (never in migrations), two-person | before the first paid invoice (SLC-R1-12/13) | **yes: engage the tax advisor now (lead time)** |
| O5 | Razorpay account and sandbox credentials | Abhishek Sharma | — | SLC-R1-12 slice entry (LLD §17) | **yes: open the account now** |
| O6 | OPEN-R1-05 legal-entity verification source | Abhishek Sharma | manual-review adapter until a vendor is chosen | before public self-signup launch (SLC-R1-13) | decide later; manual adapter is enough to build |
| O7 | OPEN-R1-07 billable treatment of exited employees for tenants without payroll | Product Owner | confirm or replace the temporary "until end of exit month" rule | before the first paid invoice | later |
| O8 | OPEN-R1-08 competitor export format(s) the import toolkit must support (R1 exit criterion needs at least one) | Product Owner | name at least one format | before SLC-R1-14 exit | **yes: samples of a real competitor export take time to obtain** |
| O9 | OPEN-R1-06 R1 load profile and capacity budget | Product Owner + QA | — | TEST-079 / R1 exit | later |
| O10 | OPEN-R1-03 counsel-approved residency DPA | Counsel | — | before the first production tenant upload | **yes: legal lead time** |
| O11 | OPEN-R0-03 vendors: email/push, secret store, e-sign | Abhishek Sharma + security | — | per adapter: push before SLC-R1-11, secret store before SLC-R1-15 | decide before those slices |
| O12 | OPEN-R0-06 retention seed values (incl. 3 new R1 record types) | Counsel + Compliance Owner | — | before the first live tenant | yes (with O10) |
| O13 | OPEN-R0-07 Super-Admin #2 (two-person flows: grace extensions, price/tax publication) | Abhishek Sharma | — | before R1 launch | later |
| O14 | OPEN-R0-01 RPO/RTO approval (the draft runbooks carry no numbers) | Abhishek Sharma | — | R1 launch | later |
| E1 | Track E1 / WP-OBS: approve the metric-emitter design (GAP-R0-OBS-01) | Owner/architect | engineering proposal below | before SLC-R1-05's TEST-079 evidence | yes |
| E2 | Track E2: staging environment and SLO dashboards (R1 release gate = 7 green days, BP §8.1) | Owner (infra) | — | before release verification | **yes: long pole** |

**E1 proposal (engineering, not yet decided):** a worker sampling job per metric family, using the existing signed-envelope pattern (JOB-017/JOB-018): the tenant loop reads counts through tenant-scoped `tenantTx` and publishes aggregate gauges; `platform_ro` keeps no grant on `app.*` (TEST-007 stays true). Alternative considered: a `SECURITY DEFINER` aggregate function exposed to `platform_ro` (one query, but a new privileged DB object that the frozen R0 grants did not foresee). Recommendation: the job-based design, because it adds no privilege. Needs a `/ems-decide` record when approved.

**Minimum to start SLC-R1-01:** O1 and O2 only (both answered 2026-12-23, D-R1-08; the SLC-R1-01 owner-input gate is open). Everything else can follow in the order of §6; O4, O5, O8, O10 and E2 should be started now because their lead time is longer than the engineering time.

## 12. A5 result and A6 just-in-time workpacks (2026-12-23, CKPT-R1-PHASE-A-1)

**A5 (AD-01 spike):** DB-side PASS, see `BLOCKERS.md` "AD-01 spike result" and D-R1-07. Open: managed-PostgreSQL extension parity (external), `prisma db pull` has no R0 implementation. The test-image decision (custom image on `postgres:16.16-alpine` + PostGIS, or explicit drop in setup) is made in the SLC-R1-07 DoR.

**A7 (traceability checker):** deliberately deferred to after SLC-R1-02 (D5); not skipped.

**Workpack rule (D-R1-05):** each workpack is only the starting brief. The slice's DoR (`ems-architect`, or the main session when the Agent tool is refused) must re-verify every line below against the LLD and live code before any implementation.

### WP-SLC-R1-01 Foundation (PA-25; migrations 0102, 0103, 0101 optional early)

- **Source:** LLD R1 §17 row SLC-R1-01 (`EMS_LLD_R1_v1.0.md:4269`); migration rows 0101..0103 (`:2855-2857`); config namespaces §6.6 (`:2899`); TEST-013, TEST-076, TEST-080 (`:3976`, `:4039`, `:4043`).
- **Entry gate:** R0 S13 (waived by D-R1-01), CONFIG-HIERARCHY APPROVED as written (LLD header `:24`), owner inputs O1 (module-code map) and O2 (CONFIG-HIERARCHY confirmation), see §11.
- **Scope = LLD row + ratified R0-owed gaps (D-R1-06):** seeds (R1 permissions, roles, templates, upload purposes, retention record types, event registry, webhook event types, person PII field catalog); `ref.*` tables of 0102; `app.versioned_row_freeze()`, `custom_field_values`, `notification_preferences` (0103); config namespaces; `DecimalString`; `CustomFieldFacade.project`; `StorageFacade.storeGenerated` and `EgressClient` skeleton; ESS/admin shells, PWA scaffold, i18n en/hi. Added by the ratified CONFs: `MoneyString`, kernel `DecimalString`, `no-money-number` lint rule, `PeriodStateFacade` no-op port (TEST-077), boundary entries.
- **Migration number:** first free number is 0020 (D-R1-02); LLD IDs 0102/0103 are labels. 0101 (`ext`) follows D-R1-07: `CREATE EXTENSION IF NOT EXISTS`, PostGIS pre-created by the bootstrap role, Gate 1 stays scoped to `app`/`control`.
- **Path ownership:** `ems-backend` owns `packages/db` (migrations, seeds), `packages/kernel`, `packages/contracts`, `packages/modules/*`; `ems-qa` owns test files; `ems-frontend` owns `apps/web` shells **only after** the API/contract exists; the main session owns `packages/db/gate1-control-allowlist.json`, composition roots, contracts catalog, lockfile, migration numbering, `eslint.config.mjs`.
- **Acceptance (TEST-IDs):** TEST-013 (i18n key coverage), TEST-076 (Gate 1 incl. `ext`, no `search_path` change, tenant-leading GIN), TEST-080 (no ALTER/DROP on R0 objects, `oasdiff` vs R0 snapshot, R0 enums unchanged), TEST-077 (PeriodStateFacade stub), TEST-075 for every new `app` table. Gates: `/ems-gate` (typecheck, lint, unit, integration, ci-policy).
- **DoR open points (must be resolved, not assumed):** exact module codes (O1); whether 0101 is applied early or in SLC-R1-07; location of `PeriodStateFacade` (recommended: kernel port + default binding); MoneyString contract shape from LLD §12.2 (`:3664`); no `r0.json` exists anywhere in the repo (`find` found none), so the TEST-080 `oasdiff` baseline (`contracts/openapi/r0.json`, LLD `:3202`) must be generated from the R0 API in SLC-R1-01 and recorded as a CONF/DoR item (not invented).
- **Security review:** `ems-security` on the migration/RLS/seed diff and the egress skeleton.
- **Rollback:** drop tables / delete seeds by key (LLD rows); feature flag stays off.

### WP-SLC-R1-02 Employee master (HR-01, HR-08, HR-18, ES-02; migration 0104)

- **Source:** LLD R1 §17 row (`:4270`); API-001..009 (`:2933-2941`); EVT-001..004 (`:3348-3351`, spec `:808-811`); TRC-R1-017/030/036/041; TEST-026, 042, 043, 044, 050, 055, 056 (`:3989-4019`); tables `employees`, `employment_records`, `employee_number_series`, `directory_entries`, `data_change_requests` (`:2858`).
- **Entry gate:** SLC-R1-01 merged (config namespaces, PII field catalog, permissions seeds, custom-field projection).
- **Scope:** core-hr repositories; hire / change / exit / cancel exit / void; `ReportingLinePort` and `ApproverResolverPort` (filling the R0 placeholders, `ReportingLinePort` absent by design, CONF-R1-IMPL-06); directory projector (JOB-022 hire/change/exit handling, JOB-016 activation/exit part); PII reveal with step-up; ESS profile (API-009); org chart (API-008); employees admin/directory/org-chart/profile UI.
- **Path ownership:** `ems-backend`: `packages/modules/core-hr` and its API/worker wiring; `ems-qa`: tests; `ems-frontend`: `apps/web` after API-001..009 exist; main session: composition roots, event registry, contracts catalog, migration number.
- **Acceptance:** the TEST-IDs above, plus invariants of LLD §5.4.1 (effective-dated, EXCLUDE overlap, unique active record per person+entity, reporting cycle/depth `DOMAIN_REPORTING_CYCLE` / `_DEPTH`), zero cross-tenant results in directory search (TEST-043, per-tenant HMAC keys, no plaintext names), Gate 8 query budgets.
- **DoR open points:** (1) the slice row cites JOB-022 and JOB-016, while R0's JOB-022 is the partition check (CONF-R1-IMPL-05): confirm the R1 job-ID namespace (`LLD-R1-JOB-*`) vs R0 IDs before coding; (2) which R0 tables the person/PII flow reuses (`person_pii`, FK targets verified in A3); (3) REPORTS scope evaluation in the R0 authz engine is a stub or live? (verify in code); (4) no owner input in §11 is needed for this slice; employee-number series defaults come from config (LLD row "employee number series config") and are decided in the DoR.
- **Security review:** mandatory (PII, step-up, ABAC trimming, blind-index search).
- **Rollback:** flag off; tables stay.

### Next pair

SLC-R1-03 and SLC-R1-06 workpacks are written only when SLC-R1-01 and SLC-R1-02 are merged (D-R1-05).

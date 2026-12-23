# EMS — R1 Execution Plan (PROPOSED, 2026-12-23, rev 2 after self-challenge; see §9)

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
- **A0** Branching: create `r1-implementation` from `origin/main`; one short-lived branch + PR per slice (`r1/slc-NN-name`), merge-commit style like R0, each PR must pass the two required checks. No long-lived R1 mega-PR (R0's single consolidated PR was hard to review and CI-flaky).
- **A5** AD-01 spike (PostGIS image, `prisma db pull` with `ext` excluded, RLS on partitioned table) as a throw-away package test; result recorded as a decision. Schedule before SLC-R1-07; may run in parallel with 01–02.
- **A6** `R1_WORKPACKS.md`: written **just-in-time**, only for the slices about to start (01, 02, and the next pair), each with path ownership, agent briefs, TEST-IDs, owner inputs, entry gate. Later slices get theirs when their predecessors land, so briefs never go stale (no rework).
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

Owner confirms §1 (R0-gate exception wording) and approves this plan → then execute A0, A1–A3 (branch, records + deviations + R0 contract audit), no product code.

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

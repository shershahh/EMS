# EMS — AI-Led Execution Plan (15-week target)

Created 2026-12-04 at CKPT-R0-SYNC-03. Execution-layer document: it sequences approved work and records evidence. It changes no
Blueprint requirement, release assignment, exit criterion, contract, ADR or LLD. Scope, gates and acceptance come from
[BP] §8, §12–§14, R0 LLD §17 and R1 LLD §17; where this plan and a source differ, the source wins.

## 1. Execution model

- Engineering executor: Claude (implementation, tests, CI, documentation, evidence). Human engineering team: none.
- Human owner (Abhishek Sharma): decisions, approvals, credentials, vendor contracts, merges (branch protection), irreversible
  actions. Owner-only items are listed in §5 and are the only planned waits.
- Cycle per work item: inspect → plan → implement → test → review → document → verify. A task is DONE only with merged code and
  green required checks; a release is DONE only when its exit criteria and gates pass ([BP] §8.1, §13).
- Estimates are hypotheses. No productivity multiplier is assumed; pace is calibrated from completed checkpoints (§7).

## 2. Calendar frame

Week 1 = 2026-12-01 (S00 start) [ASSUMPTION — owner may restate]. Week 15 ends 2027-03-15.

Mandatory calendar time that engineering speed cannot shorten [BP]:

| Constraint | Source | Effect |
|---|---|---|
| Release gate: all relevant §13 gates pass, SLO dashboard green 7 consecutive days on staging, previous release's defects above severity 2 closed | [BP] §8.1 | ≥ 7 days between code-complete and each release |
| R1 implementation starts only after the R0 release gate | BLK-R1-01; R1 LLD §17 (SLC-R1-01 depends on R0 S13) | R0 and R1 are sequential, not overlapping |
| Payroll go-live only after a two-month parallel run; R2a exit needs three pilot tenants with two shadow cycles | [BP] §8, §8.3, §10.4 | Payroll GA is outside 15 weeks |
| R2a–R5 have no approved LLD yet | `Docs/master/EMS_LLD_Master_Index.md` | Design + approval precede implementation |
| Mobile store publication | [BP] §8.3 R3, §8.6 | External review time |

Reference pace [DERIVED]: the Blueprint schedules R0 in 6 weeks and R1 in 10 weeks for 8–10 engineers ([BP] §8.1–8.3).
Releasing R0 and R1 by 2027-03-15 needs those 16 planned weeks (two 7-day soaks included or excluded) to fit in 15, i.e. a pace
≥ 1.07× (soak inside the Blueprint durations) to ≥ 1.23× (soak outside) the Blueprint reference. This is a target, not a claim;
it is re-checked at each calibration point.

## 3. Scope and earliest defensible dates

| Release | Scope ([BP] §8.3, §14) | Earliest date at reference pace [DERIVED] | 15-week status |
|---|---|---|---|
| R0 | 14 features (PA-01..07, 09, 13, 21, 23, 26, 28, 29) | build wk 1–6, soak wk 7 → release ≥ 2027-01-19 | TARGET |
| R1 | 51 features incl. billing (BL-01, 02, 04, 09, 11, 12) and its exit criteria (first paid subscription via Rail 1/3, competitor import, inbox 300 ms p95) | build 10 wk after R0 release + soak → ≥ 2027-04-06; 2027-03-15 needs ≥ 1.23× pace on R0+R1 | TARGET (conditional on pace and owner items §5) |
| R2a | 38 features, payroll core | needs R2a LLD + pilots + two monthly shadow cycles | NOT ACHIEVABLE in 15 weeks (calendar) |
| R2b–R5 | 30 + 33 + 41 + 14 features | after R2a; LLDs not yet produced | NOT ACHIEVABLE in 15 weeks |

Nothing is removed from scope: R2a–R5 stay in the roadmap at their Blueprint releases; only their dates fall after week 15.

## 4. Task register

Status values: VERIFIED COMPLETE · IMPLEMENTED (not fully verified) · IN PROGRESS · BLOCKED · AWAITING OWNER · NOT STARTED.
Acceptance = the source's completion criterion; evidence = merged PR + green required checks + the named tests.

### 4.1 R0 / S00 (R0 LLD §17 S00 row; completion criterion "CI gates required on `main`")

| Task | Source | Deps | Deliverable | Acceptance | Blocker | Status | Evidence |
|---|---|---|---|---|---|---|---|
| S00-C0..C6 | R0 LLD §17, §15.1 | — | monorepo, tooling, CI, tests, RLS foundation | per checkpoint | — | VERIFIED COMPLETE | `progress.md` |
| S00-C7 CI security gates | TEST-059 | C4 | `Security gates` job | required on `main` | — | VERIFIED COMPLETE | PR #4 `a713e51`; ruleset 28665602 |
| S00-C8 static governance | §15.3 lint row, TEST-061 | C7 | lint rules, feature-matrix validator | lint fixtures, 5 structural checks, capacity | capacity values (§5 D-1) | IN PROGRESS | PR #6 `a58befd` |
| ADR-003 spike (C9) | ADR-003; CONF-R0-14 | C6 | mode A/B selected with pinned versions | ADR-003 acceptance tests (§6) | AO mode selection + ADR-003 text update | SPIKE EXECUTED — both modes pass; selection awaiting AO | branch `s00-c9-adr-003-pooling-spike`; `Docs/quality/ADR-003_SPIKE_EVIDENCE.md` |
| OTel bootstrap + collector, TEST-055, TEST-057 (mechanism), API-054 (proposed C10) | §17 S00; PA-26; API-054 | C8 | `apps/api` skeleton (NestJS/Fastify, [LLD-DECISION] §4.3), OTel SDK + local collector config, redacting logger, health endpoints | TEST-055 pass; TEST-057 mechanism; API-054 200/503 | AO approval of C10 (§5 D-2) | AWAITING OWNER | — |
| Secret store wiring + TEST-060 | §17 S00; §14.5 | C10 | secret-store adapter, rotation drill on staging | TEST-060 | OPEN-R0-03 vendor; staging account (§5 D-3, D-4) | BLOCKED | — |
| Base dashboards | §17 S00; §14 | C10 | SLO/kill-switch/eventing… dashboards | dashboards exist on backend | OPEN-R0-03 observability backend | BLOCKED | — |
| Revert pipeline | §17 S00 rollback | C7 | demonstrated `git revert` PR through protected `main` | revert PR green | — | NOT STARTED (closure evidence) | — |

### 4.2 R0 / S01–S13 (R0 LLD §17) — not authorized until S00 completes

| Slice | Deps | Completion criterion (source) | Owner/external prerequisite |
|---|---|---|---|
| S01 Kernel & roles | S00 | Gate 1 scanner live | ADR-003 result (connection mode) |
| S02 Control plane core | S01 | probe p99 ≤ 5 s on staging | staging environment (§5 D-4) |
| S03 Eventing | S01 | relay + DLQ alert proven | — |
| S04 Audit | S01, S03 | chain verified + WORM export | WORM storage target (staging) |
| S05 Crypto | S02 | A/B/C hierarchy operating (exit) | AWS KMS account (§5 D-4) |
| S06 Config & entitlements | S02, S05 | `@RequireFeature` coverage scan green | — |
| S07 Identity | S02, S05, S06 | E2E login works | IdP vendor OPEN-R0-02 |
| S08 AuthZ | S07 | permission matrix enforced | — |
| S09 Org | S08 | org tree as-of correct | — |
| S10 Storage | S05, S06, S03 | CF-R2 upload + scan E2E (exit) | Cloudflare R2 account, ClamAV runtime |
| S11 Notifications | S07, S03 | notification lag p95 ≤ 60 s | email/push vendor OPEN-R0-03 |
| S12 Workflow | S08, S09, S11 | sample approval workflow E2E | — |
| S13 Release verification | S00–S12 | R0 exit criteria + Gates 1, 2, 3, 4, 10, 12, 13 green; 7-day staging soak | OPEN-R0-01 RPO/RTO, OPEN-R0-07 Super-Admin #2 |

Critical path (R0 LLD §17): S00 → S01 → S02 → S05 → S06 → S07 → S08 → S09 → S12 → S13. Parallel once S01 lands: S03 → S04
(→ S10, S11) beside S02 → S05.

### 4.3 R1 (R1 LLD §17) — BLOCKED by BLK-R1-01 until the R0 release gate

SLC-R1-01 Foundation (after R0 S13) → 02 Employee master → {03 → 04 → 06 Leave, 05 Action inbox, 07 Attendance, 08 Tickets,
09 → 10 Policies/onboarding, 11 ESS} ; 01 → 12 Billing core → 13 Free tier and dunning ; {02, 04} → 14 Data I/O (competitor
import, R1 exit) ; {05, 12} → 15 Integrations. Owner prerequisites: OPEN-R1-01 (plans/prices), OPEN-R1-04 (GST, billing
entity), OPEN-R1-05 (legal-entity verification), OPEN-R1-07, OPEN-R1-08 (competitor formats), OPEN-R1-03 (DPA), OPEN-R1-06
(load profile), OPEN-R0-06 (retention seeds), payment-rail provider account (Rail 1 / Rail 3).

## 5. Owner-only items (the planned waits)

| ID | Item | Source | Needed by | Consequence of waiting |
|---|---|---|---|---|
| D-1 | `budget_points` per release for `capacity-budget.yml` — RESOLVED 2026-12-06 (Blueprint §8.3 delivery-weeks under Product Owner delegation; CKPT-R0-SYNC-04) | R0 LLD §15.3; [BP] §12.3 | C8 closure | C8 stays IN PROGRESS; nothing else blocked |
| D-2 | Name/approve C9 and C10 objectives | CURRENT_STATE NEXT ACTION | now | All S00 engineering waits; S01 cannot start |
| D-3 | OPEN-R0-03 vendors: secret store, observability backend, email/push | R0 LLD §16.3 | S00 completion (secret store), S11 | S00 cannot complete; R0 critical path slips week-for-week |
| D-4 | Cloud accounts/credentials for staging (AWS incl. KMS, Cloudflare R2) | R0 LLD §14.5, §17 S02/S05/S10 | S02 | Staging-measured criteria and the 7-day soak cannot run |
| D-5 | OPEN-R0-02 IdP vendor | R0 LLD §16.3 | S07 | Identity slice blocked |
| D-6 | OPEN-R0-01 RPO/RTO, OPEN-R0-07 Super-Admin #2 (a distinct human) | R0 LLD §16.3 | R0 exit | R0 cannot release |
| D-7 | R1 owner inputs listed in §4.3 | R1 LLD §16.3 | R1 slices / exit | R1 cannot release |

## 6. Proposed C9 / C10 (awaiting D-2)

Update 2026-12-04 (CKPT-R0-S00-C9): C9 authorized by the owner master execution prompt (step 2) and executed; results and the proposed ADR-003 update are in `Docs/quality/ADR-003_SPIKE_EVIDENCE.md`. C10 remains as proposed below.

Update 2026-12-06 (CKPT-R0-S00-C10): C9 MERGED (PR #7, `28079f5`). C10 implemented as proposed below on branch `s00-c10-runtime-observability-bootstrap`, authorized by the owner master execution prompt 2026-12-06 (D-2 for C10 treated as satisfied by it [DERIVED]; the Architecture Owner confirms at PR review). Details and evidence: `Docs/execution/progress.md` row CKPT-R0-S00-C10. After C10, the remaining S00 items all wait on owners: D-3 (secret store + TEST-060, backend exporter, base dashboards), the ADR-003 mode selection, D-1.

Update 2026-12-06 (CKPT-R0-SYNC-04): C10 MERGED (PR #8, `1d2e354`); ADR-003 Mode A SELECTED (ERRATA-R0-05); D-1 resolved (C8 closure PR). S01 eligible and next; S00 completion waits only on D-3.

C9 — ADR-003 pooling-mode spike. Scope: pinned Prisma and PgBouncer (test containers), Mode A and Mode B run against the C6
DB-level tenant-context pattern (interactive transaction + `set_config(…, true)` + forced RLS) with 1 000 concurrent
transactions, pooled isolation, prepared-statement reuse, and the 5 s transaction abort. [DERIVED] resolution of the earlier
[CONFLICT]: the parts of ADR-003's acceptance that depend on the pooler (concurrency, isolation, prepared statements, timeout)
are exercised in the spike; TEST-068's I/O guard is application code independent of the pooling mode and is verified when
TenantTx lands in S01, where ADR-003's acceptance is re-run on production TenantTx. Output: selected mode + versions recorded
for an ADR-003 update proposal (the ADR text is changed only with Architecture Owner approval).

C10 — runtime and observability bootstrap: `apps/api` skeleton (NestJS + Fastify per R0 LLD §4.3), API-054 with readiness
checking each dependency through its port (DB now; Redis and KMS as their adapters land, reported per dependency),
OTel SDK bootstrap + local collector configuration, redacting structured logger with TEST-055, TEST-057 at mechanism level
(full pass after S01 request context). Excludes vendor backends, dashboards and the secret store (D-3).

## 7. Calibration log

Planned pace is replaced by measured pace after each checkpoint. Entries: checkpoint, calendar days, scope, result.

| Checkpoint | Dates | Measured | Note |
|---|---|---|---|
| S00-C0..C8 | 2026-12-01 .. 2026-12-04 | 9 checkpoints in 4 calendar days | Foundation work; not representative of domain slices; S00 not yet complete (vendor-gated items) |

## 8. Observations

- OBS-01 (2026-12-04): PR #6 run 47292694823 attempt 1 failed in `Integration tests (Testcontainers)` (13 s); attempts 2 and 3
  passed; 7 local runs of the same tree passed (175/175 cases). The failure produced no Vitest annotation although Vitest
  emits `::error` annotations for test and hook failures in GitHub Actions (verified locally), so it most likely failed outside
  Vitest's test reporting. Root cause NOT confirmed (job logs require repository authentication). Re-check on any recurrence.

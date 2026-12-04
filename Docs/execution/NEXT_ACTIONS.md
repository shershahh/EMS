# EMS — Next Actions

## Next exact action

**Current (2026-12-04, CKPT-R0-S00-C9): C8 re-verified via public GitHub API (PR #6 merged as `a58befd`; `547e6db` reachable from `origin/main`; `main` run 47295139588 `Quality gates` + `Security gates` SUCCESS; ruleset `protect-main` active with required checks `Quality gates`, `Security gates`, plus `non_fast_forward` and `deletion`); C8 stays IN PROGRESS (D-1 `budget_points`). S00-C9 (ADR-003 pooling-mode spike, test-only; authorized by the owner master execution prompt 2026-12-04, step 2) SPIKE EXECUTED on branch `s00-c9-adr-003-pooling-spike` (CKPT-R0-S00-C9): harness `packages/adr-003-spike` (Prisma 7.10.1 + `@prisma/adapter-pg` 7.10.1, PgBouncer 1.26.1 digest-pinned, PostgreSQL 16.16, transaction pooling); Mode A and Mode B both pass pooled `set_config(…, true)` isolation, FORCE RLS, prepared-statement checks and 1 000 concurrent LLD-§5.4.1-shaped TenantTx with 0 failures (3 consecutive runs, 15/15 each); negative control fails as expected (42P05). Findings: Prisma 7 has no consumer for `pgbouncer=true` (ADR-003 text needs an update); Prisma `timeout` alone does not abort an in-flight statement (P2028 at ~7 s), the §5.4.1 server-side `statement_timeout` does (57014 at ~5.0 s); lint gap SECF-R0-03 (proposed); `effect` override for GHSA-7589-6fvf-x4pw. Recommendation Mode A [PROPOSED]; mode selection and ADR-003 text change await the Architecture Owner. Evidence: `Docs/quality/ADR-003_SPIKE_EVIDENCE.md`. TEST-068 NOT complete (production TenantTx + I/O guard are S01). Next exact actions: (1) Architecture Owner: ADR-003 mode selection + ADR-003 text update (evidence §5–§6) and C9 PR review; (2) Product Owner: D-1; (3) C10 runtime/observability bootstrap. S00 completion GATED; S01 not authorized; R1 BLOCKED (BLK-R1-01).** The paragraph below is history.

**(History) Current (2026-12-04, CKPT-R0-SYNC-03): S00-C8 implementation MERGED (PR #6 merged 2026-12-04T08:09:47Z as `a58befd` (parents `2ea5a4a`, `547e6db`; tree identical to `547e6db`); PR run 47292694823: attempt 1 `Quality gates` FAILED in `Integration tests (Testcontainers)` (OBS-01, root cause not confirmed), attempts 2 and 3 both checks SUCCESS before merge (no bypass needed; ruleset unchanged since 2026-12-04T07:23:18Z); `main` run 47295139588 both checks SUCCESS (verified CKPT-R0-SYNC-03)). C8 stays IN PROGRESS: TEST-061 capacity criterion pending Product Owner `budget_points`. AI-led execution plan created: `Docs/execution/EXECUTION_PLAN.md` (calendar frame, task register, owner-only items D-1..D-7, proposed C9/C10, calibration log, OBS-01). Next exact actions: (1) Architecture Owner approves C9 = ADR-003 spike and C10 = runtime/observability bootstrap (plan §6); (2) owner items D-1, D-3..D-6 in plan §5. S00 completion GATED; S01 not authorized; R1 BLOCKED (BLK-R1-01).** The paragraph below is history.

**(History) Current (2026-12-04, CKPT-R0-S00-C8): S00-C8 static governance gates IN PROGRESS on branch `s00-c8-static-governance-gates` (PR pending): ESLint `no-eval`, `no-implied-eval` (R0 LLD §15.3 lint row), PrismaClient import ban outside `packages/kernel/tenant-tx` and `packages/modules/*/infrastructure` (R0 LLD §4.4 [BP-CONSTRAINT]), `child_process` ban in `apps/api|worker|doc-worker` incl. `require()`/`import()` (LLD-R0-SEC-007), `$queryRawUnsafe`/`$executeRawUnsafe` only with a constant SQL literal (LLD-R0-SEC-006; `$executeRawUnsafe` [DERIVED], owner-approved C8 scope); LLD-R0-TEST-061 feature-matrix validator (five structural checks) blocking in `Quality gates`. Next exact actions: (1) Architecture Owner reviews and merges the C8 PR; (2) Product Owner supplies the R0 `budget_points` for `tools/feature-matrix/capacity-budget.yml` — TEST-061 capacity criterion, without which C8 stays IN PROGRESS (never invented). C9 and C10 UNDEFINED until approved. Open owner decisions (CKPT-R0-SYNC-02 proposal): ADR-003 spike harness scope vs TEST-068/S01 TenantTx; API-054 skeleton and `/readyz` scope; TEST-057 mechanism-level pass; OPEN-R0-03 vendors (secret store + TEST-060, dashboards); unmapped §15.3 gates (dependency-cruiser, SBOM/signing, `actionlint`). Deferred lint rules (governed code absent): no-tenant-literal, no-money-number, no-io-in-tenant-tx, `queue.add` ban. S01 not authorized.** The paragraph below is history.

**(History) Current (2026-12-04, CKPT-R0-SYNC-02): S00-C7 MERGED / Enforcement VERIFIED (PR #4 as `a713e51`; PR run 47162813450 and `main` run 47163943854: `Quality gates` and `Security gates` SUCCESS; ruleset `protect-main` (id 28665602, active) requires both `Quality gates` and `Security gates` (GitHub Actions, integration 15368), with `non_fast_forward` and `deletion` preserved; ruleset updated 2026-12-04T07:23:18Z by the Architecture Owner, verified via public GitHub API 2026-12-04T07:26Z). Next exact action: S00-C8 only on explicit approval, with its objective named by the Architecture Owner (no repository source maps C8..C10). S00 completion stays GATED (remaining R0 LLD §17 work items, ADR-003 spike, OPEN-R0-03); S01 not authorized. Tracked, non-blocking: SECF-R0-01 (plain-TypeScript SAST coverage; evaluate the R0 LLD §15.3 lint rules and a TypeScript-aware engine before or with S01) and SECF-R0-02 (test image CVEs; no upgrade until a fixed upstream PG16 image exists) — `Docs/quality/ARCHITECTURE_AUDIT.md`. Remaining S00 work items (R0 LLD §17) unchanged.** The paragraph below is history.

**(History) Current (2026-12-03, CKPT-R0-S00-C7): S00-C6 CLOSED (PR #3 merged as `3ffb668`; `main` CI run 47156393662 SUCCESS). S00-C7 CI security gates (LLD-R0-TEST-059; objective chosen by the Architecture Owner, since no repository source mapped C7) IMPLEMENTED on branch `s00-c7-ci-security-gates`: CI job `Security gates` with the TEST-059 policy test, gitleaks, Semgrep, `pnpm audit`, Trivy SCA and container/IaC configuration scan, all blocking on high/critical. Next exact action: Architecture Owner opens and merges the C7 PR (required check `Quality gates`) and adds `Security gates` to ruleset `protect-main` as a required check; then S00-C8 only on explicit approval, with its objective named by the owner (no repository source maps C8..C10). Remaining S00 work items (R0 LLD §17): OTel bootstrap + collector (TEST-057), ADR-003 spike, TEST-055, TEST-061, API-054, lint rules; vendor-gated: secret store + TEST-060, dashboards (OPEN-R0-03). Still deferred: `actionlint`.** The paragraph below is history.

**(History) Current (2026-12-03, CKPT-R0-S00-C6): S00-C5 CLOSED (PR #2 merged as `5871934`; `main` CI run 47151578859 SUCCESS). S00-C6 RLS + transaction-local tenant-context verification foundation IMPLEMENTED on branch `s00-c6-rls-tenanttx` — test-only in `packages/db/test` (frozen §6.2.1 roles/helper/policy fixture on test-only tables, `pg` harness `withTenantContext`, 22 integration + 7 unit tests, 7 negative breaks proven). Next exact action: Architecture Owner reviews and merges the C6 PR (required check `Quality gates`); then S00-C7 only on explicit approval. Production TenantTx stays S01; PgBouncer pooled isolation stays with the ADR-003 spike. Still deferred: placement of TEST-055/059/060/061 and API-054; OPEN-R0-03 vendors gate S00 completion; `actionlint`.** The paragraph below is history.

**(History) Current (2026-12-03, CKPT-R0-S00-C5): S00-C5 Test Infrastructure Foundation IMPLEMENTED on branch `s00-c5-test-infrastructure` (Vitest 5.1.2 unit/integration projects in `@ems/db`, Testcontainers 12.2.2 PostgreSQL `postgres:16.16-alpine`, root `test` / `test:unit` / `test:integration`, CI `Quality gates` runs both suites). Docker Desktop installed and verified, so the C5 Docker condition is resolved. Next exact action: Architecture Owner reviews and merges the C5 PR (required check `Quality gates`); then S00-C6 only on explicit approval. C6 must not pull in S01 TenantTx (C0 §H). Still deferred: placement of TEST-055/059/060/061 and API-054; OPEN-R0-03 vendors gate S00 completion; `actionlint`.** The paragraph below is history.

**Current (2026-12-02): R0 S00 resumed by Architecture Owner instruction, run as checkpoints C0 → C10. CKPT-R0-S00-C1 COMPLETE (monorepo skeleton); CKPT-R0-S00-C2 COMPLETE (workspace/package foundation); CKPT-R0-S00-C3 COMPLETE (ESLint + Prettier + import boundaries); CKPT-R0-S00-C4 COMPLETE (GitHub Actions CI workflow, verified locally; no remote run yet). Next exact action: S00-C5 — Vitest + Testcontainers Foundation, only on explicit approval; prerequisite: Docker installed on the development machine.** C4-CLOSURE (2026-12-03): repository pushed to https://github.com/shershahh/EMS.git (`main` @ `bea3bd7`); real CI run 47125210175 SUCCESS (check `Quality gates`). **C4 CLOSED (2026-12-03, CKPT-R0-S00-C4-FINAL-CLOSURE):** ruleset `protect-main` requires `Quality gates` (GitHub Actions) on `main`, independently verified. **Next exact action: S00-C5 — Vitest + Testcontainers Foundation, on explicit approval. C5 READY — PENDING DOCKER (Docker not installed on the development machine).** Note: `main` now requires the check, so changes reach `main` subject to the ruleset. (Resolved owner action, kept for history:) make `Quality gates` a required status check on `main` — GitHub → Settings → Rules → Rulesets → New branch ruleset: target `main` (Include default branch), enable "Require status checks to pass", add check `Quality gates` (source: GitHub Actions); change nothing else. (Previously: add a GitHub remote + initial commit — DONE.) C3 deferred: LLD-named boundary tools (`eslint-plugin-boundaries`, `dependency-cruiser`) and EMS custom lint rules — added with the code they govern (see progress.md). Deferred to later S00 checkpoints (from C0 §H): placement of TEST-055/059/060/061 and API-054; C6 harness scope kept clear of S01 TenantTx; Docker install before S00-C5; OPEN-R0-03 vendors still gate S00 completion. The rest of this section is history.

**Sequencing decision (Architecture Owner, 2026-12-02): R1 LLD design is completed before R0 S00 implementation proceeds.** Sequencing only. R0 stays APPROVED, FC-R0-v1.0 stays FROZEN, and no blocker or defect is recorded.

| Item | State |
|---|---|
| S00 START READINESS | READY |
| S00 IMPLEMENTATION STATUS | INTENTIONALLY PAUSED/DEFERRED FOR R1 LLD DESIGN |
| S00 COMPLETION | GATED (see "S00 gate semantics") |
| R1 design | **APPROVED / FROZEN** (2026-12-02, CKPT-R1-APPROVAL): LLD incl. PATCH-01..04, FC-R1-v1.0 FROZEN, LLD-R1-ADR-001..005 APPROVED (ADR-004 spike-gated), CONFIG-HIERARCHY APPROVED |
| R1 implementation | **BLOCKED** (BLK-R1-01) — R1-FIRST-IMPLEMENTATION-SLICE = NONE; repository has no R0 implementation |

**Next exact action:** Architecture Owner instruction to resume R0 implementation at **S00 Foundation** (R0 LLD §17), followed by S01 → S13 and the R0 release gate. R1 implementation starts after that gate (first slice by dependency: SLC-R1-01, re-checked then). No R2a design. LLD-R1-ADR-001..005 stay PROPOSED until the Architecture Owner approves the completed LLD.

R0 implementation (deferred): S00 Foundation (`Docs/master/EMS_LLD_R0_v1.0.md` §17), then slice order S01 → S13. Resumes only on an explicit Architecture Owner instruction.

**S00 gate semantics** (from R0 LLD §17 row S00, §15.1, §15.3 DoD, §14.1, §14.5, §16.1 ADR-003):

| Dimension | State |
|---|---|
| S00 start | READY — S00 has no dependency (§17 "Depends on: —") |
| S00 vendor-independent work | monorepo, CI gates, lint rules, OTel SDK bootstrap + collector, ADR-003 spike; tests TEST-055, 057, 059, 061 |
| S00 vendor-dependent work (OPEN-R0-03) | secret-store wiring and the TEST-060 secret-rotation drill (managed secret store, §14.5); base dashboards (observability backend, §14.1) |
| S00 spike dependency | ADR-003 spike must select Mode A or B (§16.1 ADR-003) — an S00 work item, not a start dependency |
| S00 completion | GATED — §17 criterion "CI gates required on `main`" plus §15.3 DoD (all S00 tests green) need: OPEN-R0-03 secret-store and observability-backend vendors, and the ADR-003 spike result |

## Decisions the R1 design depends on (from Turn 1)

| Item | Status | Needed before |
|---|---|---|
| Configuration hierarchy L0–L5 (R0 LLD §6.6) | PROVISIONAL | Freezing any R1 configuration contract (PA-08, PA-25, HR-04, AT-02, leave/holiday policy). R1 design may consume it as provisional |
| OPEN-R1-01 plans, prices, trial, free/paid boundary | OPEN | R1 billing contract freeze (BL-01, BL-02, BL-11, PA-14) |
| OPEN-R1-02 entitlement codes for R1 features absent from §2.4 | OPEN | R1 Section 13 |
| OPEN-R1-03 counsel-approved STANDARD residency DPA | OPEN | First tenant document upload (ES-03, HR-11) |
| OPEN-R0-06 retention seed values | OPEN | First live tenant / R1 free-tier launch |
| OPEN-R1-04 GST rate(s), SAC per plan, platform billing entity | OPEN | First paid invoice (R1 exit) |
| OPEN-R1-05 legal-entity verification source (PA-17) | OPEN | Free-tier self-signup launch |
| OPEN-R1-06 R1 load profile and capacity budget | OPEN | R1 LLD §14/§15 load tests; R1 exit |
| LLD-R1-ADR-001..005 (billing control plane, ticket engine, outbound webhooks, PostGIS `ext`, ledger/punch partitioning) — allocated at CKPT-R1-P1 from AD-03, -05, -06, -01, -02. AD-04 is an LLD-decision | PROPOSED |
| OPEN-R1-07 billable treatment of exited employees when the tenant has no payroll | OPEN | First paid invoice (R1 exit) |
| OPEN-R1-08 competitor export formats for the import toolkit | OPEN | SLC-R1-14 exit (R1 exit criterion) | Architecture Owner approval before R1 freeze |
| OPEN-R0-03 e-sign (optional, HR-11) and email/push vendors | OPEN | Each R1 adapter. (GSP is not R1: e-invoice is BL-05, R2a — correction recorded at CKPT-R1-KO-02) |

## Decisions needed by slice (R0 implementation — deferred)

| Item | Status | Needed before |
|---|---|---|
| ADR-003 connection mode (spike result) | APPROVED ADR; mode selection pending spike (S00 work item) | S00 completion |
| OPEN-R0-03 secret store + observability backend vendors | OPEN (vendor selection) | S00 completion (secret-store wiring, TEST-060 drill, base dashboards) — not S00 start |
| Configuration hierarchy L0–L5 + precedence (R0 LLD §6.6) | PROVISIONAL — Architecture Owner decision | S06 |
| OPEN-R0-02 IdP vendor | OPEN (vendor; architecture approved in ADR-009) | S07 |
| CONF-R0-20 SCIM paging exception | PROVISIONAL — Architecture Owner decision | S07 |
| OPEN-R0-03 email/push vendor | OPEN (vendor selection) | S11 |
| KMS key/request prices as configuration | human input | before R0 exit (cost telemetry) |
| R0 load profile and capacity budget values | Product Owner / QA input | S13 |

## Decisions needed from people (exit, live tenant, future)

| ID | Decision | Nature | Owner | Needed by |
|---|---|---|---|---|
| OPEN-R0-01 | Approve or amend the §11.3 RPO/RTO proposals | Business | Abhishek Sharma | R0 exit |
| OPEN-R0-07 | Nominate Super-Admin #2 (distinct human, never an AI agent) | Governance | Abhishek Sharma | R0 exit |
| OPEN-R0-06 | Retention seed values (also gates prod WORM COMPLIANCE mode, R0 LLD R-05) | Legal/compliance | Counsel + Compliance Owner | before first live tenant / R1 launch |
| OPEN-R1-03 | Counsel-approved STANDARD residency DPA | Legal | Counsel | before first tenant document upload |
| OPEN-R1-01..02 | Plans/prices/trial; entitlement codes | Business | Product Owner | before R1 contract freeze |
| OPEN-R2a-01 | Statutory seeds, pilot agreements | Legal/compliance + business | Compliance Owner, business | End of R1 |
| OPEN-R2a-02 | Specialist Compliance Owner and Payroll SME Reviewer (two distinct humans) | Governance/compliance | Abhishek Sharma | Before R2a rule-set work |

## Post-approval change control

FC-R0-v1.0 is frozen: any material change to an R0 table, API, event, queue, permission, state machine, facade or configuration contract needs an ADR, compatibility analysis, migration/versioning, deprecation plan and a new snapshot (master prompt §17, R0 LLD §19).

## EMS internal clarification / ERRATA items (Blueprint is not edited by engineering)

CONF-R0-04, -05 (5 s MUST vs 60 s statement-timeout sentence), -07, -09, -11, -16, -17, -19, -20, CONF-R1-02 are recorded as EMS internal clarification / ERRATA items. No Blueprint v5.2 exists in the workspace; any Blueprint revision is a separate decision of the Architecture Owner.

# EMS — Blockers

## Active Tier-1 blockers

None. (Phase 0, 2026-12-01, re-checked at decision closure and at R0 LLD completion: no item requires fabricating tenant-isolation boundaries, statutory behaviour, destructive security/migration behaviour, or release ownership.)

## Gating items (not blockers to starting R0 implementation slice S00; they gate a later slice, S00 completion, production use or R0 exit)

Re-validated 2026-12-06 (CKPT-R0-S01-C2): no new Tier-1 blocker. (a) Tooling: `gh` CLI is not installed in the engineering environment, so the owner opens the single consolidated R0 PR from the compare URL (no token extraction attempted, C4 policy). (b) [CONFLICT, Tier-2, CONF-IMPL-R0-01] R0 LLD §17 places the idempotency interceptor (TEST-022) in S01 while its table `app.idempotency_keys` (LLD-R0-DB-027) ships in migration 0004 under S03; resolution [DERIVED]: S01-C4 builds the interceptor against a store port, TEST-022 completes when 0004 lands in S03; no contract change. D-3/OPEN-R0-03, D-4, OPEN-R0-02 unchanged. BLK-R1-01 unchanged.
Re-validated 2026-12-04 (CKPT-R0-SYNC-03): no new Tier-1 blocker. C8 implementation merged (PR #6, `a58befd`). Owner-only items that gate engineering are listed once in `Docs/execution/EXECUTION_PLAN.md` §5 (D-1..D-7): C9/C10 objective approval, OPEN-R0-01/02/03/07, staging cloud accounts, R1 owner inputs. BLK-R1-01 unchanged.
Re-validated 2026-12-04 (CKPT-R0-S00-C8): no new Tier-1 blocker. C8 closure waits on a Product Owner input (`budget_points`, TEST-061 capacity criterion, R0 LLD §15.3), tracked as a C8 acceptance item, not a design blocker. BLK-R1-01 unchanged.
Re-validated 2026-12-04 (CKPT-R0-SYNC-02): no new blocker. C7 merged (PR #4, `a713e51`, both jobs green). The owner admin action is done: ruleset `protect-main` requires `Quality gates` and `Security gates` (verified 2026-12-04T07:26Z via public GitHub API). S00 completion stays gated by the remaining R0 LLD §17 work items, the ADR-003 spike and OPEN-R0-03. SECF-R0-01 and SECF-R0-02 are tracked non-blocking findings (`Docs/quality/ARCHITECTURE_AUDIT.md`), not blockers. BLK-R1-01 unchanged.
Re-validated 2026-12-03 (CKPT-R0-S00-C7): no new blocker. Owner admin action (not a design blocker): add check `Security gates` to ruleset `protect-main` so TEST-059 holds "as required checks". Planning gap, resolved per checkpoint by the owner: no repository source maps S00-C8..C10 to objectives. BLK-R1-01 unchanged.
Re-validated 2026-12-03 (CKPT-R0-S00-C6): no new blocker. C6 needed no architecture decision: the frozen R0 LLD §6.2.1/§6.3 contract defines roles, helper, policy and fail-closed behaviour; production TenantTx is S01 and PgBouncer mode is the ADR-003 spike, both outside C6. BLK-R1-01 unchanged.
Re-validated 2026-12-03 (CKPT-R0-S00-C5): no new blocker. The Docker readiness condition for C5 is RESOLVED (Docker Desktop 29.10.1, Engine + Compose verified; Testcontainers PostgreSQL runs). BLK-R1-01 unchanged. Environment note, not a blocker: on this Windows machine the Docker CLI directory is not on the shell PATH of every session (Testcontainers uses the engine's named pipe and does not need the CLI).
Re-validated 2026-12-03 (CKPT-R0-S00-C4-FINAL-CLOSURE): the external gate below is RESOLVED — ruleset `protect-main` (active, `main`) requires status check `Quality gates` (integration 15368, GitHub Actions); verified via the public rules API. No open S00 gate from C4. Docker (not installed) is a C5 readiness condition, not a blocker. BLK-R1-01 unchanged.
Re-validated 2026-12-03 (CKPT-R0-S00-C4-CLOSURE, RESOLVED 2026-12-03): one new external gate, not a design blocker — `main` has no required status check (no protection, no rulesets); making check `Quality gates` required needs a repository-admin action by the owner (LLD §17 S00 completion criterion "CI gates required on `main`"). It gates the start of S00-C5 by instruction. BLK-R1-01 unchanged.
Re-validated 2026-12-02 (CKPT-R0-S00-C1): no new blocker. The repository is now a git repo with a pnpm/Turborepo skeleton (no commit yet); BLK-R1-01 stays OPEN (it clears at the R0 release gate). Environment note, not a blocker: Docker is not installed and is needed from S00-C5.
Re-validated 2026-12-02 (CKPT-R0-SYNC-01): no change.
Re-validated 2026-12-02 (CKPT-R1-KO-01): no change. The pause of S00 implementation for R1 LLD design is an Architecture Owner **sequencing decision**, not a blocker, and is deliberately not listed here (see `NEXT_ACTIONS.md`). R1 design kickoff Turn 1 found no Tier-1 blocker.
Re-validated 2026-12-02 (CKPT-R1-APPROVAL): no Tier-1 design blocker. R1 design APPROVED/FROZEN. One implementation-gate blocker recorded in the ledger: BLK-R1-01. CONFIG-HIERARCHY row below closed (approved).
Re-validated 2026-12-02 (CKPT-R1-P3, R1 LLD complete): no Tier-1 blocker. R1 exit depends on OPEN-R1-01, -03, -04, -06, -07, -08 and OPEN-R0-06, -07 (slice gates, R1 LLD §17); Architecture Owner approval of the R1 LLD is the next gate.
Re-validated 2026-12-02 (CKPT-R1-KO-02): no Tier-1 blocker; R1 open decisions OPEN-R1-04..06 and ADR candidates AD-01..06 are gates for the R1 freeze or R1 exit, not blockers to generating the R1 LLD.

| ID | Item | Blocks | Owner | Deadline |
|---|---|---|---|---|
| OPEN-R0-02 | IdP vendor (architecture already decided: managed IdP behind `IdentityProviderPort`) | Final freeze of the IdP vendor adapter (excluded from FC-R0-v1.0) | Abhishek Sharma | Before R0 implementation of slice S07 |
| OPEN-R0-07 | Super-Admin #2, a distinct human | Production use of two-person approvals (SECURITY_LOCK, storage-migration completion, grace extensions); R0 exit evidence for those flows | Abhishek Sharma | Before R0 exit |
| OPEN-R0-01 | RPO/RTO approval (Blueprint §11.3 targets are proposals) | R0 exit gate | Abhishek Sharma (business owner) | R0 exit |
| CONF-R0-20 | SCIM paging exception — PROVISIONAL (not in the R0 approval) | Implementing SCIM list paging (slice S07) | Architecture Owner | before S07 |
| ~~CONFIG-HIERARCHY~~ | Configuration hierarchy (R0 LLD §6.6) — **APPROVED as written 2026-12-02** (closed; row kept for history) | — | Architecture Owner | closed |
| ~~ADR-003 spike~~ | PgBouncer/Prisma mode evidence (S00 work item) — **RESOLVED 2026-12-06**: spike executed (C9, PR #7), Mode A selected by the Architecture Owner (ERRATA-R0-05); configuration frozen in `infra/pgbouncer/pgbouncer.ini` (row kept for history) | — | Engineering Owner | closed |
| OPEN-R0-03 | Secret store + observability backend vendors | S00 completion only (secret-store wiring, TEST-060 rotation drill, base dashboards) — not S00 start; email/push vendor gates S11 | Abhishek Sharma + security | before S00 completion |
| OPEN-R2a-02 | Specialist Compliance Owner and Payroll SME Reviewer, two distinct humans | First statutory rule-set review (DRAFT → REVIEWED) | Abhishek Sharma | Before R2a rule-set work |

Removed at decision closure: OPEN-R0-05 (owners named, `CURRENT_STATE.md`).
Resolved 2026-12-01: R0-APPROVAL (Architecture Owner approved the R0 LLD, ADR-001..010, FC-R0-v1.0 and CONF-R0-19; CONF-R0-20 and the configuration hierarchy were split out above as PROVISIONAL gates).

## Blocker ledger

| ID | Raised | Severity | Feature | Status | Resolution |
|---|---|---|---|---|---|
| BLK-R1-01 | 2026-12-02 | Implementation gate (not a design blocker) | all R1 (SLC-R1-01..15) | OPEN | R1 implementation BLOCKED: repository contains only Docs/ (no code, migrations, DB, infra, tests; not a git repo). R1 LLD §17 global entry gate = R0 release gate. Clears when R0 S00–S13 are implemented and the R0 release gate passes; first R0 step = S00 Foundation (paused by the sequencing decision until the Architecture Owner instructs) |

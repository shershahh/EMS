# EMS — Execution Checkpoint (resume here)

Single short entry point for a new session. Detail and history live in the files linked below; this
file is overwritten at each checkpoint (git history keeps the old versions). Last updated
**2026-12-10, CKPT-R0-S07-C1**.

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
- Verified HEAD at this checkpoint: the CKPT-R0-S07-C1 docs commit on top of `c3007bb` (S07-C1).
  Last CI-verified commit: `5bba8d8` (and `2f9198c`), PR #13 runs 48290787233 / 48290354873.
- **Local commits NOT pushed (2026-12-10):** `f446e2e` (S06-C1), `f75da65` (sync + S06 docs),
  `c3007bb` (S07-C1) and the S07-C1 docs commit — the push to `origin r0-consolidated-release` was
  refused by the session's permission policy; the owner must push (or authorize the push). CI for
  them: UNVERIFIED.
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
| S06 Config & entitlements | PARTIAL | **C1 0007 DONE locally (`f446e2e`)**; C2 services BLOCKED — see §5 |
| S07 Identity | PARTIAL | **C1 0008 DONE locally (`c3007bb`)**; IdP adapter, sessions, SCIM, PV-05/06, API-001..013/055 ← OPEN-R0-02 (IdP vendor), S02 saga (PA-1), S06-C2, S03-C2 (EVT-005..007); not yet gated in detail |
| S08–S12 | NOT STARTED | dependency chain S07 → S08 → S09; S10 ← S05/S06/S03; S11 ← S07/S03; S12 ← S08/S09/S11 |
| S13 Release verification | NOT STARTED | needs S00–S12 + staging (D-4) + 7-day SLO soak |

**R0 RELEASE GATE: NOT PASSED.** Missing: S00–S13 completion, staging deployment (D-4), Gates
1/2/3/4/10/12/13 green, 7 consecutive soak days, OPEN-R0-01 (RPO/RTO), OPEN-R0-07 (second Super-Admin).

## 4a. Last completed task — CKPT-R0-S07-C1 (2026-12-10)

Migration 0008 (`packages/db/migrations/0008_identity.sql` + `.down.sql`): DB-008 webhook_mappings,
DB-009 credential_mappings (control), DB-021 persons, DB-022 person_pii, DB-010 user_accounts (app),
byte-copied from LLD lines 1038–1066 and 1271–1334 (diff = 0); DB-011 scim_group_mappings left to 0009
per §6.4. Gate 1 allowlist +2. `packages/db/test/identity-tables.int.test.ts` 32 tests (same recipe as
S06-C1 plus composite-FK cross-tenant binding and analytics_ro never reading person_pii). Mutation run:
removing the person_pii FK and FORCE RLS on user_accounts → 3 failures; restored byte-identical.
0007 suite pinned to target 7. Gates (local): all PASS; integration --force db 211, api 26, kernel 23,
control-plane 8, crypto 8; ADR-003 burst refusals [0]. Owner-visible DDL note I1 (BLOCKERS 2026-12-10):
an INVITED user_account without idp_subject cannot be set to DEACTIVATED (CHECK as printed).

## 4b. Previous — CKPT-R0-S06-C1 (2026-12-10)

Migration 0007 (`packages/db/migrations/0007_config.sql` + `.down.sql`): DB-012..015 (control) and
DB-036, DB-037, DB-023 (app), DDL copied byte-for-byte from the LLD line ranges (diff = 0). No seed
(§6.5: modules/quotas in 0002; flags = code registry synced on deploy). Gate 1 allowlist +4 control
tables. `packages/db/test/config-tables.int.test.ts` 30 tests (control grant matrix + injection
mutation check, role read/write matrix, app ENABLE+FORCE RLS template, cross-tenant
SELECT/UPDATE/DELETE/INSERT/re-point + no-context as app_rw, analytics_ro scoped read, policy-weakening
mutation check, 30 constraint cases incl. EXCLUDE 23P01, down to 0006 + up). Mutation run: removing the
EXCLUDE and FORCE RLS made 2 tests fail; file restored byte-identical. Gates (local): format:check,
lint, test:ci-policy (19), test:lint-policy, test:feature-matrix, validate:feature-matrix, typecheck,
build, test:unit (10 tasks), test:integration --force (db 179, api 26, kernel 23, control-plane 8,
crypto 8; ADR-003 burst refusals [95,0]) all PASS.

## 5. S06 remaining components — eligibility (2026-12-10)

| Component | Status | Reason (decision ID) |
|---|---|---|
| EntitlementFacade.isEnabled + bitmap `t:{tid}:ent` | BLOCKED | E1: §10 says value = "bitmap + version"; EVT-003 carries a tenant-level `version` but no DDL column holds one (only per-row `version`) — source and encoding unspecified. E2: §10 "if both fail → deny paid modules" — no paid/free classification exists (`ref.modules` has none). E3: `valid_until` evaluation vs a cached bitmap with TTL "none". |
| Bitmap rebuild on change | BLOCKED | EVT-003 outbox/inbox ← S03-C2a O1/O7 |
| QuotaService.consume / check | BLOCKED | Q1: limit lives in `control.tenant_quotas` (no app_rw grant) but `consume(tx, …)` runs inside the caller's TenantTx — read path unspecified; missing-limit semantics unspecified. Alerts = EVT-004 ← O1/O2/O7 |
| ConfigFacade.resolve | BLOCKED | needs `org_unit_parents` / location / legal-entity tables (S09, 0010) for precedence + scope validation; L0 namespace schemas: none defined in R0; EVT-013 ← O1/O7; audit ← S04-C2 |
| CustomFieldFacade.definitions (read) | ELIGIBLE but low value alone | trivial read; no consumer until R1 |
| CustomFieldFacade.validate | BLOCKED | CF1: "regex (RE2 subset)" engine/dependency not selected |
| Custom-field publish / API-032 | BLOCKED | EVT-021 in the same tx ← O1/O7; audit ← S04-C2; JWT route ← S07 |
| API-029..031, 061..063 | BLOCKED | routes need PJWT/JWT (S07, OPEN-R0-02) and the services above |

## 6. Next exact task

1. **Owner:** push the local commits (or authorize the push) and check PR #13 CI. Decide E1–E3, Q1,
   CF1, I1 (new) plus the long-standing PA-1, genesis, A1, O1–O8, d6, D-3, D-4, OPEN-R0-02.
2. **Engineering (next session):** eligibility gate for **S08-C1 = migration 0009 DDL** (roles, role
   permissions, role assignments, scim group mappings — DB-011 + the §6.2 role tables; R0 LLD §6.4 row
   0009). Recipe (as S06-C1/S07-C1): locate DDL blocks, byte-copy by line range + parity diff, Gate 1
   allowlist only for control tables, RLS/grant/constraint suite with mutation checks, pin
   `identity-tables.int.test.ts` to `{ target: 8 }` (it asserts the exact version list), ci-policy pin,
   full gates. Check first: 0009 must not seed per-tenant system-role copies (that is PV-04
   provisioning, §6.5) and must reference only 0002/0008 objects. Then S09-C1 (0010 org tables, which
   also unblock part of ConfigFacade scope validation).

## 7. R1 readiness (BLK-R1-01)

R1 implementation may start only when: (1) the R0 release gate passes (§3 list); (2) R1 entry gates in
R1 LLD §17 hold, incl. OPEN-R1-01/-03/-04/-06/-07/-08 per slice and OPEN-R0-06/-07; (3) the AD-01 spike
before SLC-R1-07 (LLD-R1-ADR-004); (4) explicit owner authorization to implement R1. None is met.

## 8. Known risks / discoveries

- PERF-R0-01: ADR-003 1 000-burst start refusals vary with host load (today [95,0]); owner decision open.
- Suites that assert an exact migration version list must be pinned with `migrateUp(url, { target: N })`
  when a new migration lands (done for control/0003 and crypto/0006).
- Long records: `NEXT_ACTIONS.md` (history, newest first), `BLOCKERS.md` (re-validation per checkpoint),
  `progress.md` (ledger), `CURRENT_STATE.md` (evidence lines). Read this file first, then only the
  sections you need.

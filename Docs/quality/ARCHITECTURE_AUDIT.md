# EMS — Architecture Audit Log

One entry per audit (Phase 0 readiness audit; each release's Section 18 Principal Architect Review).

| Date | Audit | Scope | Result | CRITICAL | HIGH | Report |
|---|---|---|---|---|---|---|
| 2026-12-01 | Phase 0 — Master Blueprint Architecture Readiness Audit | Whole Blueprint v5.1, 221 features | R0 LLD READY · 0 Tier-1 · 21 Tier-2 conflicts · 10 open decisions | 0 | 0 | [EMS_Phase0_Readiness_Audit.md](EMS_Phase0_Readiness_Audit.md) |
| 2026-12-01 | Phase 0 — Decision Closure and State Reconciliation | Governance, 21 CONF items, OPEN-R0-04/05 | 21 conflicts RESOLVED/ACCEPTED · 2 errata (ERRATA-R0-01/02) · 0 Tier-1 · R0 not authorized | 0 | 0 | [CURRENT_STATE.md](../architecture/CURRENT_STATE.md) |
| 2026-12-01 | R0 Section 18 — Principal Architect Review | R0 LLD v1.0 | 13 findings; 0 CRITICAL; HIGH F-01/F-03 resolved (P3-PATCH-01, CONF-R0-19); HIGH F-08 open human decision (OPEN-R0-07) | 0 | 3 | [EMS_LLD_R0_v1.0.md §18](../master/EMS_LLD_R0_v1.0.md) |
| 2026-12-01 | R0 architecture approval remediation (CKPT-R0-REM-01) | R0 LLD §5.4.9.1, §6.2.7, §6.6, §7, §16.2, §18 | Supersedes the earlier row's "F-03 resolved": F-03 design documented, CONF-R0-19 OPEN (approval); CONF-R0-20 corrected to RFC 7644 (ERRATA-R0-04), OPEN; DB counts reconciled; config hierarchy PROVISIONAL | 0 | 1 open (F-03 approval) | [ERRATA.md](ERRATA.md) |
| 2026-12-01 | R0 final architecture approval gate (CKPT-R0-REM-02) | R0 LLD §5.4.9.1, §16.1, §16.2 | Found and fixed: destruction flow covered one regional KMS resource only; DR basis and key-count terminology made explicit; ADR-010 added. Ready for Architecture Owner approval | 0 | 0 open technical | ledger below |
| 2026-12-01 | R0 final surgical pre-approval gate (CKPT-R0-REM-03) | CURRENT_STATE, R0 LLD §5.4.9, §5.4.9.1, §16.1 ADR-010 | KMS deletion phases corrected; MRK marked selected implementation; stale current-state fields refreshed. READY FOR ARCHITECTURE APPROVAL | 0 | 0 open technical | ledger below |
| 2026-12-01 | R0 Architecture Owner approval (governance event, recorded on top of CKPT-R0-REM-03) | R0 LLD v1.0, ADR-001..010, FC-R0-v1.0 | APPROVED; baseline FROZEN; CONF-R0-20 and configuration hierarchy remain PROVISIONAL | 0 | 0 | ledger below |
| 2026-12-02 | Memory-layer validation and state reconciliation (CKPT-R0-SYNC-01) | 15 memory-layer files vs R0 LLD | Consistent on all decisions, contracts and IDs; stale pre-approval wording reconciled in 10 files; no design change | 0 | 0 | [progress.md](../execution/progress.md) |
| 2026-12-04 | S00-C7 post-merge governance verification (CKPT-R0-SYNC-02) | PR #4 merge, CI runs, ruleset `protect-main`, C7 known limits | C7 merged and green on `main`; `Security gates` added as a required check by the Architecture Owner, verified 2026-12-04T07:26Z (both checks required); 2 tracked non-blocking findings SECF-R0-01/02; no design or contract change | 0 | 0 | ledger below |
| 2026-12-04 | S00-C9 ADR-003 pooling-mode spike (CKPT-R0-S00-C9) | PgBouncer 1.26.1 + Prisma 7.10.1, Mode A/B, 1 000 concurrent TenantTx | Both modes pass; mode selection pending AO; SECF-R0-03 proposed (lint gap); GHSA-7589-6fvf-x4pw remediated by override | 0 | 0 | [ADR-003_SPIKE_EVIDENCE.md](ADR-003_SPIKE_EVIDENCE.md) |

## R0 findings ledger (original finding → remediation → current status)

Historical rows above are kept as written; this ledger is the current status.

| Finding (R0 LLD §18.1) | Original severity | Remediation | Current status |
|---|---|---|---|
| F-01 `public` schema / `search_path` | HIGH | P3-PATCH-01 (R0 §18.2) | RESOLVED |
| F-02 SCIM `startIndex` vs §11.1 | MEDIUM | v1.0 continuation-only rule → ERRATA-R0-04 RFC 7644 paging (CKPT-R0-REM-01); EMS limit wording (CKPT-R0-REM-02) | PROVISIONAL — technically resolved; not included in the 2026-12-01 R0 approval (CONF-R0-20) |
| F-03 KMS root nesting / DR key availability | HIGH | v1.0 "root = alias + policy" → ERRATA-R0-03 (CKPT-R0-REM-01) → multi-Region destruction flow, DR basis, LLD-R0-ADR-010 (CKPT-R0-REM-02) → KMS deletion phases, MRK as selected implementation (CKPT-R0-REM-03); R0 LLD §5.4.9.1, §16.1, CONF-R0-19 | RESOLVED — APPROVED 2026-12-01 (CONF-R0-19, LLD-R0-ADR-010) |
| F-04 DLQ replay after inbox retention | MEDIUM | P3-PATCH-02 | RESOLVED |
| F-05 email at-least-once | LOW | accepted | ACCEPTED |
| F-06 relay sweep O(tenants) | MEDIUM | risk R-07 with trigger | ACCEPTED (monitored) |
| F-07 ADMINS_ONLY needs role info | LOW | `hasSystemRole` facade | RESOLVED |
| F-08 two-person approvals without Super-Admin #2 | HIGH | human decision | OPEN — OPEN-R0-07 |
| F-09 audit pending tampering window | MEDIUM | SEC-015 residual, alerts | ACCEPTED (residual) |
| F-10 WORM COMPLIANCE vs unreviewed retention | MEDIUM | R-05 | ACCEPTED (pending OPEN-R0-06) |
| F-11 RLS helper function vs inline expression | LOW | equivalence documented | ACCEPTED |
| F-12 control idempotency in redis-control | LOW | fail-closed | ACCEPTED |
| F-13 `[ASSUMPTION]` defaults | LOW | registered | ACCEPTED |
| State integrity: CURRENT_STATE summary listed 9 ADRs and "ERRATA.md unchanged" after remediation | — | refreshed current-state fields (CKPT-R0-REM-03) | RESOLVED |
| DB count statements (remediation) | — | §6.2.7 reconciliation (CKPT-R0-REM-01) | RESOLVED |
| Configuration hierarchy status (remediation) | — | marked `[LLD-DECISION — PROVISIONAL]`, not frozen (CKPT-R0-REM-01) | PROVISIONAL — not included in the 2026-12-01 R0 approval |

## R0 implementation security findings ledger (SECF-R0)

Non-blocking security and quality findings from implementation checkpoints, tracked so they are neither ignored nor silently closed. A SECF item is not a Tier-1 blocker, not an ERRATA (no issued decision is corrected) and not an architecture risk in R0 LLD §16.4 (which is frozen design text). Each item is closed only by recorded evidence or an Architecture Owner decision.

### SECF-R0-01 — Plain-TypeScript SAST coverage limitation

| Field | Value |
|---|---|
| Status | KNOWN SECURITY-QUALITY LIMITATION — TRACKED (OPEN, non-blocking) |
| Detected | CKPT-R0-S00-C7 (2026-12-03, negative verification); recorded CKPT-R0-SYNC-02 (2026-12-04) |
| Source requirement | [BP] §5.5, §11.8 "Pull requests require passing SAST…"; R0 LLD §15.3 security row; LLD-R0-TEST-059; REQ-R0-055. Semgrep and its rule packs are an [LLD-DECISION] of C7, not a source requirement |
| Current coverage [VERIFIED] | CI job `Security gates` runs Semgrep 1.187.0 (digest-pinned) with packs `p/javascript`, `p/typescript`, `p/nodejs`, `p/github-actions`, severity ERROR blocking; `.semgrepignore` keeps test code in scope (15 files scanned at C7). Merged-main run 47163943854 passed |
| Demonstrated gap [VERIFIED at C7, local] | A plain-TypeScript `exec`/`eval` injection sample produced zero findings under those packs, and also under `p/security-audit` and `p/command-injection`. The community taint rules need framework request sources (e.g. Express `req`), so injection through plain function parameters is not traced |
| Why a limitation | The SAST gate exists and blocks, but does not provide complete TypeScript taint coverage. The project does not claim complete TypeScript SAST coverage |
| Residual risk | Today low: no `api`/`worker`/`doc-worker` code exists yet (S00). Rises from S01 when application code lands — command/code injection on paths without framework sources (LLD-R0-SEC-006 SQL injection, LLD-R0-SEC-007 command injection list SAST as verification) |
| Compensating controls | Existing: TypeScript strict typecheck; code review on every PR (`main` ruleset); gitleaks, `pnpm audit`, Trivy. Designed but NOT yet implemented: R0 LLD §15.3 lint row (`no-eval`, `no-restricted-imports` for PrismaClient, `child_process` ban in api/worker per LLD-R0-SEC-007, `$queryRawUnsafe` ban per LLD-R0-SEC-006) — the current `eslint.config.mjs` has none of these. Update 2026-12-04 (S00-C8, PR pending): `no-eval`, `no-implied-eval`, the PrismaClient import ban, the `child_process` ban (api/worker/doc-worker) and constant-only `$queryRawUnsafe`/`$executeRawUnsafe` are implemented in `eslint.config.mjs` with failing and passing fixtures (`tools/lint-policy/`). SECF-R0-01 stays OPEN: the TypeScript-aware engine evaluation is still pending |
| Blocks a current gate? | No. [DERIVED] The §15.3 "security" gate requires SAST to be present and blocking on critical/high, which it is; no authoritative source requires a specific engine or complete taint coverage. Not a Tier-1 blocker |
| Recommended evaluation | Before or with S01 (first application code): (1) land the §15.3 lint rules above (already-approved design, no new decision); (2) evaluate a TypeScript-aware engine (CodeQL `javascript-typescript` is the leading candidate; custom Semgrep taint rules the alternative) against the same negative sample plus a Nest-style sample, comparing detection, false positives, runtime and supply-chain footprint. No engine change without that evidence and Architecture Owner approval; CodeQL is NOT installed |
| Owner | Engineering Owner (evaluation); Architecture Owner (engine decision) |

### SECF-R0-02 — Test database image `postgres:16.16-alpine` carries fixable HIGH/CRITICAL CVEs

| Field | Value |
|---|---|
| Status | TRACKED — dependency/image maintenance (OPEN, non-blocking) |
| Detected | CKPT-R0-S00-C7 (2026-12-03); re-verified CKPT-R0-SYNC-02 (2026-12-04) |
| Image references [VERIFIED] | Only `packages/db/test/support/postgres.ts` (`POSTGRES_IMAGE = 'postgres:16.16-alpine'`), guarded by `packages/db/test/support/postgres.test.ts` (`/^postgres:16\.\d+-alpine$/`). No Dockerfile, Compose, Kubernetes, Terraform or other deployment configuration exists or references it. Test-only (C5/C6 Testcontainers) |
| Digest [VERIFIED] | `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` (Alpine 3.24.4); equals the current Docker Hub `16.16-alpine` tag (updated 2026-11-22). The repository pins the tag, not the digest (C5 decision) |
| Vulnerabilities [VERIFIED 2026-12-04] | Trivy 0.76.2 (same digest-pinned image as CI), `image --severity HIGH,CRITICAL --ignore-unfixed`: 40 fixable (39 HIGH, 1 CRITICAL) — 14 in Alpine packages (busybox, libcrypto3/libssl3, libxml2, ssl_client), 26 in the `gosu` Go binary built with Go stdlib 1.24.6 (CRITICAL CVE-2025-68121). Count unchanged from C7 |
| Fix availability | No newer PostgreSQL 16 Alpine tag exists (`16.16-alpine` is the latest); the fixes need an upstream image rebuild (Alpine package bumps, `gosu` rebuilt with a current Go). A compatible fixed version is NOT VERIFIED today |
| Why excluded from the blocking scan | C7 blocks on images that ship; this image never ships. It runs only as a throwaway local/CI container with a random per-run password and synthetic data. Trivy thresholds are unchanged |
| Residual risk | Low: CI runner and developer machine run a container with known CVEs for the length of a test run; no production exposure |
| C5/C6 compatibility | Any change must keep PostgreSQL major 16 ([LLD-DECISION] R0 LLD §15.1) and re-run the unit guard, `postgres.int.test.ts` and the 22 C6 `tenant-isolation.int.test.ts` cases (roles, FORCE RLS, fail-closed context, pooled interleaving) |
| Upgrade proposal (not approved, not implemented) | Candidate: the next upstream `postgres:16.x-alpine` rebuild that clears the findings, preferably pinned by digest. Steps: scan the candidate with the pinned Trivy, change the one constant, run unit + integration suites locally and in CI. Rollback: revert the one-line change. Alternative to compare: `postgres:16.16` Debian variant (not scanned) |
| Blocks anything? | No. Not an S00, C8 or R0 gate item |
| Owner | Engineering Owner |

### SECF-R0-03 — `PrismaClient` import ban does not cover the Prisma 7 generated-client path (PROPOSED)

| Field | Value |
|---|---|
| Status | PROPOSED — awaiting Engineering/Architecture Owner acceptance (OPEN, non-blocking) |
| Detected | CKPT-R0-S00-C9 (2026-12-04) |
| Source requirement | R0 LLD §4.4 [BP-CONSTRAINT] §1.1 p15: `PrismaClient` only in `packages/kernel/tenant-tx` and `packages/modules/*/infrastructure`; enforced by `eslint.config.mjs` (C8) on the module name `@prisma/client` |
| Demonstrated gap [VERIFIED, local] | Prisma 7's `prisma-client` generator emits the client inside the repository. `import { PrismaClient } from '../generated/prisma/client.js'` linted at `packages/db/src/x.ts` exits 0; the `@prisma/client` form is still rejected |
| Residual risk | Today none: no production code imports Prisma; only the test-only `packages/adr-003-spike` does. Rises in S01 when the generated client lands |
| Recommended fix | With S01 TenantTx: extend the ban to the generated-client import path (for example a `no-restricted-imports` pattern on `**/generated/prisma/**`) with failing and passing fixtures in `tools/lint-policy`; exempt only the allowed paths |
| Blocks anything? | No |
| Owner | Engineering Owner |

## Phase 0 headline findings

- The §14 matrix and §8.3 release scope agree exactly; no dependency cycles or rule violations.
- Highest-risk R0 ambiguities, all with fail-closed temporary decisions: outbox relay under forced RLS (CONF-R0-06), unlisted tenant-context paths such as SCIM (CONF-R0-07), control-schema tables vs the RLS gate (CONF-R0-04), TenantTx 5 s vs payroll 60 s (CONF-R0-05), S3 WORM adapter needed in R0 (CONF-R0-08), partitioning vs uniqueness (CONF-R0-13).
- Master prompt vs Blueprint divergences resolved in the Blueprint's favour: GUC name, money type, index leading column, audit content (CONF-R0-01/02/03/12).

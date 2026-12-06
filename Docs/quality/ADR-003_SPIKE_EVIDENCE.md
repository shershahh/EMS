# ADR-003 pooling-mode spike — evidence (S00-C9)

Checkpoint CKPT-R0-S00-C9 · 2026-12-04 · Sources: R0 LLD §16 LLD-R0-ADR-003, CONF-R0-14 (`CURRENT_STATE.md` decision
register), R0 LLD §5.4.1 (TenantTx shape), §6.2.1 (RLS template), §17 S00 row · Authorization: owner master execution
prompt of 2026-12-04, step 2 (test-only spike; production TenantTx, its I/O guard and the full TEST-068 stay in S01).

Status: **SPIKE EXECUTED — both modes pass every pooler-dependent acceptance scenario. Mode selection and the ADR-003 text
change need Architecture Owner approval (§6). ADR-003 itself is unchanged.**

## 1. Harness (test-only)

| Item | Value |
|---|---|
| Location | `packages/adr-003-spike/` (private workspace package; nothing imports it; not run by `test`, `test:unit`, `test:integration` or CI) |
| Run | `pnpm --filter @ems/adr-003-spike spike` (runs `prisma generate`, then Vitest; needs Docker) |
| Topology | test process → `pg.Pool` → Prisma 7 `@prisma/adapter-pg` → **PgBouncer `pool_mode = transaction`** → PostgreSQL 16. Fixture DDL over a direct superuser connection (CONF-R0-14: DDL never pooled) |
| PostgreSQL | `postgres:16.16-alpine` (same image as `@ems/db` integration tests; SECF-R0-02 applies), `max_connections=200` |
| PgBouncer | 1.26.1 (`pgbouncer --version`, libevent 2.1.13, OpenSSL 3.5.8), image `edoburu/pgbouncer:v1.26.1-p0@sha256:488422e38cff912895d0d65d8963fcd306e6ac589a724398b6eb8e294e94d624`, pinned by digest. `default_pool_size = 20`, `max_client_conn = 1200`, `auth_type = scram-sha-256` |
| Prisma | `prisma`, `@prisma/client`, `@prisma/adapter-pg` **7.10.1** (latest stable; npm `latest` tag points at `8.0.0-rc.40`, a release candidate, not used). `prisma-client` generator, Query Compiler enabled, no Rust query engine |
| Driver | `pg` 8.23.1 (repo pin) |
| Other | Testcontainers 12.2.2, Vitest 5.1.2, Node 26.10.0, Docker Desktop engine 29.10.1 (Windows 11, WSL2) |
| Fixture | Roles `migrator` (owner) / `app_rw` (NOSUPERUSER NOBYPASSRLS), schema `app`, `app.current_tenant()`, table `app.spike_probe` with ENABLE + FORCE RLS and the `tenant_isolation` policy — the R0 §6.2.1 template, same shape as the S00-C6 fixture |
| Transaction shape | `inTenantTx` = R0 LLD §5.4.1 statement for statement: `$executeRaw set_config('app.current_tenant', id, true)`, `$executeRaw set_config('statement_timeout', '5000', true)`, `{ timeout: 5000, maxWait: 2000, isolationLevel: 'ReadCommitted' }`. Not included (S01): TenantContext, `assertUuid`, replica routing, `readOnly`, I/O guard |

ADR-003 modes as they map onto Prisma 7.10.1:

| Mode | PgBouncer | Prisma / driver |
|---|---|---|
| A | `max_prepared_statements = 0` | URL carries `pgbouncer=true`; adapter-pg **without** `statementNameGenerator` → `pg` sends unnamed extended-protocol statements |
| B | `max_prepared_statements = 200` | URL without `pgbouncer=true`; adapter-pg **with** `statementNameGenerator` → `pg` sends named prepared statements that PgBouncer tracks and re-prepares per server connection |

## 2. Results (three consecutive runs, 2026-12-04, 15/15 tests passed each run)

Raw lines: `packages/adr-003-spike/results/adr-003-results.jsonl` (written per run, gitignored). Values are run1/run2/run3.

| ADR-003 acceptance item | Scenario | Mode A | Mode B |
|---|---|---|---|
| Pooling mode | `SHOW CONFIG` via PgBouncer admin console | `pool_mode=transaction`, `max_prepared_statements=0` | `pool_mode=transaction`, `max_prepared_statements=200` |
| `set_config(…, true)` isolation across pooled transactions | 1 tx binds a tenant, then 200 tx bind none; read `current_setting`, backend pid, visible rows | 20/20/20 server backends reused, 0/0/0 leaked contexts, 0 rows visible | same: 20/20/20, 0/0/0, 0 |
| Forced RLS through the pooler | other tenant sees 0; no context sees 0; cross-tenant INSERT and no-context INSERT rejected (`row-level security`); owner tenant sees its row; connection usable after the errors | pass | pass |
| Prepared statements | `pg_prepared_statements` on the backend after model queries in one tx | 0/0/0 (no named statements) | 11/11/11 (named statements present server-side) |
| Interactive tx under concurrency + error-free statement reuse | **1 000 concurrent TenantTx**, 50 tenants, 20 server connections, client pool 1 000; each tx inserts, reads back, checks context | 0 failures, 0 cross-tenant reads, 1 000 rows persisted; 1 840 / 1 912 / 1 938 ms | 0 failures, 0 cross-tenant reads, 1 000 rows persisted; 1 549 / 1 764 / 1 813 ms |
| 5 s abort (TEST-068 timing part) — LLD shape | TenantTx with a write, then `pg_sleep(7)` | `57014 canceling statement due to statement timeout` at 5 009 / 5 006 / 5 007 ms; write rolled back; `statement_timeout` leaked to 0 of 40 later tx | same: 5 009 / 5 007 / 5 005 ms; rolled back; 0 leaked |
| 5 s abort — Prisma `timeout` alone (no server-side timeout) | same, without the `statement_timeout` line | **not interrupted**: returns `P2028 A commit cannot be executed on an expired transaction` at 7 011 / 7 008 / 7 016 ms; write rolled back; 0 leaked contexts; 0 idle-in-transaction | same at 7 011 / 7 010 / 7 010 ms |
| Negative control | named statements (Mode B client) against `max_prepared_statements = 0` | 191 / 192 / 192 of 200 tx fail: `P2039 … 42P05 prepared statement "s_…" already exists` | — |

Supporting runs before the final harness (same results; earlier harness used `maxWait` 5 000): runs at 11:32Z, 11:33Z,
11:34Z, 11:36Z and a clean-`generate` run after the `effect` override.

## 3. Findings

- **F-1 [VERIFIED, source + behaviour] Mode A's Prisma flag has no consumer in Prisma 7.10.1.** The client runtime is a WASM
  query compiler plus a driver adapter. `pgbouncer` appears nowhere in `@prisma/client/runtime` or `@prisma/adapter-pg`
  (grep, 2026-12-04); adapter-pg sends a statement name only when `statementNameGenerator` is configured
  (`@prisma/adapter-pg` `dist/index.mjs` `performIO`). What actually separates Mode A from Mode B on this version is that adapter
  option. Mode A ran with `?pgbouncer=true` in the URL and used no named statements. A run without the flag was **not
  executed**, so "inert" rests on the source inspection only.
- **F-2 [VERIFIED] PgBouncer's `max_prepared_statements` is what makes named statements safe in transaction pooling.** With
  it at 0, named statements fail on almost every transaction (42P05); with 200, 1 000 concurrent transactions ran with 0 errors.
- **F-3 [VERIFIED] Prisma's interactive-transaction `timeout` does not abort an in-flight statement.** It is enforced at the
  next Prisma operation (here the commit, P2028), so a statement still running at 5 s holds the server connection until it
  finishes. The LLD §5.4.1 line `set_config('statement_timeout', '5000', true)` is what delivers the 5 s abort, and it works
  through PgBouncer in both modes without leaking to the next borrower. S01 must keep that line; Prisma's `timeout` alone is not
  sufficient for TEST-068.
- **F-4 [VERIFIED] Lint gap, proposed SECF-R0-03.** The C8 rule banning `PrismaClient` outside `packages/kernel/tenant-tx` and
  `packages/modules/*/infrastructure` matches the module name `@prisma/client`. Prisma 7's `prisma-client` generator emits the
  client into the repository, imported by relative path (`…/generated/prisma/client.js`); an import of that path at
  `packages/db/src/x.ts` lints clean (exit 0), while the `@prisma/client` form is still rejected. The spike package relies on
  this (it is test-only and imports nothing into production code). Fix belongs with S01 TenantTx (cover the generated-client
  path); not changed here because it alters a C8 governance rule. See `ARCHITECTURE_AUDIT.md`.
- **F-5 [VERIFIED] Dependency advisory.** `@prisma/config@7.10.1` pins `effect@3.20.0`, affected by GHSA-7589-6fvf-x4pw
  (HIGH, ReDoS, patched ≥ 3.22.1). It would fail the `pnpm audit --audit-level high` security gate. Remediation: a pnpm
  override scoped to that edge, `'@prisma/config>effect': 3.22.6` (`pnpm-workspace.yaml`); audit after: 3 moderate, 0 high
  (the 3 pre-existing). Remove the override when Prisma ships a patched pin.

## 4. Limitations (what this spike does NOT prove)

- Single host, Docker Desktop on Windows; container network, not the production network or managed PgBouncer. Timing numbers
  are not a performance benchmark (3 runs, no warm-up control); Mode B's ~10 % faster wall time is not a supported claim.
- Concurrency is 1 000 client connections multiplexed onto one PgBouncer pool of 20 server connections; multiple app
  instances, PgBouncer restarts, failover and `server_lifetime` rotation were not exercised.
- FORCE RLS was exercised as `app_rw` (a non-owner); the owner (`migrator`) only connects directly for DDL and was not
  pooled. A Mode A run without `pgbouncer=true` was not executed (F-1).
- PgBouncer image is the community `edoburu/pgbouncer` build (the `pgbouncer/pgbouncer` Docker Hub image stops at 1.25.2 as
  of 2026-12-04). The production PgBouncer build/version is a deployment choice still to be fixed by the ADR update.
- TEST-068's I/O guard (`SYSTEM_IO_IN_TRANSACTION`) and the production TenantTx are S01; TEST-068 is **not** complete.
- R1 kickoff asked to verify `prisma db pull` handling of `geo_point` "in the same spike"
  (`Docs/master/EMS_R1_Design_Kickoff_Turn2.md` line 82). **Not executed**: no `geo_point` column exists in R0 and
  PostGIS is not in the test image. Carried forward.

## 5. Recommendation [DECIDED 2026-12-06 — Mode A selected by the Architecture Owner; see ERRATA-R0-05]

Select **Mode A** for R0: PgBouncer `max_prepared_statements = 0`; Prisma 7 adapter-pg **without** `statementNameGenerator`;
migrations and DDL on the direct connection (unchanged). Reasons: both modes passed every scenario, so the evidence does not
favour Mode B functionally; Mode A has no named-statement state in PgBouncer to size or rotate; it is ADR-003 item 7's
"known conservative" fallback; and a later move to Mode B is configuration-only (ADR-003 item 8) and can be re-measured
on production-shaped infrastructure. Mode B remains viable on this evidence if the Architecture Owner prefers plan caching.

## 6. ADR-003 update (recorded as ERRATA-R0-05 in `Docs/quality/ERRATA.md`; frozen LLD text not rewritten)

1. Item 1: define the modes by what Prisma 7 actually exposes — Mode A: `max_prepared_statements = 0` + adapter-pg without
   `statementNameGenerator`; Mode B: `max_prepared_statements > 0` + adapter-pg with `statementNameGenerator`. Note that
   `pgbouncer=true` has no effect on Prisma 7's driver-adapter client (F-1).
2. Item 4 "Selected": Mode A (or B per the owner), with versions: Prisma 7.10.1, `@prisma/adapter-pg` 7.10.1, `pg` 8.23.1,
   PgBouncer 1.26.1, PostgreSQL 16; evidence: this file.
3. Item 6: record the frozen PgBouncer settings (`pool_mode = transaction`, `max_prepared_statements`) and the connection
   string form for `app_rw`.
4. Cross-reference F-3 under LLD-R0-ADR-001 / §5.4.1: the server-side `statement_timeout` line is load-bearing for the 5 s abort.

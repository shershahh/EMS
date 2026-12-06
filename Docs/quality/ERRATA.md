# EMS — Errata

Corrections to previously issued LLD decisions. Historical LLD text is never silently rewritten; every correction is recorded here and future sessions must read the entries that apply to their release.

Entry format: `ERRATA-ID · Detected In · Affected Artifact · Affected Release · Original Decision · Problem · Corrected Decision · Reason · Migration Impact · Compatibility Impact · Affected Contracts · Status`.

## Entries

ERRATA-R0-01/02 correct Phase 0 temporary decisions recorded in `EMS_Phase0_Readiness_Audit.md` §F.1 (written before any release LLD existed; that audit text is left as written). ERRATA-R0-03/04 correct R0 LLD v1.0 text. Each entry's `Current status` row is authoritative; earlier `Status` rows are kept as written.

### ERRATA-R0-01 — TenantTx timeout (CONF-R0-05)

| Field | Value |
|---|---|
| Detected In | Phase 0 decision closure, 2026-12-01 (CKPT-PHASE0-02) |
| Affected Artifact | `EMS_Phase0_Readiness_Audit.md` §F.1 row CONF-R0-05; §G payroll-risk row; `DB_CONTRACTS.md` timeouts line; `ADR-INDEX.md` topic "TenantTx timeout profiles"; `ARCHITECTURE.md` open-decision line |
| Affected Release | R0 (PA-04 TenantTx contract), R2a (PY-04 payroll calculation) |
| Original Decision | Two TenantTx timeout profiles: `default` ≤ 5 s and `payroll_chunk` ≤ 60 s used only by the `payroll` queue |
| Problem | Creates a TenantTx longer than the Blueprint's hard limit (§1.1 p15: "A TenantTx MUST NOT be held longer than 5 seconds"), holds row locks and a pooled connection for up to 60 s under PgBouncer transaction mode, and invites network or CPU work inside an open transaction |
| Corrected Decision | TenantTx ≤ 5 s is the only profile. Payroll calculation (decimal.js) runs outside any DB transaction. Each keyset batch (§7.9, 200–500 employees) uses short TenantTx units only to read inputs and to persist results/state transitions; SQL-pushed aggregates must fit inside the same 5 s budget per batch. No external network call while any transaction is open. The §1.1 sentence "payroll chunk transaction raises statement_timeout to a documented maximum of 60 seconds" is kept only as a role-level statement ceiling backstop; it is never a transaction-duration budget, and a TenantTx exceeding 5 s is a defect that aborts and alerts |
| Reason | User decision (decision closure) aligned to the Blueprint MUST; §1.1 p15 contains both the 5 s MUST and the 60 s statement-timeout sentence → recorded as an intra-Blueprint `[CONFLICT]`, resolved by the MUST; recorded as an EMS internal clarification / ERRATA item (no Blueprint v5.2 exists) |
| Migration Impact | None (nothing built) |
| Compatibility Impact | R2a payroll design must persist per-batch intermediate results (already required by §7.9) and keep calculation out of transactions |
| Affected Contracts | TenantTx provider contract (R0 freeze candidate); payroll worker job contract (R2a) |
| Status | APPLIED to state files; ADR required in R0 LLD |
| Current status (2026-12-02, CKPT-R0-SYNC-01) | CLOSED — ADR written as LLD-R0-ADR-001, APPROVED 2026-12-01; TenantTx contract frozen in FC-R0-v1.0 |

### ERRATA-R0-02 — Outbox relay transaction boundary (CONF-R0-06)

| Field | Value |
|---|---|
| Detected In | Phase 0 decision closure, 2026-12-01 (CKPT-PHASE0-02) |
| Affected Artifact | `EMS_Phase0_Readiness_Audit.md` §F.1 row CONF-R0-06; `ADR-INDEX.md` topic "Outbox relay tenant context and per-aggregate ordering" |
| Affected Release | R0 (PA-29) and every event consumer |
| Original Decision | "Relay iterates tenants with pending work and processes each tenant inside a TenantTx; per-aggregate ordering by locking the oldest unpublished row per aggregate" |
| Problem | "Processes each tenant inside a TenantTx" can be read as publishing to the broker while the transaction and row locks are open, which breaks the 5 s TenantTx limit on broker latency and couples DB locks to an external system |
| Corrected Decision | Per tenant: (1) short claim/lease TenantTx marks a bounded batch of the oldest unpublished row per aggregate as leased; (2) commit; (3) publish outside any transaction; (4) separate short TenantTx records the result (published / attempt count / lease release); (5) expired leases are reclaimed and retried idempotently (consumers dedupe via `inbox_events`). Per-aggregate `seq` ordering preserved: the next row of an aggregate is not claimed while an earlier row is leased or unpublished. No `BYPASSRLS`; tenant isolation is not weakened |
| Reason | User decision (decision closure); consistent with §1.2 p15 outbox/inbox and §1.1 p15 TenantTx limit |
| Migration Impact | None (nothing built); `outbox_events` gains lease columns at R0 design time |
| Compatibility Impact | At-least-once delivery explicit; consumers must stay idempotent (already §1.2) |
| Affected Contracts | `outbox_events` table, relay job, event envelope |
| Status | APPLIED to state files; ADR required in R0 LLD |
| Current status (2026-12-02, CKPT-R0-SYNC-01) | CLOSED — ADR written as LLD-R0-ADR-004, APPROVED 2026-12-01; relay/outbox contracts frozen in FC-R0-v1.0 |

### ERRATA-R0-03 — Key hierarchy semantics (CONF-R0-19)

| Field | Value |
|---|---|
| Detected In | R0 architecture approval remediation, 2026-12-01 (CKPT-R0-REM-01) |
| Affected Artifact | `EMS_LLD_R0_v1.0.md` §5.4.9, §16.2 CONF-R0-19, §18.1 F-03, §20 header; `CURRENT_STATE.md` decision register |
| Affected Release | R0 (PA-23), R2b (PA-24 shredding) |
| Original Decision | "The Tenant Root CMK is realized as the per-tenant KMS alias namespace and key policy"; DR-region key availability not stated |
| Problem | An alias prefix and a key policy are not cryptographic keys, so the wording implied a root key that does not exist; regional failover to `ap-south-2` [BP] §5.2/§11.3 would leave ciphertext without a reachable key |
| Corrected Decision | No Tenant Root CMK key exists; KEK-A and KEK-B are the tenant's only cryptographic roots (independent AWS KMS keys); alias/policy are grouping and access control only. KEKs and the Class C key are KMS multi-Region keys with an `ap-south-2` replica. Envelope flows, destruction invariant, backup/PITR, HMAC and lifecycle documented in §5.4.9.1 |
| Reason | Architecture approval review; Blueprint terminology must not be silently redefined |
| Migration Impact | None (nothing built); multi-Region must be set at key creation, before first tenant provisioning |
| Compatibility Impact | KMS key resources per tenant: 2 logical, 4 regional (cost telemetry) |
| Affected Contracts | Crypto hierarchy (FC-R0-v1.0, now excluded from the freeze until approval) |
| Status | APPLIED to LLD; CONF-R0-19 OPEN — Architecture Owner approval required |
| Follow-up (CKPT-R0-REM-02) | Destruction flow in R0 LLD §5.4.9.1 previously deleted only one regional KMS resource; now disables and deletes every regional resource of the logical key. DR basis stated as [BP] §11.3/§11.4 active-passive failover. Decision recorded as LLD-R0-ADR-010. Status now TECHNICALLY RESOLVED — PENDING ARCHITECTURE APPROVAL |
| Follow-up (CKPT-R0-REM-03) | REM-02 flow showed replica and primary 7-day windows as parallel; corrected: primary stays PendingReplicaDeletion until the replica is deleted, then starts its own 7-day window (KMS range 7–30); DisableKey = immediate, reversible inaccessibility, not deletion. Multi-Region keys recorded as the selected implementation, not a Blueprint mandate |
| Approval (2026-12-01) | CONF-R0-19 approved by the Architecture Owner via LLD-R0-ADR-010 as part of the R0 approval event |
| Current status (2026-12-02, CKPT-R0-SYNC-01) | CLOSED — APPROVED; crypto hierarchy included in FC-R0-v1.0 (supersedes "excluded from the freeze" above) |

### ERRATA-R0-04 — SCIM pagination (CONF-R0-20)

| Field | Value |
|---|---|
| Detected In | R0 architecture approval remediation, 2026-12-01 (CKPT-R0-REM-01) |
| Affected Artifact | `EMS_LLD_R0_v1.0.md` §5.4.2, §7 standards, API-009 (and API-011 "as 009"), §16.2 CONF-R0-20, §18.1 F-02, TEST-005 |
| Affected Release | R0 (PA-01) |
| Original Decision | SCIM `startIndex` accepted only as a keyset continuation with a server-side cursor per (credential, filter) for 10 minutes; any other `startIndex` → `400 invalidValue` |
| Problem | Violates RFC 7644 §3.4.2.4 (any `startIndex` ≥ 1 is valid; < 1 is treated as 1) and breaks IdP clients that request arbitrary pages |
| Corrected Decision | Protocol-boundary exception: `/scim/v2/*` implements RFC 7644 paging (`startIndex`, `count` ≤ 200, `totalResults`, `itemsPerPage`, `Resources`, SCIM error schema), offset-based inside TenantTx, no cursor state. Generic EMS APIs keep cursor pagination |
| Reason | External protocol conformance |
| Migration Impact | None |
| Compatibility Impact | None for EMS APIs; SCIM clients gain standard behaviour |
| Affected Contracts | API-009..011 paging; the `400 invalidValue` rule is withdrawn (it was never an EMS error-catalog code) |
| Status | APPLIED to LLD; CONF-R0-20 OPEN — Architecture Owner approval required (exception to §11.1) |
| Current status (2026-12-02, CKPT-R0-SYNC-01) | APPLIED to LLD; CONF-R0-20 PROVISIONAL — technically resolved, not included in the 2026-12-01 R0 approval, not frozen; Architecture Owner decision needed before slice S07 |

### ERRATA-R0-05 — ADR-003 mode selection and Prisma 7 mode wording (CONF-R0-14)

| Field | Value |
|---|---|
| Detected In | S00-C9 ADR-003 spike, 2026-12-04 (CKPT-R0-S00-C9); decision 2026-12-06 (CKPT-R0-SYNC-04) |
| Affected Artifact | `EMS_LLD_R0_v1.0.md` §16.1 LLD-R0-ADR-003 items 1, 4, 6; §16.2 CONF-R0-14; `ADR-INDEX.md` |
| Affected Release | R0 (all database access), cross-release |
| Original Decision | Item 1 defines Mode A as "Prisma `pgbouncer=true` … with PgBouncer `max_prepared_statements = 0`" and Mode B as "Prisma without `pgbouncer=true`"; item 4 "Selected: pending spike" |
| Problem | Prisma 7's driver-adapter client (`@prisma/adapter-pg`) has no consumer for `pgbouncer=true` (spike finding F-1), so the mode cannot be chosen by that URL parameter; the selection itself was pending |
| Corrected Decision | Mode A = PgBouncer `pool_mode = transaction`, `max_prepared_statements = 0`, and `@prisma/adapter-pg` WITHOUT `statementNameGenerator`; Mode B = `max_prepared_statements > 0` and the adapter WITH `statementNameGenerator`. **Selected: Mode A** (Architecture Owner, 2026-12-06). Verified versions: Prisma 7.10.1, `@prisma/adapter-pg` 7.10.1, `pg` 8.23.1, PgBouncer 1.26.1, PostgreSQL 16.16. Item 6 frozen settings: `infra/pgbouncer/pgbouncer.ini` (pool mode, prepared statements, reset query, startup parameters, auth type); the `app_rw` URL points at PgBouncer and does not rely on `pgbouncer=true`; migrations and DDL use the direct connection (unchanged). Cross-reference LLD-R0-ADR-001 / §5.4.1: the server-side `statement_timeout` line is load-bearing for the 5 s abort (spike F-3) |
| Reason | Evidence: both modes passed every scenario (3 runs, 15/15); Mode A has no named-statement state to size, is item 7's conservative fallback, and Mode B stays a configuration-only move (item 8) |
| Migration Impact | None (no production database yet) |
| Compatibility Impact | None; enforcement: ESLint bans `statementNameGenerator` outside `packages/adr-003-spike`; `packages/db/test/pgbouncer-config.test.ts` guards the frozen settings |
| Affected Contracts | Connection configuration (frozen by this entry); TEST-068 re-runs on production TenantTx in S01 |
| Status | CLOSED — APPROVED (Architecture Owner decision 2026-12-06); this entry is authoritative over item 1's `pgbouncer=true` wording |

## Not errata

Blueprint inconsistencies found in Phase 0 are conflicts (`CONF-*`), not errata — see `Docs/quality/EMS_Phase0_Readiness_Audit.md` §F.1. Engineering does not edit the Blueprint.

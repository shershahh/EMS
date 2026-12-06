# EMS — ADR Index

Check this index before any architectural decision; never duplicate an ADR. ADR IDs use `LLD-<Rx>-ADR-NNN` and are allocated in first-use order inside a release LLD. ADRs are drafted by agents or engineers and approved only by the human Architecture Owner (see `CURRENT_STATE.md`). LLD-R0-ADR-001..010 approved at the R0 Architecture Owner approval event, 2026-12-01.

## Register

| ADR ID | Title | Status | Releases | Blueprint refs | LLD section |
|---|---|---|---|---|---|
| LLD-R0-ADR-001 | TenantTx ≤ 5 s and long-work transaction boundary | APPROVED 2026-12-01 | R0–R5 (R2a payroll) | §1.1 p15, §7.9 p36 | R0 §5.4.1, §8, §16.1 |
| LLD-R0-ADR-002 | Control-schema allowlist, control-plane DB roles, no BYPASSRLS | APPROVED 2026-12-01 | R0–R5 | §1.1 p14-15, Gate 1 | R0 §6.1, §6.2, §16.1 |
| LLD-R0-ADR-003 | PgBouncer / Prisma prepared-statement and pooling mode | APPROVED 2026-12-01 — Mode A SELECTED 2026-12-06 by the Architecture Owner on the S00-C9 spike evidence (ERRATA-R0-05; `Docs/quality/ADR-003_SPIKE_EVIDENCE.md`; frozen config `infra/pgbouncer/pgbouncer.ini`) | R0–R5 | §1.1 p15 | R0 §6.4, §16.1 |
| LLD-R0-ADR-004 | Outbox relay claim/publish/ack, tenant work signal, per-aggregate ordering | APPROVED 2026-12-01 | R0–R5 | §1.1, §1.2 | R0 §9.2, §16.1 |
| LLD-R0-ADR-005 | Verified-credential tenant-context sources | APPROVED 2026-12-01 | R0, R1, R3 | §1.1, §6.2, §6.3 | R0 §5.4.2, §6.3, §16.1 |
| LLD-R0-ADR-006 | Identity anchor: user account ↔ person ↔ employee | APPROVED 2026-12-01 | R0–R5 | §1.4 p17 | R0 §5.4.2, §6.2.4, §16.1 |
| LLD-R0-ADR-007 | `audit_events` family: partitioning, uniqueness, asynchronous chaining | APPROVED 2026-12-01 | R0–R5 | §1.4, §11.6 | R0 §5.4.5, §6.2.4, §16.1 |
| LLD-R0-ADR-008 | S3 ap-south-1 WORM adapter in R0 with single-provider storage config | APPROVED 2026-12-01 | R0, R2b | §1.4, §3.4, §8.6 | R0 §5.4.10, §11.3, §16.1 |
| LLD-R0-ADR-009 | Managed IdP behind `IdentityProviderPort` | APPROVED 2026-12-01 — vendor OPEN-R0-02 (implementation-time, before slice S07) | R0, R3, R5 | §5.1 | R0 §5.4.2, §16.1 |
| LLD-R0-ADR-010 | Tenant key hierarchy and DR-region key availability (no root key; multi-Region KEKs) | APPROVED 2026-12-01 | R0–R5 | §1.9, §2.6, §5.2, §11.3, §11.4 | R0 §5.4.9.1, §16.1 |
| LLD-R1-ADR-001 | Billing in the control plane: IBillingGateway, Class C billing tables, cross-plane billable snapshot (was AD-03) | APPROVED 2026-12-02 (proposed CKPT-R1-P1) | R1–R3 | §4, §1.1 | R1 §4.7, §5.4.9, §6.2.5; full text of ADR-001..005 in R1 §16.1 (CKPT-R1-P3) |
| LLD-R1-ADR-002 | Universal ticket engine and confidential-case visibility (was AD-05) | APPROVED 2026-12-02 | R1, R4 | §14.9, §14.5 HR-24 | R1 §5.4.5 |
| LLD-R1-ADR-003 | Outbound webhooks: egress, signing, delivery; API keys reuse LLD-R0-ADR-005 (was AD-06) | APPROVED 2026-12-02 | R1+ | §3.2, §14.1 PA-10 | R1 §5.4.11 |
| LLD-R1-ADR-004 | PostGIS + btree_gin in a dedicated `ext` schema; no role search_path change (was AD-01) | APPROVED 2026-12-02 — implementation-gated: AD-01 spike must pass before SLC-R1-07 | R1, R2a, R3 | §6.2 | R1 §6.1, §6.2.1 |
| LLD-R1-ADR-005 | Partitioning vs uniqueness: leave ledger and attendance punches (monthly partitions + key registry) (was AD-02) | APPROVED 2026-12-02 | R1, R2a | §11.6, §6.2, §1.4 | R1 §6.2.3 |

## ADR topics confirmed for R0 (materiality re-audited 2026-12-01, CKPT-PHASE0-03) — now allocated as LLD-R0-ADR-001..009 above

Test: multiple modules · cross-release compatibility · security/tenant isolation · data model · performance/scalability · deployment topology · external contract · hard to reverse.

| Topic | Materiality criteria met | Decided direction | Source |
|---|---|---|---|
| TenantTx ≤ 5 s and payroll transaction boundary | Cross-release contract (R0 → R2a), concurrency, performance; reconciles §1.1 5 s MUST with the §1.1 60 s statement-timeout sentence | No 60 s profile; calculation outside transactions; short read/persist TenantTx; no network calls in a transaction | CONF-R0-05, ERRATA-R0-01 |
| Outbox relay claim/publish/ack boundary and per-aggregate ordering | Tenant isolation, eventing, cross-module contract | Claim/lease TenantTx → commit → publish → ack TenantTx → idempotent retry; no `BYPASSRLS` | CONF-R0-06, ERRATA-R0-02 |
| PgBouncer / Prisma prepared-statement and pooling mode | Deployment topology, reliability, hard to reverse | Decided by an R0 spike on the pinned versions; migrations on a direct connection | CONF-R0-14 |
| `audit_events` family: partitioning vs uniqueness and hash-chain write concurrency (one ADR) | Data model, performance/scalability (per-tenant `seq` chain serialises every audited write in every module), hard to reverse | Partition key in unique key or dedupe/registry table; chain-append concurrency chosen with the table | CONF-R0-13; Phase 0 §F.2 |
| Control-schema allowlist outside the Gate 1 RLS scan | Tenant isolation | Narrow allowlist, `platform_ro` / control-plane role, no `app_rw` grants, no `BYPASSRLS` | CONF-R0-04 |
| Verified-credential tenant-context sources (SCIM, deep links, API keys, devices) | Tenant isolation, external contract | Credential → `tenant_id` via control-plane mapping, fail closed | CONF-R0-07 |
| S3 ap-south-1 WORM adapter in R0, single-provider storage config | Storage, DR, R2b compatibility | Adapter + Object Lock in R0; routing/migration stay R2b | CONF-R0-08 |
| Managed IdP behind `IdentityProviderPort` | External contract, hard to reverse | Managed IdP; vendor addendum after OPEN-R0-02 | OPEN-R0-02 |
| Identity anchor user ↔ person ↔ employee | Data model, multi-release (R0 identity → R1 HR-01 → R5 channel identities), hard to reverse | Not decided at Phase 0 → decided in LLD-R0-ADR-006 (APPROVED 2026-12-01) | Phase 0 §F.2 |

## R1 ADR candidates (2026-12-02, CKPT-R1-KO-02) — historical; allocated at CKPT-R1-P1 (see register above)

Working IDs only. Allocated as LLD-R1-ADR-001 (AD-03), -002 (AD-05), -003 (AD-06), -004 (AD-01), -005 (AD-02); AD-04 is an LLD-decision. Approval only by the Architecture Owner. Detail: `../master/EMS_R1_Design_Kickoff_Turn2.md` §5.

| Working ID | Topic | Threshold met | Candidate direction |
|---|---|---|---|
| AD-01 | PostGIS for `attendance_punches.geo_point` [BP] §6.2 | data model, deployment, touches frozen DB-000, hard to reverse | extension in dedicated `ext` schema; schema-qualified use; no role `search_path` change |
| AD-02 | Partitioning vs uniqueness: leave ledger, attendance punches (the R1 row below) | data model, scalability | monthly partitions [BP §11.6] + non-partitioned key registry in the same tx |
| AD-03 | Billing architecture, IBillingGateway, cross-plane billable snapshot | cross-plane, external contract, money | control plane Class C; signed-envelope per-tenant snapshot job |
| AD-04 | Action inbox read model and deep-link tokens — **reclassified to a normal `[LLD-DECISION]` (pre-generation gate, 2026-12-02); not an ADR**: deep links are already covered by LLD-R0-ADR-005 | — | inbox-owned projection; actions via owner facades; ADR-005 credential |
| AD-05 | Universal ticket engine and confidential-case visibility | data model reused by R4 ITSM, security | resource-level case membership; no new scope value |
| AD-06 | Outbound webhooks (egress, signing, delivery); API-key tenant context reuses LLD-R0-ADR-005 unchanged (scope narrowed 2026-12-02) | security, external contract | host-controlled egress, allowlist, HMAC signing |

## ADRs deferred to their release

| Topic | Release | Source |
|---|---|---|
| Partitioning vs uniqueness — leave/attendance ledgers, punches | R1 | CONF-R0-13 |
| Partitioning vs uniqueness — `tenant_usage_ledger` | R2b | CONF-R0-13 |
| Any exception to tenant-leading composite indexes (one ADR per material exception) | When the exception arises | CONF-R0-03 |

## Explicitly not requiring an ADR

| Topic | Reason |
|---|---|
| Monorepo tool (Turborepo vs Nx) | [BP] §5.1 p29 already sanctions "Monorepo and Turborepo or Nx"; build tooling only, with no runtime, data, security or external-contract effect, and mechanically reversible. Decision register / R0 implementation note |
| Configuration hierarchy L0–L5 (**APPROVED as written 2026-12-02**) | Defined by master prompt §6.6 (Blueprint silent → [LLD-DECISION]); applied as written, so it is a cross-release *contract*, not an ADR. An ADR is needed only if the LLD deviates from §6.6. Current status: `[LLD-DECISION — PROVISIONAL]` (R0 LLD §6.6), **not frozen** in FC-R0-v1.0 and not included in the 2026-12-01 approval; Architecture Owner decision needed before slice S06 |
| Audit chain write concurrency (as a separate ADR) | Merged into the `audit_events` family ADR above to avoid a duplicate |
| Per-tenant AWS KMS CMK for Class A/B (OPEN-R0-04 CLOSED) | Per-tenant keys retained; the hierarchy wording and DR-region availability became material at CKPT-R0-REM-02 and are now LLD-R0-ADR-010 |
| Class C platform-owned KMS key (CONF-R0-09) | Fills Blueprint silence without deviating; recorded in the R0 security section |
| `app.current_tenant`, NUMERIC money, audit hashes (CONF-R0-01/02/12) | Blueprint text applied as written |
| CONF-R0-10, -11, -15, -16, -17, -18, CONF-R1-01, CONF-R1-02, CONF-R5-01 | Scope, naming or operational rules recorded in the LLD; not architectural deviations |

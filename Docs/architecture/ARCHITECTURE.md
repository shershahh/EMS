# EMS — Architecture (derived engineering summary)

Derived from `EMS_Master_Blueprint_v5.1.pdf`. This file never overrides the Blueprint; on any disagreement the Blueprint wins. Full analysis with page references: [Phase 0 audit §A and §E](../quality/EMS_Phase0_Readiness_Audit.md).

Status: **R0 baseline APPROVED and FROZEN (FC-R0-v1.0, 2026-12-01). R1 design APPROVED and FROZEN (FC-R1-v1.0, 2026-12-02); no implementation exists yet.** Authoritative R0 design: `../master/EMS_LLD_R0_v1.0.md`; R1: `../master/EMS_LLD_R1_v1.0.md`. This file stays a Blueprint-level summary.

## 1. Shape

```mermaid
flowchart TD
  U["People: Employee, Manager, HR, Finance, IT, Tenant Admin, Super-Admin"] --> WAF["WAF + API gateway"]
  B["Bots: WhatsApp, Slack (R5)"] --> WAF
  WAF --> API["api deployable (stateless)"]
  API --> PG["PostgreSQL 16 Mumbai Multi-AZ, forced RLS"]
  PG --> REP["Read replica (reports)"]
  PG --> RELAY["Outbox relay"]
  RELAY --> RQ["redis-queue: BullMQ"]
  RQ --> WK["worker (payroll, documents, notifications, exports, imports, billing, ai)"]
  RQ --> DW["doc-worker pool (PDF, export, ClamAV)"]
  API --> RC["redis-control: status, entitlements, pub/sub"]
  API --> RCA["redis-cache: cache, rate limits"]
  WK --> OBJ["Object storage: CF-R2 default, S3 ap-south-1, MinIO"]
  API --> KMS["AWS KMS Mumbai"]
  WK --> EXT["IdP, Razorpay, Stripe, GSP, WhatsApp, LLM, OCR"]
```

[BP] A2.1 p9, §5.2 p29, §5.3 p30.

## 2. Planes

| Plane | Contents | Access |
|---|---|---|
| Control | `control` schema: tenants, tenant_routing, capability_matrix, entitlements, webhook/credential mappings, storage configs, billing/usage (Class C) | `platform_ro`, control-plane role; no tenant RLS (see CONF-R0-04) |
| Tenant | Pooled DB with forced RLS on every tenant table; dedicated DB/cell via `tenant_routing` | `app_rw` inside `TenantTx` only |

No FK or join across planes [DERIVED].

## 3. The 10 Laws (one line each — Blueprint §1 pp14-19)

1. Tenant isolation: tenant context only from verified JWT / signed envelope / verified mapping; forced RLS, fail-closed; composite FKs; UUIDv7.
2. Modular monolith: facades (DTOs only) and outbox → BullMQ → inbox; no cross-module SQL.
3. No floating-point money: `decimal.js`, `NUMERIC(15,4)` / `NUMERIC(20,4)`, money as string on the wire, per-component rounding.
4. Append-only ledgers and per-tenant hash-chained audit; sensitive reads audited; ledgers reference `person_id` only.
5. Payroll lock: DB row is truth, fencing `lock_version`, immutable input snapshot, late changes → arrears.
6. Two-phase idempotent disbursement: bank files only, HMAC idempotency keys per attempt.
7. Non-blocking event loop: > 50 ms CPU → worker.
8. Channel-agnostic `/api/v1`; `Idempotency-Key` on every write; bot writes need confirmation tokens.
9. Envelope encryption: Tenant CMK → Class KEK (A, B) → DEK; blind-index HMAC per tenant per class. (Blueprint wording. Approved R0 realization: no root key; KEK-A/KEK-B are independent per-tenant multi-Region KMS keys — CONF-R0-19, LLD-R0-ADR-010, ERRATA-R0-03.)
10. Zero tenant hardcoding (`no-tenant-literal`).

## 4. Release themes

R0 platform foundation · R1 core HR, free tier, billing · R2a attendance depth, payroll core · R2b tax, exit, expenses, privacy · R3 mobile, talent · R4 departmental ops · R5 bots, AI. [BP] §8.2 p38.

## 5. Architecture decisions

Current (2026-12-01): all R0 ADR topics below are written and APPROVED as LLD-R0-ADR-001..010 (`../decisions/ADR-INDEX.md`). Still open at architecture level: CONF-R0-20 SCIM paging exception and the configuration hierarchy (both PROVISIONAL), ADR-003 mode selection (S00 spike), IdP vendor (OPEN-R0-02).

Historical (Phase 0 decision closure, 2026-12-01): see the decision register in `CURRENT_STATE.md` and ERRATA-R0-01/02. ADR topics identified for R0 (materiality-checked list in `../decisions/ADR-INDEX.md`): managed IdP behind `IdentityProviderPort` (vendor OPEN-R0-02); control-plane RLS allowlist (CONF-R0-04); TenantTx ≤ 5 s and payroll transaction boundary (CONF-R0-05); outbox relay claim/publish/ack boundary (CONF-R0-06); credential-mapping tenant sources (CONF-R0-07); S3 WORM adapter in R0 (CONF-R0-08); `audit_events` partitioning/uniqueness and chain write concurrency (CONF-R0-13); PgBouncer/Prisma prepared statements (CONF-R0-14); identity anchor user ↔ person ↔ employee. Not ADRs: monorepo tool (decision register) and configuration hierarchy L0–L5 (R0 contract per master prompt §6.6).

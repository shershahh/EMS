# EMS — Phase 0: Master Blueprint Architecture Readiness Audit

> **Status banner (2026-12-01, decision closure):** this audit is kept as written. Final dispositions of every CONF/OPEN item live in the decision register of `Docs/architecture/CURRENT_STATE.md`; the §F.1 temporary decisions for CONF-R0-05 and CONF-R0-06 are corrected by ERRATA-R0-01 and ERRATA-R0-02 in `Docs/quality/ERRATA.md`. OPEN-R0-04 and OPEN-R0-05 are CLOSED. Moved from `Docs/master/` to `Docs/quality/`. "Blueprint errata" in §F.1 means an EMS internal clarification / ERRATA item; no Blueprint v5.2 exists in the workspace (verified 2026-12-01).

| Field | Value |
|---|---|
| Document | EMS_Phase0_Readiness_Audit.md |
| Phase | Phase 0 (precedes R0 LLD) |
| Blueprint | `Docs/EMS_Master_Blueprint_v5.1.pdf` — v5.1, Canonical Edition, dated 1 Dec 2026, 59 pages (read-only; not modified) |
| Executed under | `Docs/prompts/LLD_MASTER_PROMPT.md` `<phase_0_instructions>` |
| Audit date | 2026-12-01 |
| Status | COMPLETE — awaiting `Proceed with R0` |
| Method | Full text extraction of all 59 pages; Section 14 matrix parsed row-by-row from the PDF content stream (221/221 rows parsed) and machine-cross-checked against Section 8.3 release scope, Section 12.2 dependency and release rules, and dependency cycles |

**Reference convention.** `§x.y pN` = Blueprint section x.y on PDF page N. Tags follow the master prompt: `[BP]`, `[BP-CONSTRAINT]`, `[DERIVED]`, `[LLD-DECISION]`, `[LLD-DECISION — TEMPORARY]`, `[ASSUMPTION]`, `[OPEN-DECISION]`, `[CONFLICT]`.

**Machine-verified facts (Phase 0 checks):**

| Check | Result |
|---|---|
| §14 row count vs stated 221 (and per-domain counts §14 p52) | 221 rows; all 19 domain counts match |
| §8.3 scope lists vs §14 `Rel` column | 0 mismatches, 0 duplicates, 0 unknown IDs, 0 matrix rows missing from §8.3 |
| Dangling dependencies | 0 |
| Dependency cycles | 0 |
| §12.2 rule 1 (priority) on every edge | 0 violations |
| §12.2 rule 2 (release) on every edge | 0 violations |
| §12.1 priority-to-release band | 0 violations |
| §12.2 rule 8 (AI after data source in production) | 1 ambiguity: AI-05 (R5) depends on AI-01 (R5) — see CONF-R5-01 |
| Release sizes | R0 14 · R1 51 · R2a 38 · R2b 30 · R3 33 · R4 41 · R5 14 = 221 |

---

## A. Blueprint Understanding

### A.1 Architecture planes

| Plane | What it contains | Source |
|---|---|---|
| Control plane | `control` schema: `control.tenants` (status = source of truth for kill-switch), `control.tenant_routing(tenant_id, db_cluster, schema, cell, storage_config_id)`, `capability_matrix(state, capability, mode)`, entitlements and quotas, webhook→tenant mappings, billing and usage (Class C). Read by `platform_ro` (control schema only, no tenant-schema grants). Super-Admin console. | [BP] §1.1 p14-15, §2 p20-22, §11.3 p46 ("Multi-AZ, separate schema") |
| Tenant plane | Pooled PostgreSQL 16+ with `FORCE ROW LEVEL SECURITY` on every tenant table; a tenant can be moved to a dedicated database or cell through `control.tenant_routing` without code changes. | [BP] §1.1 p15, §5.4 p30, §11.7 p47 |
| Cross-plane rule | No FK between planes; references are logical IDs reconciled by events. | [DERIVED] from `tenant_routing` (tenant DB can be a different cluster) + master-prompt invariant 3 |

The Blueprint says "dedicated database or cell", not "silo"; this audit uses the Blueprint's term.

### A.2 Deployables [BP] §5.2 p29, A2.2 p9

| Deployable | Role | Notes |
|---|---|---|
| `api` | Stateless HTTP (web, PWA, mobile, bot adapters, webhooks) | No work > 50 ms CPU (Law 7 §1.7 p18) |
| `worker` | Queue consumers, one process group per queue class: `payroll`, `documents`, `notifications`, `exports`, `imports`, `billing`, `ai` | Per-tenant rate limit + concurrency cap §5.4 p30 |
| `doc-worker` pool | PDF, exports, malware scanning (ClamAV) | Isolated CPU-heavy/risky work §3.4.5 p26 |
| Outbox relay | Polls `outbox_events` `FOR UPDATE SKIP LOCKED`, publishes to BullMQ | §1.2 p15; hosting deployable not named → [LLD-DECISION] in R0 |
| Platform scheduler | Iterates tenants, mints one signed envelope per tenant | §1.1 p14; hosting deployable not named → [LLD-DECISION] in R0 |

Compute: managed containers (ECS Fargate "or equivalent"), Terraform, autoscaling on CPU and queue depth [BP] §5.2 p29.

### A.3 Module map [DERIVED] from §14 domains and §2.4 p21 module codes

| Module (LLD name) | Feature domain §14 | Entitlement code(s) §2.4 | First release |
|---|---|---|---|
| platform-identity / authz | PA-01, PA-02 | — (platform) | R0 |
| platform-org | PA-03 | — | R0 |
| platform-tenancy (TenantTx, routing) | PA-04 | — | R0 |
| platform-audit | PA-05 | — | R0 |
| platform-workflow | PA-06 | `NOCODE_WORKFLOWS` (for tenant-authored graphs) | R0 |
| platform-notification | PA-07, PA-08 | — | R0 |
| platform-config (flags, entitlements) | PA-09 | — | R0 |
| control-plane | PA-13..PA-17 | — | R0 |
| platform-storage | PA-21, PA-22 | — | R0 |
| platform-crypto (classes, keys) | PA-23, PA-24 | — | R0 |
| platform-observability | PA-26, PA-11, PA-12 | — | R0 |
| platform-secops | PA-28 | — | R0 |
| platform-eventing | PA-29, PA-30 | — | R0 |
| billing | BL-* | — | R1 |
| core-hr | HR-*, ES-*, MG-* (subset) | `CORE_HR` | R1 |
| leave | LV-*, HR-04..07, HR-25 | `LEAVE` | R1 |
| attendance | AT-* | `ATTENDANCE`, `MOBILE_BIOMETRIC`, `TIMESHEETS` | R1 |
| ticketing | TK-*, HR-24 | none listed (see OPEN-R1-02) | R1 |
| compliance | CL-* | none listed | R1 |
| assets | AM-* | `ITSM_ASSETS` | R2a |
| payroll | PY-* | `PAYROLL_INDIA` | R2a |
| expenses / finance | FA-* | `EXPENSES` | R2a |
| itsm | IT-* | `ITSM_ASSETS` | R4 |
| facilities / procurement | FC-*, PR-* | `PROCUREMENT_FACILITIES` | R4 |
| talent | PF-*, HR-14/15/19 | `PERFORMANCE`, `LEARNING`, `RECRUITMENT` | R3 |
| engagement | EB-* | none listed | R3 |
| analytics | AN-* | none listed | R2b |
| ai / bots | AI-* | `AI_ASSISTANT`, `WHATSAPP_BOT` | R3 (AI-04), R5 |
| esign | HR-20 | `ESIGN` | R2b |

### A.4 Technology stack [BP] §5.1 p29

Monorepo **Turborepo or Nx** (undecided) · TypeScript 5+ · Zod · OpenAPI (source of truth, generated clients) · React 19+ (Vite), Tailwind, shadcn/ui, TanStack Query, Zustand · PWA from same codebase (R1–R2) · React Native (Expo) + encrypted SQLite (R3) · Node.js 22 LTS + NestJS (Fastify adapter) · PostgreSQL 16+ managed Multi-AZ, Prisma ORM, PgBouncer (transaction mode) · Redis 7+ ×3 logical instances · BullMQ (no other broker) · durable timers = `due_at` sweeper + BullMQ delayed jobs · `IStorageProvider` (Cloudflare R2 default, AWS S3 ap-south-1, MinIO) · OIDC IdP (managed IdP **or** managed Keycloak), MFA, SAML + SCIM (Enterprise) · PostgreSQL FTS + ABAC filters · AWS KMS (Mumbai), WAF, malware scanning · pgvector, managed LLM(s), materialized views, read replica (R5) · `decimal.js` for money (§1.3 p16).

### A.5 Security model

| Control | Rule | Source |
|---|---|---|
| Three isolation layers | Verified token / signed envelope / verified webhook mapping → forced RLS fail-closed → per-tenant encryption | [BP] A2.4 p10 |
| Tenant-context sources (exhaustive) | JWT `tid` claim; signed job envelope `{tenantId, actorId, iat, nonce, hmac}` (≤24 h); verified webhook mapping on control-plane role; platform scheduler envelopes; console has no tenant context (break-glass only) | [BP-CONSTRAINT] §1.1 p14 |
| DB roles | `migrator` (owner, CI/CD only), `app_rw` (NOBYPASSRLS, NOSUPERUSER, no CREATE), `platform_ro` (control schema only), `analytics_ro` (replica, RLS-enforced) | [BP-CONSTRAINT] §1.1 p14 |
| Tokens | Access tokens ≤ 5 min; refresh-token revocation on SECURITY_LOCK | [BP] §2.3 p21, §5.1 p29 |
| AuthZ | RBAC + contextual/ABAC (PA-02); `@RequireFeature` entitlement guard; field-level masking implied by sensitive-read audit | [BP] §14.1, §2.4 p21, §1.4 p16 |
| Encryption | Tenant Root CMK (AWS KMS, one per company) → Class KEK (A, B) → per-record DEK; per-tenant per-class HMAC blind indexes; DEK cache ≤5 min | [BP-CONSTRAINT] §1.9 p18-19 |
| Zero-trust support | No standing access; tenant-admin approval + time-boxed KMS grant (default ≤4 h) + break-glass DB role + immutable audit | [BP] §2.7 p22 (feature PA-16, R2b) |
| Audit | Per-tenant SHA-256 hash chain; daily WORM export; sensitive reads audited | [BP-CONSTRAINT] §1.4 p16 |
| SDLC | SAST, dependency, container, secret scans per PR; DAST on staging; annual pentest; secrets rotate ≤ 90 days; quarterly IAM review | [BP] §5.5 p30, §11.8 p47 |
| Zero tenant hardcoding | `no-tenant-literal` CI rule | [BP-CONSTRAINT] §1.10 p19 |

### A.6 Tenancy mechanics [BP-CONSTRAINT] §1.1 p14-15

- `TenantTx` (Prisma client extension, interactive transaction) runs first: `SELECT set_config('app.current_tenant', $1, true)`; `SET LOCAL` with literal prohibited; `PrismaClient` import outside `TenantTx` blocked by ESLint.
- RLS template: `USING/WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid)`; unset ⇒ zero rows (fail-closed).
- Every tenant table: `tenant_id uuid NOT NULL` in the PK and leading column of every composite index; composite FKs `(tenant_id, parent_id)`; UUIDv7 PKs.
- PgBouncer transaction mode, `max_prepared_statements` enabled, Prisma `pgbouncer=true`; `statement_timeout` 15 s, `lock_timeout` 3 s per role; TenantTx ≤ 5 s; payroll chunk ≤ 60 s `statement_timeout`.
- Redis key prefix `t:{tenantId}:...` on all instances (§5.3 p30).

### A.7 Payroll architecture (summary only — R2a/R2b scope)

Law 5 state machine `OPEN→INPUT_FROZEN→CALCULATING→CALCULATED→VALIDATED→APPROVED→QUEUED→SETTLED`, `REVERSAL_RUN`, no reopen, `lock_version` fencing token, unique partial index per (tenant, entity, period, run_type) (§1.5 p17); immutable input snapshot; mutation routing to `arrears_item` under `SELECT … FOR SHARE` on `payroll_periods` (§1.5 p17); two-phase disbursement, bank-advice files only, `payout_attempts` with HMAC idempotency key (§1.6 p17-18); versioned `statutory_rule_set` with DRAFT/REVIEWED/ACTIVE/RETIRED and two-person governance (§7.2 p34, §10 p43); rounding per component (§7.3 p34); seed values are data, never code (§7.4 p35); parallel-run certification ≥ 2 cycles (§7.10 p36, §10.4 p44); 10,000 employees ≤ 15 min p95 (§7.9 p36). **No payroll design is in R0 scope**; R0 only freezes the primitives payroll consumes (TenantTx timeout profiles, outbox/inbox, audit, Class B keys, storage Class B, worker queue `payroll`).

### A.8 AI principles [BP]

Mandatory `tenant_id` and `acl_roles` pre-filter on every vector query before similarity ranking; PII redaction before external calls (§5.1 p29, Gate 11 p50); provider allowlist, no-training terms, region and purpose recorded (§11.4 p46); embedding rows carry `embedding_model_version`, `chunk_version`, `acl_roles` (§6.4 p32); bot writes need confirmation tokens (§6.5 p32-33); AI features require data sources in production ≥ 1 release (§12.2 rule 8 p48). The "AI never authoritative for payroll, money, authorization" boundary is a master-prompt invariant, not a Blueprint sentence → applied as [LLD-DECISION] baseline.

### A.9 Integrations [BP]

IdP (OIDC/SAML/SCIM), AWS KMS, Cloudflare R2 / S3 / MinIO, ClamAV, Razorpay (Subscriptions, Virtual Accounts), Stripe, GSP (e-invoice IRN/QR), banks (bank-advice files out; CAMT.053/MT940/CSV in), WhatsApp Business, Slack, LLM and OCR providers, e-sign, Play Integrity / App Attest, biometric push terminals, finance exports (Tally, SAP, Zoho Books via `IIntegrationExporter`). Sources: A2.1 p9, §3.2 p23, §4.5 p28, §4.7 p28, §6.2 p31-32, PY-26 p57.

### A.10 Observability [BP] §11.5 p46, §5.5 p30

OpenTelemetry traces, metrics, structured JSON logs tagged `tenant_id`, `request_id`, `actor_id`; PII-masking logger wrapper with a build-failing leak test (§1.9 p19); audit stream separate from app logs; telemetry containing tenant identifiers stays in India (§11.4 p46). SLOs: availability ≥ 99.9 %/month; read p95 ≤ 300 ms; write p95 ≤ 500 ms; inbox (40 items) p95 ≤ 300 ms; payroll 10k ≤ 15 min p95; payslips on time ≥ 99.9 %; notification lag p95 ≤ 60 s; kill-switch p99 ≤ 5 s; offline sync ack p95 ≤ 5 s; billing webhook p95 ≤ 30 s; DLQ items older than 1 h = 0. Error budgets gate release pace.

### A.11 Disaster recovery [BP] §11.3 p45-46, §5.2 p29

| Tier | RPO | RTO |
|---|---|---|
| Payroll and ledger data | 5 min | 1 h |
| General transactional data | 15 min | 4 h |
| Control plane | 5 min | 1 h |
| Class B objects | near zero | 4 h |
| Class A and public objects | 24 h | 8 h |
| Reporting replica | 1 h | 24 h |

Primary ap-south-1 Multi-AZ, PITR, cross-region snapshot copy to ap-south-2; restore drill quarterly, regional failover twice a year. **The Blueprint marks these targets as proposals to be confirmed by the business owner before R0 exit** → OPEN-R0-01.

---

## B. Release Inventory

Exact extraction from §14 (pp52-59) and §8.3 (pp38-39). `Req ID` is the Phase 0 baseline requirement allocated one-per-feature in matrix order (see C). Exit criteria are quoted from §8.3.

### B.1 R0 — weeks 1-6 — Platform foundation, security and control plane (14 features)

**Exit criteria [BP] §8.3 p38:** Tenant-context test suite passes on HTTP, worker and webhook paths. RLS CI gate green. Kill-switch SLO p99 at or under 5 seconds on synthetic probe. Class A, B and C key hierarchy operating. R2 upload with malware scan works end to end. Outbox and inbox backbone processing with DLQ alerting.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R0-001 | PA-01 | Identity: OIDC SSO, MFA, SAML and SCIM (Enterprise) | P0 | none | B | §14.1 p52; §8.3 p38 |
| REQ-R0-002 | PA-02 | RBAC and contextual or ABAC resource access | P0 | PA-01 | B | §14.1 p52; §8.3 p38 |
| REQ-R0-003 | PA-03 | Organization configuration: entities, departments, teams, locations, cost centres | P0 | none | B | §14.1 p52; §8.3 p38 |
| REQ-R0-004 | PA-04 | Tenant settings, isolation controls, RLS and TenantTx, tenant routing | P0 | PA-01 | B | §14.1 p52; §8.3 p38 |
| REQ-R0-005 | PA-05 | Audit and security events (hash-chained, sensitive-read audit) | P0 | PA-04 | B | §14.1 p52; §8.3 p38 |
| REQ-R0-006 | PA-06 | Workflow runtime: JSON graphs, timers, approver resolution, versioning | P0 | PA-02, PA-03, PA-07 | B | §14.1 p52; §8.3 p38 |
| REQ-R0-007 | PA-07 | Notification engine and channel and template configuration | P0 | PA-04 | B | §14.1 p52; §8.3 p38 |
| REQ-R0-008 | PA-09 | Feature flags, entitlement checks, system configuration | P0 | PA-04 | B | §14.1 p52; §8.3 p38 |
| REQ-R0-009 | PA-13 | Control plane: tenant lifecycle and capability-matrix kill-switch | P0 | PA-04 | N | §14.1 p52; §8.3 p38 |
| REQ-R0-010 | PA-21 | IStorageProvider, R2 adapter, upload and malware pipeline | P0 | PA-04 | N | §14.1 p52; §8.3 p38 |
| REQ-R0-011 | PA-23 | Data classification and key hierarchy: Class A, B, C, per-class HMAC | P0 | PA-04 | N | §14.1 p52; §8.3 p38 |
| REQ-R0-012 | PA-26 | Observability platform: OpenTelemetry, SLO dashboards, alerting | P0 | none | N | §14.1 p53; §8.3 p38 |
| REQ-R0-013 | PA-28 | Security operations baseline: secrets, scanning gates, penetration testing | P0 | none | N | §14.1 p53; §8.3 p38 |
| REQ-R0-014 | PA-29 | Outbox and inbox event backbone and BullMQ queue classes | P0 | PA-04 | N | §14.1 p53; §8.3 p38 |

### B.2 R1 — weeks 7-16 — Core HR, leave, basic attendance, tickets, billing and free tier (51 features)

**Exit criteria [BP] §8.3 p38:** Free tier launches. First paid subscription collected through Rail 1 or Rail 3. Import toolkit migrates employees and balances from a competitor export. Action inbox answers in 300 ms p95 for 40 pending items.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R1-001 | PA-08 | Notification preferences | P1 | PA-07 | B | §14.1 p52; §8.3 p38 |
| REQ-R1-002 | PA-10 | Integrations configuration: outbound webhooks, API keys | P1 | PA-09 | B | §14.1 p52; §8.3 p38 |
| REQ-R1-003 | PA-11 | Admin monitoring (minimal): DLQ, job failures, tenant health | P1 | PA-05, PA-26 | B | §14.1 p52; §8.3 p38 |
| REQ-R1-004 | PA-14 | Control plane: entitlement and quota console | P1 | PA-13, PA-09 | N | §14.1 p52; §8.3 p38 |
| REQ-R1-005 | PA-15 | Control plane: billing and usage console | P1 | PA-14, BL-01 | N | §14.1 p52; §8.3 p38 |
| REQ-R1-006 | PA-17 | Tenant onboarding anti-abuse: verified entity, trial limits | P1 | PA-13 | N | §14.1 p52; §8.3 p38 |
| REQ-R1-007 | PA-19 | Import, export and migration toolkit with dry-run and rollback | P1 | PA-03, PA-21 | N | §14.1 p52; §8.3 p38 |
| REQ-R1-008 | PA-25 | Internationalization, fiscal-year and time-zone settings | P1 | PA-03 | N | §14.1 p52; §8.3 p38 |
| REQ-R1-009 | PA-30 | Noisy-neighbour controls: per-tenant quotas, fair-share scheduling | P1 | PA-29 | N | §14.1 p53; §8.3 p38 |
| REQ-R1-010 | BL-01 | Subscription checkout (Rail 1: UPI AutoPay or e-Mandate) and plan management | P1 | PA-13, PA-09 | N | §14.2 p53; §8.3 p38 |
| REQ-R1-011 | BL-02 | Invoicing with GST: GSTIN capture, SAC, place of supply | P1 | BL-01 | N | §14.2 p53; §8.3 p38 |
| REQ-R1-012 | BL-04 | Invoice and annual-prepay rail (Rail 3) with receivables ledger | P1 | BL-02 | N | §14.2 p53; §8.3 p38 |
| REQ-R1-013 | BL-09 | Dunning and grace engine (rail-aware) | P1 | BL-01, BL-04 | N | §14.2 p53; §8.3 p38 |
| REQ-R1-014 | BL-11 | Free-tier enforcement, billable-employee snapshots, anti-abuse | P1 | PA-17, HR-01 | N | §14.2 p53; §8.3 p38 |
| REQ-R1-015 | BL-12 | Billing webhook integrity and daily gateway reconciliation | P1 | BL-01 | N | §14.2 p53; §8.3 p38 |
| REQ-R1-016 | ES-01 | Employee self-service dashboard | P1 | HR-01, ES-11 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-017 | ES-02 | Employee profile: view and update permitted data | P1 | HR-01 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-018 | ES-03 | My documents: secure upload and download | P1 | PA-21, HR-01 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-019 | ES-04 | My requests: timeline, status, comments | P1 | TK-01 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-020 | ES-05 | Request catalog: unified request creation | P1 | TK-02 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-021 | ES-06 | My tasks and acknowledgments | P1 | ES-11 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-022 | ES-08 | Announcements: targeted company communications | P1 | PA-07 | B | §14.3 p53; §8.3 p38 |
| REQ-R1-023 | ES-11 | Unified action inbox: bulk approve, delegation, out-of-office, deep-link approvals | P1 | PA-06, PA-29 | N | §14.3 p53; §8.3 p38 |
| REQ-R1-024 | ES-12 | Installable PWA: ESS shell and push notifications | P1 | ES-01 | N | §14.3 p53; §8.3 p38 |
| REQ-R1-025 | MG-01 | Team dashboard: headcount, availability, status | P1 | HR-01, LV-02 | B | §14.4 p54; §8.3 p38 |
| REQ-R1-026 | MG-02 | Leave approvals: approve, reject, return, delegate | P1 | LV-02, ES-11 | B | §14.4 p54; §8.3 p38 |
| REQ-R1-027 | MG-03 | Request approvals: assets, software, reimbursement, other | P1 | PA-06, ES-11 | B | §14.4 p54; §8.3 p38 |
| REQ-R1-028 | MG-05 | Team leave calendar | P1 | LV-02 | B | §14.4 p54; §8.3 p38 |
| REQ-R1-029 | MG-07 | Onboarding tasks: manager checklist and progress | P1 | HR-02 | B | §14.4 p54; §8.3 p38 |
| REQ-R1-030 | HR-01 | Employee master: effective-dated employment information and history | P1 | PA-03 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-031 | HR-02 | Onboarding: checklist, tasks, documents, progress | P1 | HR-01, PA-06, HR-11, CL-02 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-032 | HR-04 | Leave policy setup: types, eligibility, accrual, carry-forward, caps | P1 | HR-01 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-033 | HR-05 | Leave administration: balances, ledger, corrections | P1 | LV-01 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-034 | HR-06 | Leave rollback and cancellation with balance refund | P1 | LV-02 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-035 | HR-07 | Leave timeout rules: escalation | P1 | LV-02, PA-06 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-036 | HR-08 | Employee changes: transfer, manager, location, title (effective-dated) | P1 | HR-01 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-037 | HR-11 | HR documents and letters: templates and merge (offer, appointment, confirmation) | P1 | HR-01, PA-21 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-038 | HR-12 | Policy acknowledgments: publication and tracking (HR view) | P1 | CL-02 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-039 | HR-13 | HR reports: headcount, joiners and leavers, leave balances, CSV export | P1 | HR-01, LV-01 | B | §14.5 p54; §8.3 p38 |
| REQ-R1-040 | HR-17 | Probation confirmation and extension workflow | P1 | HR-01, HR-11, PA-06 | N | §14.5 p54; §8.3 p38 |
| REQ-R1-041 | HR-18 | Org chart and reporting lines (read-only, permission-aware) | P1 | HR-01, PA-03 | N | §14.5 p54; §8.3 p38 |
| REQ-R1-042 | HR-22 | Data change requests (bank, address, PAN) with proof and approval | P1 | HR-01, PA-06 | N | §14.5 p54; §8.3 p38 |
| REQ-R1-043 | HR-24 | HR helpdesk and confidential cases (restricted visibility) | P1 | TK-01 | N | §14.5 p55; §8.3 p38 |
| REQ-R1-044 | LV-01 | Leave ledger and accrual engine (append-only) | P1 | HR-04, PA-29 | N | §14.6 p55; §8.3 p38 |
| REQ-R1-045 | LV-02 | Leave requests, approvals and balance views | P1 | LV-01, PA-06, ES-11 | N | §14.6 p55; §8.3 p38 |
| REQ-R1-046 | AT-01 | Basic web attendance: punch and monthly view | P1 | HR-01 | N | §14.7 p55; §8.3 p38 |
| REQ-R1-047 | AT-02 | Holiday calendars per location with optional and restricted holidays | P1 | PA-03 | N | §14.7 p55; §8.3 p38 |
| REQ-R1-048 | TK-01 | Universal ticket engine | P1 | PA-06, PA-07, PA-21 | N | §14.9 p56; §8.3 p38 |
| REQ-R1-049 | TK-02 | Generic request categories and forms (catalog backend) | P1 | TK-01 | N | §14.9 p56; §8.3 p38 |
| REQ-R1-050 | CL-01 | Policy management: versioning and approval | P1 | PA-21 | B | §14.15 p58; §8.3 p38 |
| REQ-R1-051 | CL-02 | Policy acknowledgment tracking and reporting | P1 | CL-01 | B | §14.15 p58; §8.3 p38 |

### B.3 R2a — weeks 17-28 — Attendance depth and payroll core (38 features)

**Exit criteria [BP] §8.3 p39:** Three pilot tenants complete two shadow payroll cycles with variance accepted (Section 10.4). Payroll of 10,000 employees completes within 15 minutes p95 in the load test. Bank-advice files accepted by the pilot tenants' banks.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R2a-001 | PA-27 | Global command palette and permission-aware search | P2 | PA-02 | N | §14.1 p53; §8.3 p39 |
| REQ-R2a-002 | BL-03 | Razorpay Virtual Accounts (Rail 2) with auto-reconciliation | P2 | BL-02 | N | §14.2 p53; §8.3 p39 |
| REQ-R2a-003 | BL-05 | GST e-invoice (IRN and QR via GSP) and credit notes | P2 | BL-02 | N | §14.2 p53; §8.3 p39 |
| REQ-R2a-004 | BL-06 | B2B TDS reconciliation and TDS-receivable ledger | P2 | BL-04 | N | §14.2 p53; §8.3 p39 |
| REQ-R2a-005 | ES-07 | Knowledge base: policy and FAQ search | P2 | PA-21 | B | §14.3 p53; §8.3 p39 |
| REQ-R2a-006 | MG-04 | Attendance review: team attendance and corrections | P2 | AT-05 | B | §14.4 p54; §8.3 p39 |
| REQ-R2a-007 | MG-06 | Team assets: view assigned assets | P2 | AM-02 | B | §14.4 p54; §8.3 p39 |
| REQ-R2a-008 | HR-21 | Employee directory, birthdays and anniversaries with visibility controls | P2 | HR-01, ES-08 | N | §14.5 p54; §8.3 p39 |
| REQ-R2a-009 | HR-25 | Leave auto-approval on timeout (policy-configured) | P2 | HR-07 | N | §14.5 p55; §8.3 p39 |
| REQ-R2a-010 | AT-03 | Shifts and rosters (fixed, rotational, flexible) | P2 | AT-01 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-011 | AT-04 | Regularization, missed punch, on-duty, WFH and outstation requests | P2 | AT-01, PA-06 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-012 | AT-05 | Attendance derivation engine: recomputable attendance days | P2 | AT-01 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-013 | AT-06 | Overtime and night-shift allowance rules | P2 | AT-03 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-014 | AT-07 | Comp-off accrual, expiry and overtime-to-comp-off conversion | P2 | AT-05, LV-01 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-015 | AT-09 | Leave encashment, carry-forward lapse run, LOP preview | P2 | LV-01 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-016 | AT-12 | PWA attendance: web geolocation punch | P2 | AT-01, ES-12 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-017 | AT-14 | Server-side attendance integrity: geofence, velocity, clock-skew checks | P2 | AT-01 | N | §14.7 p55; §8.3 p39 |
| REQ-R2a-018 | AM-01 | Asset register (lite): ID, serial, category, assignee | P2 | HR-01 | B | §14.10 p56; §8.3 p39 |
| REQ-R2a-019 | AM-02 | Asset allocation and acknowledgment (lite) | P2 | AM-01 | B | §14.10 p56; §8.3 p39 |
| REQ-R2a-020 | AM-03 | Asset return and inspection (lite) | P2 | AM-02 | B | §14.10 p56; §8.3 p39 |
| REQ-R2a-021 | FA-06 | Payroll finance review: summary and validation | P2 | PY-05 | B | §14.11 p56; §8.3 p39 |
| REQ-R2a-022 | PY-01 | Salary structure: components, templates, assignments | P2 | HR-01, PA-03 | B | §14.12 p56; §8.3 p39 |
| REQ-R2a-023 | PY-02 | Salary revision: effective-dated with approvals and history | P2 | PY-01, HR-08 | B | §14.12 p56; §8.3 p39 |
| REQ-R2a-024 | PY-03 | Payroll inputs: attendance, leave, LOP, adjustments, reimbursements | P2 | AT-05, LV-01, PY-01 | B | §14.12 p56; §8.3 p39 |
| REQ-R2a-025 | PY-04 | Payroll calculation: gross-to-net with EPF, ESI, PT, LWF | P2 | PY-03, PY-19 | B | §14.12 p56; §8.3 p39 |
| REQ-R2a-026 | PY-05 | Payroll validation: exceptions, minimum-wage check, variance | P2 | PY-04 | B | §14.12 p56; §8.3 p39 |
| REQ-R2a-027 | PY-06 | Payroll approval and lock: INPUT_FROZEN state machine | P2 | PY-05, PY-11 | B | §14.12 p56; §8.3 p39 |
| REQ-R2a-028 | PY-07 | Payment tracking: bank-advice files, statement import, reconciliation | P2 | PY-06 | B | §14.12 p57; §8.3 p39 |
| REQ-R2a-029 | PY-08 | Payslip generation: PDF and secure portal | P2 | PY-06 | B | §14.12 p57; §8.3 p39 |
| REQ-R2a-030 | PY-09 | Scheduled payslip delivery (configured date, default the 3rd) | P2 | PY-08, PA-07 | B | §14.12 p57; §8.3 p39 |
| REQ-R2a-031 | PY-11 | Arrears and adjustments with reversal runs | P2 | PY-03 | B | §14.12 p57; §8.3 p39 |
| REQ-R2a-032 | PY-15 | Statutory returns: ECR, ESI contribution files, PF forms | P2 | PY-04 | N | §14.12 p57; §8.3 p39 |
| REQ-R2a-033 | PY-18 | PF options (wage-ceiling and higher-wage), UAN and KYC tracker | P2 | HR-01 | N | §14.12 p57; §8.3 p39 |
| REQ-R2a-034 | PY-19 | Versioned statutory rule-set engine and rounding rules | P2 | PA-05 | N | §14.12 p57; §8.3 p39 |
| REQ-R2a-035 | PY-20 | PT and LWF multi-state resolution and transfer simulation | P2 | PY-19, HR-08 | N | §14.12 p57; §8.3 p39 |
| REQ-R2a-036 | PY-21 | Loans and salary advances with EMI auto-deduction | P2 | PY-03 | N | §14.12 p57; §8.3 p39 |
| REQ-R2a-037 | PY-23 | Parallel-run, variance and certification tooling | P2 | PY-04, PA-19 | N | §14.12 p57; §8.3 p39 |
| REQ-R2a-038 | PY-27 | Opening-balance and YTD payroll and tax import | P2 | PA-19, PY-01 | N | §14.12 p57; §8.3 p39 |

### B.4 R2b — weeks 29-36 — Tax, exit, expenses, privacy and extensibility (30 features)

**Exit criteria [BP] §8.3 p39:** First live payroll with disbursement mode enabled for certified tenants. Form 16 and 24Q generated for a pilot tenant's test year. Storage migration R2 to S3 succeeds on a staged tenant with checksum verification. Crypto-shred rehearsal passes on a test tenant.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R2b-001 | PA-16 | JIT support access: KMS grants, break-glass, session audit | P2 | PA-13, PA-05 | N | §14.1 p52; §8.3 p39 |
| REQ-R2b-002 | PA-18 | Plugin registry and strategy-plugin sandbox | P2 | PA-09, PA-05 | N | §14.1 p52; §8.3 p39 |
| REQ-R2b-003 | PA-20 | Public API, API keys and outbound webhook portal | P2 | PA-10 | N | §14.1 p52; §8.3 p39 |
| REQ-R2b-004 | PA-22 | Multi-provider storage routing, tenant_storage_configs, TenantStorageMigrationJob | P2 | PA-21, PA-13 | N | §14.1 p52; §8.3 p39 |
| REQ-R2b-005 | PA-24 | Offboarding, export, statutory archive and crypto-shred workflow | P2 | PA-23, PA-21, PA-13 | N | §14.1 p52; §8.3 p39 |
| REQ-R2b-006 | BL-07 | Usage metering ledger and nightly aggregation | P2 | BL-01 | N | §14.2 p53; §8.3 p39 |
| REQ-R2b-007 | BL-08 | Metered overages with spend caps: OCR, AI, WhatsApp, e-sign | P2 | BL-07 | N | §14.2 p53; §8.3 p39 |
| REQ-R2b-008 | MG-08 | Exit and handover: handover tasks and exit workflow | P2 | HR-09 | B | §14.4 p54; §8.3 p39 |
| REQ-R2b-009 | HR-03 | Background verification: initiation, status, discrepancy, restricted access | P2 | HR-02 | B | §14.5 p54; §8.3 p39 |
| REQ-R2b-010 | HR-09 | Resignation: notice period, approvals, exit tasks | P2 | HR-01, PA-06 | B | §14.5 p54; §8.3 p39 |
| REQ-R2b-011 | HR-10 | Termination: restricted workflow and documentation | P2 | HR-09 | B | §14.5 p54; §8.3 p39 |
| REQ-R2b-012 | HR-20 | E-sign and bulk letter mail-merge (increment, relieving, experience) | P2 | HR-11 | N | §14.5 p54; §8.3 p39 |
| REQ-R2b-013 | FA-01 | Reimbursement intake: expense claims, receipts, categories | P2 | PA-06, PY-03 | B | §14.11 p56; §8.3 p39 |
| REQ-R2b-014 | FA-02 | Expense validation: receipt, duplicate and policy checks | P2 | FA-01 | B | §14.11 p56; §8.3 p39 |
| REQ-R2b-015 | FA-03 | Approval workflow: configurable manager, HR and finance steps | P2 | FA-01, PA-06 | B | §14.11 p56; §8.3 p39 |
| REQ-R2b-016 | FA-04 | Payment processing records: status and reference | P2 | FA-03, PY-07 | B | §14.11 p56; §8.3 p39 |
| REQ-R2b-017 | FA-05 | Reconciliation: match payments and requests, bank statement import | P2 | PY-07 | B | §14.11 p56; §8.3 p39 |
| REQ-R2b-018 | FA-09 | Financial reports: expenses, payment status, cost | P2 | FA-04 | B | §14.11 p56; §8.3 p39 |
| REQ-R2b-019 | PY-10 | Reimbursements and variable pay through payroll | P2 | FA-03 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-020 | PY-12 | Tax declarations: regime choice, Form 12BB, proof submission and review | P2 | PY-04 | B | §14.12 p57; §8.3 p39 |
| REQ-R2b-021 | PY-13 | TDS engine: average-rate recalculation, regimes, previous-employer income | P2 | PY-04, PY-19 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-022 | PY-14 | Year-end documents: Form 16 Part A and B (signed) and Form 24Q (FVU-ready) | P2 | PY-13 | B | §14.12 p57; §8.3 p39 |
| REQ-R2b-023 | PY-16 | Statutory challans: PT, LWF, TDS challan mapping | P2 | PY-13 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-024 | PY-17 | Statutory bonus and minimum-wage compliance with retroactive revisions | P2 | PY-04 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-025 | PY-22 | Full-and-final settlement with gratuity, encashment, recovery and clearance checklist | P2 | HR-09, AM-03, PY-21 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-026 | PY-24 | Flexi-benefits and CTC templates | P2 | PY-01 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-027 | PY-25 | Payroll plugin hook (IPayrollCalculationHook) | P2 | PA-18, PY-04 | N | §14.12 p57; §8.3 p39 |
| REQ-R2b-028 | CL-05 | Privacy requests: access, correction, erasure, grievance, consent log | P2 | PA-23, PA-06 | B | §14.15 p58; §8.3 p39 |
| REQ-R2b-029 | CL-06 | Incident register: compliance incidents, breach readiness and follow-up | P2 | CL-05 | B | §14.15 p58; §8.3 p39 |
| REQ-R2b-030 | AN-01 | Core dashboards: role-specific widgets | P2 | ES-01, MG-01 | B | §14.18 p59; §8.3 p39 |

### B.5 R3 — weeks 37-46 — Mobile and talent (33 features)

**Exit criteria [BP] §8.3 p39:** Offline punch sync passes clock-skew, duplicate and attestation scenarios. Mobile app published to both stores. Performance cycle runs end to end for a pilot tenant. OCR meters correctly into the usage ledger.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R3-001 | BL-10 | Stripe global billing adapter | P3 | BL-01 | N | §14.2 p53; §8.3 p39 |
| REQ-R3-002 | ES-09 | Benefits portal | P3 | EB-06 | B | §14.3 p53; §8.3 p39 |
| REQ-R3-003 | ES-10 | Learning portal | P3 | PF-05 | B | §14.3 p53; §8.3 p39 |
| REQ-R3-004 | ES-13 | Mobile app (React Native): approvals and payslips | P2 | ES-11, PY-08 | N | §14.3 p53; §8.3 p39 |
| REQ-R3-005 | MG-09 | Performance reviews: goals, reviews, feedback | P3 | PF-03 | B | §14.4 p54; §8.3 p39 |
| REQ-R3-006 | MG-10 | Team analytics: configurable insights | P3 | AN-02 | B | §14.4 p54; §8.3 p39 |
| REQ-R3-007 | HR-14 | Performance management: cycles and review administration | P3 | PF-01 | B | §14.5 p54; §8.3 p39 |
| REQ-R3-008 | HR-15 | Learning management: courses and assignment administration | P3 | PF-05 | B | §14.5 p54; §8.3 p39 |
| REQ-R3-009 | HR-23 | Alumni portal: payslips, Form 16, experience letters after exit | P3 | HR-09 | N | §14.5 p54; §8.3 p39 |
| REQ-R3-010 | HR-26 | Org chart editing with effective-dated reassignment preview | P2 | HR-18, PA-06 | N | §14.5 p55; §8.3 p39 |
| REQ-R3-011 | AT-08 | Shift swap and open-shift bidding | P3 | AT-03 | N | §14.7 p55; §8.3 p39 |
| REQ-R3-012 | AT-10 | Timesheets and project or billable hours | P3 | AT-05 | N | §14.7 p55; §8.3 p39 |
| REQ-R3-013 | AT-11 | Mobile attendance: offline punch, geofence, attestation, sync protocol | P2 | AT-14, ES-13 | N | §14.7 p55; §8.3 p39 |
| REQ-R3-014 | AT-13 | Biometric device integration (push terminals, device registry) | P3 | AT-05 | N | §14.7 p55; §8.3 p39 |
| REQ-R3-015 | FA-10 | Multi-currency travel per-diem by grade and city, FX at transaction date | P3 | FA-01 | N | §14.11 p56; §8.3 p39 |
| REQ-R3-016 | FA-11 | Corporate card statement import and matching | P3 | FA-01 | N | §14.11 p56; §8.3 p39 |
| REQ-R3-017 | PY-26 | Finance journal export via IIntegrationExporter (Tally, SAP, Zoho Books) | P3 | PA-18, PY-07 | N | §14.12 p57; §8.3 p39 |
| REQ-R3-018 | PF-01 | Performance cycle: configuration and review schedule | P3 | HR-01, PA-06 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-019 | PF-02 | Goal management: goals, KPIs, OKRs, progress | P3 | PF-01 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-020 | PF-03 | Self and manager review: forms and workflow | P3 | PF-01 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-021 | PF-04 | Peer feedback and 360 feedback (configurable, anonymous option) | P3 | PF-03 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-022 | PF-05 | Learning catalog: courses and learning paths | P3 | HR-01 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-023 | PF-06 | Mandatory training: assignment, due dates, completion | P3 | PF-05 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-024 | PF-07 | Certification tracking: expiry reminders and records | P3 | PF-05 | B | §14.16 p58; §8.3 p39 |
| REQ-R3-025 | PF-08 | 1:1 notes with action items, PIP workflow, calibration | P3 | PF-03 | N | §14.16 p58; §8.3 p39 |
| REQ-R3-026 | EB-05 | Benefits catalog: eligibility and benefit information | P3 | HR-01 | B | §14.17 p58; §8.3 p39 |
| REQ-R3-027 | EB-06 | Benefits enrollment: employee enrollment and history | P3 | EB-05 | B | §14.17 p58; §8.3 p39 |
| REQ-R3-028 | EB-07 | Travel request: purpose, dates, approvals, advance and settlement | P3 | FA-01 | B | §14.17 p58; §8.3 p39 |
| REQ-R3-029 | AN-02 | HR analytics: headcount, hiring, attrition, lifecycle | P3 | HR-13 | B | §14.18 p59; §8.3 p39 |
| REQ-R3-030 | AN-03 | Leave and attendance analytics: usage, exceptions, trends | P3 | AT-05 | B | §14.18 p59; §8.3 p39 |
| REQ-R3-031 | AN-05 | Finance and payroll analytics: expense and payroll summaries | P3 | FA-09, PY-08 | B | §14.18 p59; §8.3 p39 |
| REQ-R3-032 | AN-06 | Custom report builder with permission-aware datasets | P3 | HR-13, PA-02 | N | §14.18 p59; §8.3 p39 |
| REQ-R3-033 | AI-04 | Document OCR: expense-receipt metadata extraction with validation | P3 | FA-02, BL-08 | B | §14.19 p59; §8.3 p39 |

### B.6 R4 — weeks 47-56 — Departmental operations (41 features)

**Exit criteria [BP] §8.3 p39:** ITSM SLA breach alerts fire within 60 seconds of threshold. Asset lifecycle reconciles with a physical audit sample. Requisition-to-PO flow completes with threshold approvals.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R4-001 | PA-12 | Admin monitoring (full): operational dashboards, queue monitoring | P3 | PA-11 | B | §14.1 p52; §8.3 p39 |
| REQ-R4-002 | HR-16 | Employee engagement: surveys, recognition, events administration | P3 | EB-01 | B | §14.5 p54; §8.3 p39 |
| REQ-R4-003 | HR-19 | Recruitment and ATS-lite: requisitions, pipeline, offer approval, referral | P3 | HR-01, HR-11 | N | §14.5 p54; §8.3 p39 |
| REQ-R4-004 | IT-01 | IT service catalog: hardware, software, access and incident requests | P3 | TK-02 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-005 | IT-02 | Incident management: categorization, priority, assignment, resolution | P3 | TK-01 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-006 | IT-03 | IT SLA and escalation | P3 | IT-02 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-007 | IT-04 | IT ticket routing: category, team and skill based | P3 | TK-01 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-008 | IT-05 | Knowledge articles: troubleshooting and resolution | P3 | ES-07 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-009 | IT-06 | Software installation: request, approval, tracking | P3 | IT-01 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-010 | IT-07 | Application access: requests, approvals, provisioning | P3 | IT-01, PA-18 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-011 | IT-08 | VPN and network support | P3 | IT-01 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-012 | IT-09 | Security incident: restricted workflow | P3 | IT-02 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-013 | IT-10 | Ticket satisfaction: feedback and analytics | P3 | IT-02 | B | §14.8 p55; §8.3 p39 |
| REQ-R4-014 | AM-04 | Asset lifecycle: available, assigned, maintenance, retired | P3 | AM-03 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-015 | AM-05 | Asset inventory: stock, location, condition | P3 | AM-01 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-016 | AM-06 | QR and barcode asset scanning | P3 | AM-05 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-017 | AM-07 | Maintenance and repair | P3 | AM-04 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-018 | AM-08 | Asset audit: physical inventory reconciliation | P3 | AM-05 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-019 | AM-09 | License inventory: assignment and utilization | P3 | AM-01 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-020 | AM-10 | Asset reporting | P3 | AM-05 | B | §14.10 p56; §8.3 p39 |
| REQ-R4-021 | FA-07 | Vendor invoices: linkage and review | P3 | PR-05 | B | §14.11 p56; §8.3 p39 |
| REQ-R4-022 | FA-08 | Budget and cost centre: checks and allocation | P3 | PA-03 | B | §14.11 p56; §8.3 p39 |
| REQ-R4-023 | FC-01 | Facilities request catalog: maintenance, access card, seating, supplies | P3 | TK-02 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-024 | FC-02 | Work orders: assignment, status, completion | P3 | TK-01 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-025 | FC-03 | Office and location management: floors, desks, location data | P3 | PA-03 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-026 | FC-04 | Desk allocation: seat assignment and change | P3 | FC-03 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-027 | FC-05 | Access card: issue, return, status | P3 | HR-01 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-028 | FC-06 | Maintenance schedule: preventive maintenance | P3 | FC-02 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-029 | FC-07 | Facilities vendor management: records and tasks | P3 | FC-02 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-030 | FC-08 | Facilities dashboard: requests, SLA, utilization | P3 | FC-02 | B | §14.13 p57; §8.3 p39 |
| REQ-R4-031 | PR-01 | Purchase requisition: request, purpose, budget, specification | P3 | PA-06 | B | §14.14 p57; §8.3 p39 |
| REQ-R4-032 | PR-02 | Vendor onboarding: profile and documents | P3 | PA-06 | B | §14.14 p57; §8.3 p39 |
| REQ-R4-033 | PR-04 | Purchase approval: thresholds, budget, approvers | P3 | PR-01, PA-06 | B | §14.14 p58; §8.3 p39 |
| REQ-R4-034 | PR-05 | Purchase order: creation, status, history | P3 | PR-04 | B | §14.14 p58; §8.3 p39 |
| REQ-R4-035 | CL-03 | Compliance calendar: dates, owners, reminders | P3 | PA-07 | B | §14.15 p58; §8.3 p39 |
| REQ-R4-036 | CL-04 | Legal documents: restricted contract and document repository | P3 | PA-21 | B | §14.15 p58; §8.3 p39 |
| REQ-R4-037 | CL-07 | Audit support: evidence packs and authorized reports | P3 | PA-05 | B | §14.15 p58; §8.3 p39 |
| REQ-R4-038 | EB-01 | Employee surveys with privacy controls | P3 | PA-07 | B | §14.17 p58; §8.3 p39 |
| REQ-R4-039 | EB-02 | Pulse surveys and eNPS with minimum-group-size anonymity | P3 | EB-01 | N | §14.17 p58; §8.3 p39 |
| REQ-R4-040 | EB-03 | Recognition and awards | P3 | ES-08 | B | §14.17 p58; §8.3 p39 |
| REQ-R4-041 | AN-04 | IT and asset analytics: tickets, SLA, inventory, licenses | P3 | AM-10 | B | §14.18 p59; §8.3 p39 |

### B.7 R5 — weeks 57-66 — Omnichannel bots and AI (14 features)

**Exit criteria [BP] §8.3 p39:** Cross-tenant retrieval test returns zero foreign documents. Bot write commands require confirmation tokens. AI governance evaluation suite passes defined thresholds.

| Req ID | Feature ID | Feature | P | Depends on | Src | Blueprint ref |
|---|---|---|---|---|---|---|
| REQ-R5-001 | PR-03 | Quote management: quotes and comparison | P4 | PR-01 | B | §14.14 p57; §8.3 p39 |
| REQ-R5-002 | PR-06 | Delivery tracking: delivery, inspection, acceptance | P4 | PR-05 | B | §14.14 p58; §8.3 p39 |
| REQ-R5-003 | PR-07 | Invoice linkage: invoice and PO matching | P4 | PR-05 | B | §14.14 p58; §8.3 p39 |
| REQ-R5-004 | PR-08 | Inventory handoff: register received assets and items | P4 | PR-06, AM-01 | B | §14.14 p58; §8.3 p39 |
| REQ-R5-005 | EB-04 | Company events: catalog and registration | P4 | ES-08 | B | §14.17 p58; §8.3 p39 |
| REQ-R5-006 | EB-08 | Travel booking integration (optional external) | P4 | EB-07 | B | §14.17 p58; §8.3 p39 |
| REQ-R5-007 | EB-09 | Visitor management: registration, host, check-in and check-out | P4 | FC-03 | B | §14.17 p58; §8.3 p39 |
| REQ-R5-008 | AI-01 | Knowledge AI search: permission-aware policy and document answers | P4 | ES-07, PA-21 | B | §14.19 p59; §8.3 p39 |
| REQ-R5-009 | AI-02 | Ticket classification: suggested category, routing, priority | P4 | TK-01 | B | §14.19 p59; §8.3 p39 |
| REQ-R5-010 | AI-03 | AI summarization: ticket and workflow summaries | P4 | TK-01 | B | §14.19 p59; §8.3 p39 |
| REQ-R5-011 | AI-05 | AI governance: evaluation, sources, authorization and audit | P4 | AI-01 | B | §14.19 p59; §8.3 p39 |
| REQ-R5-012 | AI-06 | WhatsApp and Slack HR bot: leave, attendance, payslips, approvals | P4 | LV-02, PY-08, ES-11 | N | §14.19 p59; §8.3 p39 |
| REQ-R5-013 | AI-07 | Predictive attrition and burnout analytics | P4 | AN-02 | N | §14.19 p59; §8.3 p39 |
| REQ-R5-014 | AI-08 | Duplicate-bill fraud detection | P4 | AI-04 | N | §14.19 p59; §8.3 p39 |


---

## C. Traceability Baseline

The full 221-row baseline is in [`Docs/traceability/TRACEABILITY_MATRIX.md`](../traceability/TRACEABILITY_MATRIX.md) with columns *Requirement ID · Feature ID · Feature · Priority · Release · Dependencies · Blueprint Section/Page · Domain · LLD Section · DB · API · Events · Tests · ADR · LLD Status*.

| Release | Requirement IDs allocated | Count | LLD Status |
|---|---|---|---|
| R0 | REQ-R0-001 … REQ-R0-014 | 14 | PLANNED |
| R1 | REQ-R1-001 … REQ-R1-051 | 51 | PLANNED |
| R2a | REQ-R2a-001 … REQ-R2a-038 | 38 | PLANNED |
| R2b | REQ-R2b-001 … REQ-R2b-030 | 30 | PLANNED |
| R3 | REQ-R3-001 … REQ-R3-033 | 33 | PLANNED |
| R4 | REQ-R4-001 … REQ-R4-041 | 41 | PLANNED |
| R5 | REQ-R5-001 … REQ-R5-014 | 14 | PLANNED |

Rule for release LLDs: feature-level REQs above are fixed. Each release LLD Section 3 decomposes material sub-requirements and allocates them from the next free number in that release's range (R0 continues at REQ-R0-015). A feature counts as traced only when every material sub-requirement maps to DB/API/event/test IDs.

---

## D. Dependency & Critical Path

### D.1 Release dependency graph [BP] §8.2-8.5 p38-39 (sequence) + matrix edges

```mermaid
flowchart LR
  R0["R0 wk 1-6 platform foundation"] --> R1["R1 wk 7-16 core HR, free tier, billing"]
  R1 --> R2a["R2a wk 17-28 attendance depth, payroll core"]
  R2a --> R2b["R2b wk 29-36 tax, exit, expenses, privacy"]
  R2b --> R3["R3 wk 37-46 mobile, talent"]
  R3 --> R4["R4 wk 47-56 departmental ops"]
  R4 --> R5["R5 wk 57-66 bots, AI"]
  R0 -. "PA-04/05/06/07/21/23/29 consumed directly" .-> R2a
  R0 -. "PA-13/21/23 consumed by PA-22, PA-24" .-> R2b
```

### D.2 R0 internal feature graph (matrix edges)

```mermaid
flowchart TD
  PA01["PA-01 Identity"] --> PA02["PA-02 RBAC/ABAC"]
  PA01 --> PA04["PA-04 Tenancy, RLS, TenantTx, routing"]
  PA04 --> PA05["PA-05 Audit chain"]
  PA04 --> PA07["PA-07 Notification engine"]
  PA04 --> PA09["PA-09 Flags, entitlements, config"]
  PA04 --> PA13["PA-13 Tenant lifecycle, kill-switch"]
  PA04 --> PA21["PA-21 IStorageProvider, upload, malware"]
  PA04 --> PA23["PA-23 Data classes, key hierarchy"]
  PA04 --> PA29["PA-29 Outbox, inbox, queues"]
  PA02 --> PA06["PA-06 Workflow runtime"]
  PA03["PA-03 Org configuration"] --> PA06
  PA07 --> PA06
  PA26["PA-26 Observability"]
  PA28["PA-28 SecOps baseline"]
```

R0 topological build order [DERIVED]: `PA-28, PA-26` (no deps; CI/telemetry first) → `PA-01` → `PA-04` → `PA-23` → `PA-29` → `PA-05` → `PA-13`, `PA-09` → `PA-21` → `PA-03`, `PA-02` → `PA-07` → `PA-06`.

### D.3 R0 fan-out (who depends on each R0 feature)

| R0 feature | Direct dependents (release) |
|---|---|
| PA-01 | PA-02, PA-04 (R0) |
| PA-02 | PA-06 (R0), PA-27 (R2a), AN-06 (R3) |
| PA-03 | PA-06 (R0); PA-19, PA-25, HR-01, HR-18, AT-02 (R1); PY-01 (R2a); FA-08, FC-03 (R4) |
| PA-04 | PA-05, PA-07, PA-09, PA-13, PA-21, PA-23, PA-29 (R0) |
| PA-05 | PA-11 (R1); PY-19 (R2a); PA-16, PA-18 (R2b); CL-07 (R4) |
| PA-06 | ES-11, MG-03, HR-02, HR-07, HR-17, HR-22, LV-02, TK-01 (R1); AT-04 (R2a); HR-09, FA-01, FA-03, CL-05 (R2b); HR-26, PF-01 (R3); PR-01, PR-02, PR-04 (R4) |
| PA-07 | PA-06 (R0); PA-08, ES-08, TK-01 (R1); PY-09 (R2a); CL-03, EB-01 (R4) |
| PA-09 | PA-10, PA-14, BL-01 (R1); PA-18 (R2b) |
| PA-13 | PA-14, PA-17, BL-01 (R1); PA-16, PA-22, PA-24 (R2b) |
| PA-21 | PA-19, ES-03, HR-11, TK-01, CL-01 (R1); ES-07 (R2a); PA-22, PA-24 (R2b); CL-04 (R4); AI-01 (R5) |
| PA-23 | PA-24, CL-05 (R2b) — plus every Class A/B field from R1 onward (see CONF-R0-16) |
| PA-26 | PA-11 (R1) |
| PA-28 | — (gates every PR) |
| PA-29 | PA-30, ES-11, LV-01 (R1) |

PA-06 (18 dependents across 5 releases) and PA-21 (11) are the highest-leverage R0 contracts.

### D.4 Critical path [BP] §8.4 p39

`PA-04 → PA-23 → HR-01 → AT-05 → PY-19 → PY-04 → PY-06 → PY-23 → PY-13/14 → PY-22`. Slip on any item moves payroll GA; ITSM, procurement, facilities are first to be descoped. R0 owns the first two nodes.

### D.5 Contracts R0 must freeze (consumed by R1+)

| # | Contract | Basis | First consumer |
|---|---|---|---|
| 1 | `TenantTx` API, GUC `app.current_tenant`, RLS policy template, timeout profiles | §1.1 p14-15 | every module |
| 2 | Tenant-table conventions: composite PK `(tenant_id, id)`, UUIDv7, composite FKs, tenant-leading composite indexes, `custom_fields jsonb` + `schema_version`, `version` / ETag, `effective_from/effective_to` | §1.1 p15, §3.3 p24, §11.1 p45, §11.11 p47 | HR-01 (R1) |
| 3 | DB roles and grants (`migrator`, `app_rw`, `platform_ro`, `analytics_ro`) | §1.1 p14 | all |
| 4 | Tenant-context source contracts: JWT claims, signed job envelope schema + HMAC + 24 h expiry, webhook mapping table, scheduler envelope | §1.1 p14 | all async paths |
| 5 | Outbox / inbox DDL, event envelope, event naming + versioning, schema registry | §1.2 p15-16, §11.6 p47 | LV-01, ES-11 (R1) |
| 6 | BullMQ queue classes, retry (base 5 s, ×2, ±20 % jitter, 8 attempts), DLQ + alert | §1.2 p16, §1.7 p18 | all workers |
| 7 | Audit: `audit_events` chain format, `AuditFacade`, sensitive-read audit, WORM export | §1.4 p16 | all modules |
| 8 | Crypto: key hierarchy, envelope ciphertext format, blind-index HMAC, `person_pii` pattern, data-class registry + data dictionary schema | §1.9 p18-19, §9.1 p41, §11.6 p47 | HR-01, HR-22 (R1) |
| 9 | Storage: `IStorageProvider`, `storage_objects`, object-key layout, upload/scan pipeline states, `DocumentUploadedEvent` | §3.4 p24-26, §6.4 p32 | ES-03, HR-11 (R1) |
| 10 | Control plane: tenant status enum + transitions, `capability_matrix`, `TenantGuard`, `TenantStatusChanged`, kill-switch cache protocol | §2.1-2.3 p20-21 | all |
| 11 | Entitlements: module codes, quota codes, bitmap, `@RequireFeature`, `QuotaService` | §2.4 p21 | BL-01, PA-14 (R1) |
| 12 | Configuration hierarchy and feature flags | PA-09; hierarchy not in BP → [LLD-DECISION] | all |
| 13 | AuthZ: permission key grammar, roles, scopes, ABAC attributes, field-access model | PA-02 | all |
| 14 | Org structure: entities, departments, teams, locations, cost centres | PA-03 | HR-01, AT-02, PY-01 |
| 15 | Workflow: graph JSON schema, node types, `workflow_version_id` pinning, approver-resolution port, timers, inbox-item event contract | §3.3 p24, §6.3 p32 | LV-02, ES-11 (R1) |
| 16 | Notification: channel/template contract, send command, dedupe key | PA-07 | ES-08, LV-02 (R1) |
| 17 | API standards: `/api/v1`, RFC 9457 envelope + error-code taxonomy, `Idempotency-Key` (24 h), cursor pagination (max 200), ETag/If-Match/412, money-as-string, ISO-8601, UUIDv7 | §11.1 p45 | all |
| 18 | Rate-limit tiers and Redis key conventions | §11.2 p45, §5.3 p30 | all |
| 19 | Observability conventions (`tenant_id`, `request_id`, `actor_id`, PII masking) | §11.5 p46 | all |
| 20 | `feature-matrix.yml` schema + CI validator, capacity budget file | §12.3 p48 | release gates |
| 21 | Identity anchor: user (IdP subject) ↔ person ↔ employee | Not in BP → [LLD-DECISION] (see F) | HR-01 (R1) |

### D.6 Dependencies propagating to future releases [BP] §8.5 p39

1. BL-01/BL-02 (R1) precede any paid pack. 2. AM-01..03 in R2a because PY-22 FnF (R2b) needs them. 3. PY-11 arrears/reversal ships with PY-06. 4. Free-tier promises AT-01, ES-08, ES-11 in R1. 5. PA-18 sandbox ships only with first consumer PY-25; customer plugins off until Gate 16.

R0-originated forward contracts: Law 5 mutation routing (every leave/attendance mutation from R1 must call a period-state check that is a no-op until payroll periods exist in R2a); Day-1 hooks (`custom_fields`, full `attendance_punches` column set, `DocumentUploadedEvent`) must be present when their first table ships (R1), not retrofitted.

---

## E. Architecture Inventory

| Area | Blueprint position | Release | Gaps to close in LLD |
|---|---|---|---|
| Frontend | React 19 + Vite, Tailwind, shadcn/ui, TanStack Query, Zustand; ≤3 clicks; Cmd+K palette; i18n (EN, HI) from Day 1; WCAG 2.2 AA in CI (§5.1 p29, §6.7 p33, §11.9 p47) | R1 (admin console shell R0) | Route map, permission-aware UI contract; Cmd+K release (CONF-R1-02) |
| Mobile | PWA R1-R2; React Native (Expo) + encrypted SQLite R3; offline punch protocol (§6.2 p31-32) | R1 / R3 | SQLite schema, conflict rules (R3) |
| Backend | NestJS (Fastify), modular monolith, facades exposing DTOs only, eslint-plugin-boundaries + dependency-cruiser (§1.2 p15) | R0 | Module list, facade signatures |
| Database | PostgreSQL 16+, Prisma via TenantTx, `$queryRaw` for payroll aggregates, PgBouncer txn mode, monthly partitions for audit/ledgers/punches (§5.1, §1.1, §11.6) | R0 | UUIDv7 generation, partition-vs-unique (CONF-R0-13) |
| Redis | `redis-cache` (allkeys-lru), `redis-queue` (noeviction), `redis-control` (noeviction, persistence) (§5.3 p30) | R0 | Key catalogue, failure modes |
| Queues | BullMQ, classes payroll/documents/notifications/exports/imports/billing/ai; outbox → BullMQ; DLQ (§1.2, §1.7) | R0 | Job catalogue, priorities, concurrency |
| Object storage | `IStorageProvider`; R2 default; S3 ap-south-1; MinIO; buckets `ems-prod-a/-b/-public`; write-once keys; presign ≤ 5 min; app-layer encryption for Class A/B (§3.4 p24-26) | R0 (R2 adapter), R2b (routing, migration) | S3 adapter timing (CONF-R0-08) |
| Identity | OIDC (managed IdP or managed Keycloak), MFA, SAML, SCIM; tokens ≤ 5 min (§5.1) | R0 | Vendor (OPEN-R0-02); SCIM tenant context (CONF-R0-07); Super-Admin identity realm |
| Security / KMS | AWS KMS Mumbai; CMK per tenant; Class KEKs; DEK cache; WAF; secret store (§1.9, §5.5) | R0 | Ciphertext format, key rotation procedure, Class C key (CONF-R0-09) |
| Observability | OTel, SLOs, alerts, synthetic kill-switch probe (§11.5, §2.3) | R0 | Backend vendor in India region [ASSUMPTION] |
| AI | pgvector, gateway with redaction, ACL pre-filter (§5.1, §6.4) | R3 (AI-04 OCR), R5 | Reserve contract only in R0 |
| Integrations | Ports: `IBillingGateway`, `IStorageProvider`, `IIntegrationExporter`, `IOnboardingProvisioner`; SSRF-safe egress client (§3.2 p23, §4.5 p28) | R1+ | Outbound webhook signing (PA-10, R1) |
| Search | PostgreSQL FTS + ABAC; GIN `jsonb_path_ops` only on directory; dedicated engine when FTS p95 > 400 ms (§3.3 p24, §11.7 p47) | R1 (directory), R2a (PA-27) | Index ownership |
| Reporting | Read replica, `analytics_ro`, projection tables, `custom_field_values` for reportable fields; warehouse when report p95 > 5 s (§3.3, §11.7) | R1 (HR-13) | Replica tenant context + read-audit write path |
| Workflow | JSON graphs (approval, parallel_split, join, condition, notify, wait_timer, action), max depth 10, CEL/JSONLogic, version pinning, approver fallback, dry-run simulator, stuck-request sweeper (§3.3 p24) | R0 | Graph schema, timer sweeper, approver-resolution port |
| Notifications | Engine + channel/template config (PA-07); preferences (PA-08, R1); payslip delivery (PY-09) | R0 | Channel providers (OPEN-R0-03) |

---

## F. Contradictions & Gaps

**Tier-1 Hard Blockers: none.** Every tenant-isolation, security and migration ambiguity found has a conservative, fail-closed resolution; no R0 feature requires statutory/legal values; release ownership is internally consistent (machine-verified).

### F.1 Tier-2 Recoverable Conflicts (registered)

| ID | Conflict | Source references | Affected | Temporary decision `[LLD-DECISION — TEMPORARY]` | Permanent recommendation |
|---|---|---|---|---|---|
| CONF-R0-01 | Tenant GUC name: Blueprint `app.current_tenant` vs master prompt `app.tenant_id` | §1.1 p15, A2.3 p10 vs prompt invariant 2 | PA-04, all | Use `app.current_tenant` with `NULLIF(current_setting('app.current_tenant', true), '')::uuid` (Blueprint wins) | Align master prompt text |
| CONF-R0-02 | Money type: Blueprint `NUMERIC(15,4)`/`NUMERIC(20,4)`, `decimal.js`, money-as-string vs prompt "bigint minor units" | §1.3 p16 vs prompt invariant 6 | BL-* (R1), PY-*, FA-* | Blueprint wins: NUMERIC + decimal.js + `MoneyString`; ISO-4217 currency column [DERIVED] | Align master prompt text |
| CONF-R0-03 | Index rule: Blueprint "tenant_id … leading column of every composite index" (+ Gate 1 "tenant-leading indexes") vs prompt "do not blindly force" | §1.1 p15, §13 Gate 1 p50 vs prompt invariant 2 | all tenant tables | Blueprint wins for composite indexes on tenant tables; any exception needs an ADR (§11.11 p47) | Keep |
| CONF-R0-04 | RLS gate scope: "every table with tenant_id has enabled and forced RLS" vs control-schema tables keyed by tenant_id (`control.tenant_routing`, `tenant_storage_configs`, entitlements, webhook mappings) that platform roles must read with no tenant context | §1.1 p14-15, Gate 1 p50, §3.4.8 p26 | PA-04, PA-13, PA-28 | Gate 1 scans tenant-plane schemas; `control` schema tables are an explicit allowlist with no `app_rw` grants and are read only via `platform_ro`/control-plane role | Architecture-owner ADR in R0; EMS internal clarification / ERRATA |
| CONF-R0-05 | TenantTx "MUST NOT be held longer than 5 seconds" vs payroll chunk `statement_timeout` up to 60 s inside its own TenantTx | §1.1 p15, §7.9 p36 | PA-04 (contract), PY-04 (R2a) | TenantTx timeout profiles: `default` ≤ 5 s; `payroll_chunk` ≤ 60 s, used only by the `payroll` queue | ADR in R0 |
| CONF-R0-06 | Outbox relay tenant context: relay reads `outbox_events` (has tenant_id ⇒ forced RLS) across tenants, but §1.1's exhaustive source table names the relay only as an envelope minter; per-aggregate `seq` ordering vs `SKIP LOCKED` | §1.1 p14, §1.2 p15 | PA-29 | Relay iterates tenants with pending work and processes each tenant inside a TenantTx (same pattern as the scheduled platform job); per-aggregate ordering by locking the oldest unpublished row per aggregate | ADR in R0 (no BYPASSRLS role) |
| CONF-R0-07 | Exhaustive tenant-context sources ("No other source is valid") omit paths the matrix requires: SCIM (PA-01, R0), signed one-tap deep links (ES-11, R1), API keys (PA-10 R1, PA-20 R2b), biometric device credentials (AT-13, R3) | §1.1 p14, §6.3 p32, §6.2 p32 | PA-01, ES-11, PA-10, AT-13 | Treat each as a *verified credential mapping* resolved on the control-plane role (same class as the webhook mapping): hashed credential → tenant_id, fail-closed on miss | ADR in R0; Blueprint errata to list them |
| CONF-R0-08 | S3/WORM timing: R0 PA-05 needs a daily WORM export to the India mirror (S3 ap-south-1); risk register says INDIA_STRICT available "from R0 adapters"; `tenant_routing.storage_config_id` exists Day 1 — but PA-21 (R0) names only the R2 adapter and PA-22 (R2b) owns `tenant_storage_configs`/routing | §1.4 p16, §3.4.1 p24-25, §8.6 p40, §1.1 p15, §14.1 p52 | PA-05, PA-21, PA-22 | [DERIVED] R0 delivers the S3 ap-south-1 adapter (capability probe incl. Object Lock) and a single-provider `tenant_storage_configs` row per tenant; multi-provider routing and `TenantStorageMigrationJob` stay R2b. No feature moves | Product/architecture confirmation |
| CONF-R0-09 | R0 exit "Class A, B and C key hierarchy operating" vs §1.9 hierarchy defining only Class A and B KEKs | §8.3 p38, §1.9 p18-19 | PA-23 | Class C encrypted under a platform-owned KMS key (no tenant KEK) | Blueprint errata |
| CONF-R0-10 | Kill-switch SLO and Gate 2 cover HTTP, PWA and bot paths; PWA ships R1 (ES-12), bot R5 (AI-06) | §2.3 p21, Gate 2 p50, §8.3 p38 | PA-13 | R0 proves HTTP, worker and webhook paths + synthetic probe; PWA path re-verified at R1 exit, bot path at R5 exit | Gate evidence per release |
| CONF-R0-11 | Name collision: "R2" means Cloudflare R2 and release R2 (e.g., R0 exit "R2 upload with malware scan") | §8.3 p38 | docs | LLD writes `CF-R2` for the provider | Blueprint errata |
| CONF-R0-12 | Audit content: Blueprint stores `before_hash`, `after_hash` (no payloads); master prompt §13.4 asks for before/after values | §1.4 p16 vs prompt §13.4 | PA-05 | Blueprint wins: hashes in the chain; any value diff lives in the owning module's history tables under its own class | Keep |
| CONF-R0-13 | Monthly partitioning of audit, ledgers, punches vs global uniqueness needs (audit `seq` per tenant, `usage_event_id UNIQUE`, `(tenant_id, client_event_id)` punch dedupe): a PostgreSQL unique constraint on a partitioned table must include the partition key | §11.6 p47, §1.4 p16, §4.4 p27, §6.2 p31 | PA-05 (R0), LV-01/AT-01 (R1), BL-07 (R2b) | Per table: either a non-partitioned dedupe key table written in the same transaction, or a uniqueness key that includes the partition column — decided table by table with ADR | ADR per table family |
| CONF-R0-14 | PgBouncer `max_prepared_statements` enabled together with Prisma `pgbouncer=true` — the two settings aim at different prepared-statement behaviour | §1.1 p15 | PA-04 | Verify in an R0 spike against the pinned Prisma and PgBouncer versions; choose one documented mode | ADR in R0 |
| CONF-R0-15 | Production deploy freeze "25th to the 3rd … per tenant calendar" — deploys are platform-wide, tenant calendars differ | §5.2 p30, §11.10 p47 | CI/CD (PA-28) | Freeze window = union of default window and every active tenant's configured cut-off window; hotfix path with approval | Product owner decision |
| CONF-R0-16 | Matrix edges vs §8.4 critical path: HR-01 stores Class A PII but does not list PA-23; critical path shows PY-23 → PY-13/14 with no matching matrix edge. No release impact (PA-23 R0 < HR-01 R1) | §8.4 p39, §14.5 p54, §14.12 p56-57 | feature-matrix.yml | LLD treats PA-23 as a dependency of every feature storing Class A/B data | Add edges via §12.4 change control |
| CONF-R0-17 | Tenant lifecycle incomplete: §2.1 lists no TRIAL→ACTIVE, trial expiry, PAST_DUE→ACTIVE, RESTRICTED→ACTIVE (stated only in §4.6 "Payment received restores ACTIVE"), or SECURITY_LOCK exit; capability matrix has no PROVISIONED, ARCHIVED, PURGED columns | §2.1 p20, §2.2 p20-21, §4.6 p28, A3.6 p12 | PA-13 | Add PAST_DUE/RESTRICTED→ACTIVE from §4.6; SECURITY_LOCK exit = two-person Super-Admin approval to prior state; unlisted states deny every capability (fail-closed) | Blueprint errata; trial length → OPEN-R1-01 |
| CONF-R0-18 | Malware scanning: "managed malware-scanning pipeline" (§5.1) vs self-run ClamAV scan worker in the doc-worker pool (§3.4.5) | §5.1 p29, §3.4.5 p26, A2.2 p9 | PA-21 | ClamAV in `doc-worker` behind a `IMalwareScanner` port (a managed scanner can replace it) | Architecture owner |
| CONF-R1-01 | Free tier advertises "Core Employee Directory" and §12.2 rule 5 says all free-tier capabilities ship in R1, but HR-21 "Employee directory…" is R2a | §4.1 p27, A4.1 p13, §12.2 p48, §14.5 p54 | HR-01, HR-18, HR-21 | R1 core directory = HR-01 + HR-18 read views; HR-21 (birthdays, anniversaries, visibility controls) stays R2a. No feature moves | Product owner confirmation |
| CONF-R1-02 | §5.1 lists "Global command palette (Cmd+K)" in the R1 web row; PA-27 is R2a | §5.1 p29, §14.1 p53 | PA-27 | Matrix wins (§8.1 "scope is exactly the rows tagged"); no palette in R1 | Blueprint errata |
| CONF-R5-01 | §12.2 rule 8: AI-05 (R5) depends on AI-01 (R5) — unclear whether AI-01 counts as a "data source" | §12.2 p48, §14.19 p59 | AI-05 | Treat AI-01 as an AI feature, not a data source; no violation | Product owner |

### F.2 Tier-2 gaps (missing detail; resolved by LLD design, no business authority needed)

| Gap | Category | Blueprint position | Planned resolution (R0 LLD section) |
|---|---|---|---|
| Identity anchor user ↔ person ↔ employee; one human in two tenants | missing data contract | `person_id`, `person_pii`, `employees` named; no relation defined (§1.4 p17) | [LLD-DECISION] §5/§6 — freeze in R0 because HR-01 depends on it |
| Custom-field registry (`custom_field_definitions`, `custom_field_values` projection) has no owning feature ID | missing ownership | §3.3 p24, §6.1 p31 | Owned by `platform-config` (PA-09) in R0; first core table adopts it in R1 |
| Control-plane outbox (TenantStatusChanged is emitted from control schema) | missing data contract | §2.1 p20, §2.3 p21 | `control.outbox_events` without tenant RLS, relay on control-plane role |
| Audit chain write concurrency (per-tenant serialised `seq`, `prev_hash`) | missing lifecycle/concurrency | §1.4 p16 | Per-tenant chain-head row + `pg_advisory_xact_lock` or async chaining worker; ADR |
| Sensitive-read audit from read-only / replica paths | missing operational behaviour | §1.4 p16, prompt invariant 4 | Audit written in a separate primary transaction or via outbox |
| Signed job envelope HMAC key management and rotation; blind-index HMAC key storage | missing security | §1.1 p14, §1.9 p19 | Key IDs in envelope; keys in secret store / KMS-wrapped; rotation overlap window |
| Scheduler and outbox-relay hosting deployable | missing ownership | §1.1, §1.2 | Process groups inside `worker` |
| UUIDv7 generation (PostgreSQL 16 has no native function) | missing implementation detail | §1.1 p15 | Application-generated UUIDv7; DB default via extension only if pinned |
| Super-Admin console identity (separate realm, MFA, two-person approval mechanics) | missing security | §2.1 p20, §2.7 p22 | Separate IdP realm/client, mandatory MFA, approval table |
| Idempotency store details (in-progress, concurrent replay, body mismatch) | missing data contract | §11.1 p45 ("store key with response 24 h") | Prompt invariant 6 semantics: 409 concurrent replay, 422 body mismatch |
| Error-code taxonomy | missing data contract | one example `PAYROLL_PERIOD_LOCKED` (§11.1 p45) | Full RFC 9457 catalogue in R0 §7.4 |
| Permission catalogue, role set, scope model, field-level access | missing data contract | PA-02 named only | R0 §13.1 |
| Org-structure data model (entities, departments, teams, locations, cost centres; effective dating) | missing data contract | PA-03 named only | R0 §6 |
| Workflow approver resolution needs reporting lines and out-of-office (R1 data) | missing dependency | §3.3 p24 | R0 defines `ApproverResolverPort`; R1 supplies the implementation |
| Platform support access before R2b: zero-trust forbids standing access and break-glass ships in PA-16 (R2b) | missing operational behaviour | §2.7 p22 | No platform read of tenant data in R0–R2a; tenant-admin-performed diagnostics + metadata-only telemetry |
| Rate-limit counters for webhooks and bots | missing detail | §11.2 p45 | R0 §10 |
| Notification dedupe, retry, status, provider failover | missing detail | PA-07 named only | R0 §11.2 |
| Capacity budget file referenced by CI (§12.3) has no defined format | missing detail | §12.3 p48 | R0 §15 |

### F.3 Items that need business, legal or product authority (registered Open Decisions)

| ID | Decision | Why engineering cannot infer | Owner | Recommendation | Affected release / features | Deadline |
|---|---|---|---|---|---|---|
| OPEN-R0-01 | Confirm RPO/RTO targets (§11.3) | Blueprint states they are proposals for the business owner | Business owner | Accept the §11.3 table as written | R0 (PA-26, DR runbooks), all | Before R0 exit (week 6) [BP] |
| OPEN-R0-02 | IdP: managed IdP vs managed Keycloak | Vendor, cost, subprocessor and residency trade-off (§5.1, §11.4) | Architecture owner + business owner | Choose before R0 Section 13 freeze; LLD codes against an `IdentityProviderPort` either way | R0 PA-01, PA-02 | R0 week 1 |
| OPEN-R0-03 | Vendors for email/push delivery, observability backend, secret store, GSP, e-sign (subprocessor register, India residency for telemetry) | Commercial + subprocessor-disclosure decision (§11.4 p46) | Business owner + security | Pick India-region-capable vendors; LLD defines ports | R0 PA-07, PA-26, PA-28; R1+ | Before each port's adapter is built |
| OPEN-R0-04 | Dedicated AWS KMS CMK per tenant including free-tier tenants | Blueprint mandates one CMK per company (§1.9, A2.5); the cost at free-tier scale is not stated and must not be invented | Business owner + architecture owner | Keep the Blueprint rule; measure key count and cost; any change needs an ADR | R0 PA-23 | Before PA-23 implementation |
| OPEN-R0-05 | Named accountable owners: architecture owner (ADR approvals, §11.11), Compliance Owner ("assigned from R0", §8.6), product owner (§12.4), second Super-Admin for two-person approvals (§2.1) | People and authority | Founders | Name them in `CURRENT_STATE.md` | R0 governance, all ADRs | R0 week 1 |
| OPEN-R0-06 | Retention seed values (Class A/B/C), incl. tenant audit chain 8 years | Legal periods are counsel decisions (§9 p41: "not legal conclusions") | Counsel + Compliance Owner | Use seed values as configuration in R0; confirm before first live tenant | R0 PA-05, PA-23; R2b PA-24 | Before R1 free-tier launch |
| OPEN-R1-01 | Plan catalogue: pack prices, payroll minimum commitment, trial length, free vs paid boundary for leave/attendance features | Pricing and packaging are business decisions (A4.2 numbers are illustrative) | Business owner | Store as plan configuration data | R1 BL-01, BL-11, PA-14 | Before R1 billing contracts freeze |
| OPEN-R1-02 | Entitlement codes for R1 features absent from §2.4 (ticketing core TK-01/02, HR helpdesk HR-24, compliance CL-01/02, analytics, engagement) and whether they are free-tier | Commercial packaging | Product owner | Map to `CORE_HR` unless sold separately | R1 | Before R1 Section 13 |
| OPEN-R1-03 | Counsel-approved DPA language for STANDARD residency (Class A/B ciphertext on CF-R2) | Legal sign-off required by §3.4.1 p25 | Counsel | Approve before first tenant document upload | R1 ES-03, HR-11 | Before R1 launch |
| OPEN-R2a-01 | Statutory seed values (§7.4) and pilot tenant agreements (§8.6) | Statutory values and pilots are compliance/business authority | Compliance Owner, business owner | Pilot agreements signed before R1 ends (§8.6) | R2a PY-* | End of R1 (week 16) |

---

## G. Propagating Risks & Generation Order

**Generation order confirmed:** `R0 → R1 → R2a → R2b → R3 → R4 → R5` [BP] §8.2-8.3 p38-39. No release consumes a later release (machine-verified).

| Category | Risk | Why it propagates | Mitigation in R0 LLD |
|---|---|---|---|
| Early architectural decisions | Identity anchor, tenant-table conventions, outbox envelope, error taxonomy, permission grammar | Every later table, API and event inherits them; changing them later is a multi-module migration | Freeze in R0 Section 20 with ADRs |
| Future-dependent contracts | Workflow graph schema + approver port (18 dependents), storage + `DocumentUploadedEvent` (11), Day-1 hooks | R1–R5 plug in without core migrations only if hooks exist from day one (§6 p31) | Reserve fields/events in R0; design extension points, not R3/R5 internals |
| Migration risks | Partitioning chosen after data exists; adding `tenant_id` to PK later; switching UUID generation | Expensive on populated tables; payroll-window deploy freeze limits windows | Decide partitioning per table family in R0; expand/contract only (§11.6) |
| Cross-plane risks | Control schema co-located today but may split per cell; status cache 2 s / 30 s staleness; webhook mapping on control role | A hidden FK or cross-schema join breaks cell moves | No cross-plane FK or join; reconciliation jobs; kill-switch probe |
| Compatibility risks | `/api/v1` breaking-change rules + 6-month deprecation (§11.1); event schemas versioned, consumers tolerant | R1 clients (web, PWA) and later mobile/bots are generated from OpenAPI | OpenAPI contract tests + event registry in R0 CI |
| Security risks | Tenant-context path omissions (CONF-R0-07), outbox relay RLS (CONF-R0-06), sensitive-read audit gaps, KMS throttling during bulk work | A leak at any path breaks Law 1 for every release | Gate 1 + Gate 13 suites in R0 across HTTP, worker, webhook, replica |
| Payroll risks | TenantTx timeout profile (CONF-R0-05); NUMERIC money (CONF-R0-02); Law 5 period check hook not in R1 leave/attendance | Payroll correctness depends on R1 ledgers obeying Law 5 before payroll exists | Freeze `PeriodStateFacade` contract in R0/R1 as a no-op returning OPEN until R2a |
| AI risks | Vector ACL fields and classification must exist on documents from R0 | Re-classifying documents later requires reprocessing | `classification`, `piiFlags`, `aclRoles` in `DocumentUploadedEvent` from R0 |
| Schedule | R0 is 6 weeks for 14 P0 features incl. KMS hierarchy, workflow runtime and kill-switch SLO | Slip moves the payroll critical path (§8.4) | Vertical slices ordered per D.2; workflow runtime last |

---

## H. R0 Readiness Verdict

```text
R0 LLD READY
```

Basis: 0 Tier-1 blockers; R0 scope (14 features) internally consistent and dependency-closed; every R0 conflict above has a fail-closed temporary decision. Conditions carried into R0 (not blockers to *writing* the LLD, but blockers to *freezing/exit*): OPEN-R0-01 (RPO/RTO) before R0 exit; OPEN-R0-02 (IdP) and OPEN-R0-05 (owners) before R0 contracts are frozen in Section 20.

---

## I. Engineering Generation Order (implementation sequence only; does not change release scope)

| Step | Layer | R0 content |
|---|---|---|
| 1 | Foundation | Monorepo decision (Turborepo vs Nx, R0 §4.1), CI skeleton with PA-28 scans, lint rules (boundaries, `no-tenant-literal`, `PrismaClient` import ban, money-number ban), `feature-matrix.yml` validator, OTel bootstrap (PA-26) |
| 2 | Domain | Tenancy, identity anchor, org structure, permissions, data classes, tenant lifecycle, workflow graph, notification, storage object state machines |
| 3 | Database | Roles + grants → control schema (tenants, routing, capability matrix, entitlements, mappings, storage config) → tenant-plane conventions + RLS template + Gate 1 scanner → outbox/inbox → audit chain → crypto metadata → storage_objects → org → RBAC → workflow → notification tables |
| 4 | Backend | TenantTx + envelope signer/verifier → TenantGuard + kill-switch cache → KMS/crypto service → AuditFacade → outbox relay + BullMQ classes + DLQ → StorageRouter + CF-R2 and S3 adapters + scan pipeline → entitlements/flags → RBAC/ABAC engine → org services → notification engine → workflow runtime |
| 5 | APIs | `/api/v1` conventions, RFC 9457 errors, idempotency store, pagination, ETag; control-plane console APIs; org, RBAC, storage presign, workflow definition, notification template APIs |
| 6 | Frontend | Super-Admin console shell and Tenant Admin setup screens needed to operate R0 features (org, roles, workflow definitions, templates); i18n scaffolding |
| 7 | Integrations | IdP (OIDC + SCIM), AWS KMS, CF-R2, S3 ap-south-1 (WORM), ClamAV, email/push provider |
| 8 | Testing | Gate 1, 2, 3 (entitlement part), 4 (lint part), 10, 12, 13 suites; cross-tenant matrix across HTTP, worker, webhook, replica; kill-switch synthetic probe |
| 9 | Operations | Dashboards, SLO alerts, DLQ alerts, runbooks, DR restore drill plan, deploy freeze calendar |

---

## J. Missing LLD Contract Categories

| Category | Blueprint coverage | Missing (to be produced in LLD, not invented here) |
|---|---|---|
| Domain model | Laws, named tables, state machines for tenant, payroll, storage migration, rule sets, upload pipeline | Aggregates and invariants for org, identity, RBAC, workflow instance, notification |
| Database | Signatures for ~25 tables (outbox, inbox, audit, storage_objects, tenant_storage_configs, tenant_routing, capability_matrix, custom fields, attendance_punches, payroll_runs, payout_attempts, rule sets, loans, retention_policies, import_jobs, inbox_items, channel_identities, tenant_usage_ledger, payroll_certifications, arrears_item) | Full DDL, types, constraints, indexes, partitions for all; every PA-02/03/06/07/09/13 table |
| APIs | Standards §11.1; ~10 named endpoints (`/inbox`, `/inbox/bulk-action`, `/commands/*`, `/leave/requests`) | Full catalogue per release |
| Authorization | RBAC/ABAC named; `@RequireFeature`; step-up for high-risk deep links | Permission keys, roles, scopes, field policies, SoD, delegation |
| State machines | Tenant lifecycle (incomplete, CONF-R0-17), payroll, payout, storage migration, upload, rule set, punch sync answers | Workflow instance, notification delivery, import job, outbox row |
| Events | `TenantStatusChanged`, `DocumentUploadedEvent`, `LeaveApproved` (example), outbox contract | Full catalogue, payload schemas, versions |
| Queues | Classes, retry policy, DLQ, per-tenant caps | Job catalogue, priorities, concurrency numbers [ASSUMPTION until load-tested] |
| Cache | Redis topology, status cache TTLs (2 s / 30 s), storage config TTL 30 s, DEK cache ≤ 5 min | Key catalogue, invalidation for entitlements/permissions |
| Files | Full pipeline, key layout, presign rules, buckets | Size limits, MIME allowlist, quarantine retention |
| Search | FTS + ABAC, GIN rule | Index definitions (R1/R2a) |
| Frontend | Stack, ≤3 clicks, palette, i18n, WCAG 2.2 AA | Route map, permission-aware UI contract |
| Mobile | Offline punch protocol, attestation, encrypted SQLite | SQLite schema, conflict rules (R3 only) |
| Payroll | Extensive (§7, §10) | Out of R0 scope — R2a/R2b |
| AI | Isolation and redaction rules | Gateway contract reserved; design in R3/R5 |
| Observability | SLOs, tags, alerts | Metric names, dashboard list, log schema |
| DR | Targets (proposed), drills, regions | Runbooks; confirmation OPEN-R0-01 |
| Migration | Expand/contract, `migrator` role, rehearsal on anonymised data | Tooling, ordering, rollback per migration |
| Testing | 16 gates, golden datasets, load test definitions | Test IDs, fixtures, tenant isolation matrix per flow |
| Deployment | Deployables, Fargate/Terraform, environments dev/staging/prod, freeze window | Pipeline stages, canary/rollback mechanics (no preview env in BP → [ASSUMPTION] if used) |
| Configuration | Tier-1 versioned effective-dated tenant config; entitlements; flags | L0–L5 hierarchy is not in BP → [LLD-DECISION] to validate before freezing |
| Seed / reference data | Statutory seeds (R2a), capability matrix as data, retention policies as data, rounding rules | Seed lifecycle, versioning, tenant overrides |
| Audit | Chain format, WORM export, sensitive reads, platform security audit (Class C) | Write concurrency, read-path audit, query/redaction, erasure (hash-only chain helps) |

---

```text
STOP.

Awaiting:
Proceed with R0
```

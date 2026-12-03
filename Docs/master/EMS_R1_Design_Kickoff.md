# EMS — R1 Design Kickoff (pre-LLD analysis)

| Field | Value |
|---|---|
| Status | Turn 1 COMPLETE (2026-12-02, CKPT-R1-KO-01). Turn 2 not started |
| Nature | Pre-LLD analysis. **Not** `EMS_LLD_R1_v1.0.md`; allocates no stable IDs; changes no frozen contract |
| Authority | Blueprint v5.1 → FC-R0-v1.0 (FROZEN) → ADR-001..010 (APPROVED) → R0 LLD v1.0 → this file |
| Sequencing | Architecture Owner decision 2026-12-02: R1 LLD design before R0 S00 implementation (S00 START READY; IMPLEMENTATION PAUSED/DEFERRED; COMPLETION GATED) |
| Evidence | Blueprint pp1–51 read as extracted text; §14 pp52–59 parsed by PDF word coordinates. R1 = §8.3 p38 scope = 51 features, all P1, dependencies identical to `TRACEABILITY_MATRIX.md` REQ-R1-001..051 |
| Complexity column | `[ASSUMPTION]` relative design effort S/M/L, for work breakdown only; not an estimate |

> **Turn 1 corrections (recorded at Turn 2, 2026-12-02, CKPT-R1-KO-02; text below kept as written):**
> 1. **Scope error.** GST e-invoice (IRN/QR via GSP) and credit notes are **BL-05 (R2a)**. B2B TDS reconciliation and the TDS-receivable ledger are **BL-06 (R2a)**. The Stripe adapter is **BL-10 (R3)** [BP] §14.2 p53. R1 billing has no GSP adapter, no credit notes, no TDS-receivable handling and no Stripe. The statements below that say otherwise ("GSP adapter (OPEN-R0-03)" on BL-02 and on the billing-gateways row, "TDS receivable handling" on BL-04, "credit notes, receivables/TDS ledger" among the new contracts, and "GSP" among the R1 vendors) are superseded.
> 2. **Wording.** "Approval: R1 LLD approval" in §4 does not mean approved. Every compatible extension is a **CANDIDATE R1 COMPATIBLE EXTENSION — SUBJECT TO R1 DESIGN VALIDATION AND EVENTUAL APPROVAL/FREEZE**. Nothing in R1 is approved or frozen.
> 3. **Geo scope.** Web geolocation punch is **AT-12 (R2a)** and server-side geofence/velocity checks are **AT-14 (R2a)**. In R1, AT-01 stores the Blueprint `attendance_punches` schema but does not capture or evaluate location. Analysis is in `EMS_R1_Design_Kickoff_Turn2.md` §4.

Tag key: `[BP]` Blueprint · `[BP-CONSTRAINT]` law/gate · `[DERIVED]` · `[LLD-DECISION]` · `[OPEN-DECISION]` · `[CONFLICT]`.

## 1. R1 scope [BP] §8.3 p38, §14 pp52–58

| # | Feature ID | Feature | Blueprint evidence | Dependencies [BP] | Cx |
|---|---|---|---|---|---|
| 1 | PA-08 | Notification preferences | §14.1 p52 | PA-07 | S |
| 2 | PA-10 | Integrations config: outbound webhooks, API keys | §14.1 p52; §1.1 p14 | PA-09 | M |
| 3 | PA-11 | Admin monitoring (minimal): DLQ, job failures, tenant health | §14.1 p52; §11.5 p46 | PA-05, PA-26 | S |
| 4 | PA-14 | Control plane: entitlement and quota console | §14.1 p52; §2.4 p21 | PA-13, PA-09 | S |
| 5 | PA-15 | Control plane: billing and usage console | §14.1 p52; §4 pp27-28 | PA-14, BL-01 | M |
| 6 | PA-17 | Onboarding anti-abuse: verified entity, trial limits | §14.1 p52; §2.5 pp21-22 | PA-13 | M |
| 7 | PA-19 | Import/export/migration toolkit, dry-run, rollback | §14.1 p52; §6.6 p33 | PA-03, PA-21 | L |
| 8 | PA-25 | i18n, fiscal year, time zone settings | §14.1 p52; §6.7 p33; §11.11 p47 | PA-03 | M |
| 9 | PA-30 | Noisy-neighbour controls: per-tenant quotas, fair share | §14.1 p53; §5.4 p30 | PA-29 | M |
| 10 | BL-01 | Checkout Rail 1 (UPI AutoPay / e-Mandate) + plan mgmt | §14.2 p53; §4.1, §4.3, §4.5 pp27-28 | PA-13, PA-09 | L |
| 11 | BL-02 | GST invoicing: GSTIN, SAC, place of supply | §14.2 p53; §4.7 p28 | BL-01 | L |
| 12 | BL-04 | Rail 3 invoice/annual prepay + receivables ledger | §14.2 p53; §4.5, §4.7 p28 | BL-02 | M |
| 13 | BL-09 | Dunning and grace engine (rail-aware) | §14.2 p53; §4.6 p28 | BL-01, BL-04 | M |
| 14 | BL-11 | Free-tier enforcement, billable-employee snapshots, anti-abuse | §14.2 p53; §4.1, §4.2 p27; §2.5 | PA-17, HR-01 | M |
| 15 | BL-12 | Billing webhook integrity, daily gateway reconciliation | §14.2 p53; §4.8 p28 | BL-01 | M |
| 16 | ES-01 | ESS dashboard | §14.3 p53 | HR-01, ES-11 | S |
| 17 | ES-02 | Employee profile: view/update permitted data | §14.3 p53; §1.9 p18 | HR-01 | M |
| 18 | ES-03 | My documents: secure upload/download | §14.3 p53; §3.4 pp24-26 | PA-21, HR-01 | M |
| 19 | ES-04 | My requests: timeline, status, comments | §14.3 p53 | TK-01 | S |
| 20 | ES-05 | Request catalog | §14.3 p53 | TK-02 | S |
| 21 | ES-06 | My tasks and acknowledgments | §14.3 p53 | ES-11 | S |
| 22 | ES-08 | Announcements | §14.3 p53; §8.5 rule 4 p39 | PA-07 | S |
| 23 | ES-11 | Unified action inbox: bulk, delegation, OOO, deep links | §14.3 p53; §6.3 p32; A3.2 p11 | PA-06, PA-29 | L |
| 24 | ES-12 | Installable PWA: ESS shell, push | §14.3 p53; §5.1 p29 | ES-01 | M |
| 25 | MG-01 | Team dashboard | §14.4 p54 | HR-01, LV-02 | S |
| 26 | MG-02 | Leave approvals: approve, reject, return, delegate | §14.4 p54; A3.1 p11 | LV-02, ES-11 | S |
| 27 | MG-03 | Request approvals | §14.4 p54 | PA-06, ES-11 | S |
| 28 | MG-05 | Team leave calendar | §14.4 p54 | LV-02 | S |
| 29 | MG-07 | Onboarding tasks: manager checklist | §14.4 p54 | HR-02 | S |
| 30 | HR-01 | Employee master, effective-dated | §14.5 p54; §1.4 p17; §11.11 | PA-03 | L |
| 31 | HR-02 | Onboarding: checklist, tasks, documents | §14.5 p54; A3.3 p11 | HR-01, PA-06, HR-11, CL-02 | M |
| 32 | HR-04 | Leave policy setup | §14.5 p54; §3.1 p23 | HR-01 | M |
| 33 | HR-05 | Leave administration: balances, ledger, corrections | §14.5 p54; §1.4 p16 | LV-01 | M |
| 34 | HR-06 | Leave rollback/cancellation with refund | §14.5 p54; §1.4 p16 | LV-02 | S |
| 35 | HR-07 | Leave timeout escalation | §14.5 p54; §3.3 p24 | LV-02, PA-06 | S |
| 36 | HR-08 | Employee changes (effective-dated) | §14.5 p54 | HR-01 | M |
| 37 | HR-11 | HR documents and letters: templates, merge | §14.5 p54; A3.3 | HR-01, PA-21 | M |
| 38 | HR-12 | Policy acknowledgments (HR view) | §14.5 p54 | CL-02 | S |
| 39 | HR-13 | HR reports + CSV export | §14.5 p54; §1.7 p18 | HR-01, LV-01 | M |
| 40 | HR-17 | Probation confirmation/extension workflow | §14.5 p54; A3.3 | HR-01, HR-11, PA-06 | S |
| 41 | HR-18 | Org chart, reporting lines (read-only, permission-aware) | §14.5 p54; Gate 8 p50 | HR-01, PA-03 | M |
| 42 | HR-22 | Data change requests (bank, address, PAN) | §14.5 p54; §1.6 p18; §1.9 | HR-01, PA-06 | M |
| 43 | HR-24 | HR helpdesk, confidential cases | §14.5 p55 | TK-01 | M |
| 44 | LV-01 | Leave ledger and accrual engine (append-only) | §14.6 p55; §1.3, §1.4 p16 | HR-04, PA-29 | L |
| 45 | LV-02 | Leave requests, approvals, balances | §14.6 p55; A2.3 p10; A3.1 | LV-01, PA-06, ES-11 | L |
| 46 | AT-01 | Basic web attendance: punch, monthly view | §14.7 p55; §6.2 pp31-32; §4.1 | HR-01 | M |
| 47 | AT-02 | Holiday calendars per location | §14.7 p55; §11.11 | PA-03 | S |
| 48 | TK-01 | Universal ticket engine | §14.9 p56; §3.3 | PA-06, PA-07, PA-21 | L |
| 49 | TK-02 | Request categories and forms | §14.9 p56 | TK-01 | M |
| 50 | CL-01 | Policy management: versioning, approval | §14.15 p58 | PA-21 | S |
| 51 | CL-02 | Policy acknowledgment tracking | §14.15 p58 | CL-01 | S |

R1 release constraints [BP]: exit criteria §8.3 p38 — free tier launches; first paid subscription via Rail 1 or Rail 3; import toolkit migrates employees and balances from a competitor export; action inbox 300 ms p95 for 40 items (also §11.5, Gate 8). §8.5 p39 rule 1 (BL-01/02 before any paid pack), rule 4 (AT-01, ES-08, ES-11 in R1). §12.2 rule 5 (free-tier capabilities in R1). §8.6 p39 (pilot agreements signed before R1 ends → OPEN-R2a-01). §8.1 release gate (relevant §13 gates, 7 green SLO days on staging). Recorded decisions: CONF-R1-01 (free-tier directory = HR-01 + HR-18 read views), CONF-R1-02 (no Cmd+K in R1; §5.1 p29 vs PA-27 R2a), CONF-R0-10 (PWA kill-switch path re-verified at R1 exit).

## 2. Per-feature implications (concise)

Codes — Data class: A/B/C [BP] §9.2. Audit: W = write audit, SR = sensitive-read audit [BP] §1.4. "R0" = R0 contract consumed unchanged.

| Feature | R0 consumed | Data / class | Security & audit | API / events / integration | Constraint / decision |
|---|---|---|---|---|---|
| PA-08 | NotificationPreferencePort, `notifications` | prefs, A (contact) | W | new prefs API | critical notices not suppressible `[DERIVED]` §2.2 |
| PA-10 | `control.credential_mappings`, ADR-005 | API key hashes (C), webhook endpoints | W; SSRF-safe egress, HMAC signing `[DERIVED]` §3.2 r3 | new webhooks + API-key APIs; outbound delivery jobs | API keys = verified-credential tenant source (ADR-005) |
| PA-11 | DLQ APIs (R0 §9), OTel | none new | W on replay | reads R0 ops data | — |
| PA-14 | `tenant_entitlements`, `tenant_quotas`, EVT-003 | C | W, SUPER_ADMIN | operator APIs | changes audited [BP] §2.4 |
| PA-15 | control plane, ADR-002 allowlist | C | W, operator | operator read APIs | needs BL-01 |
| PA-17 | `tenants.verified_entity_*`, TL-01 | tenant PAN/GSTIN/domain | W | IdP/verification adapter | one free tier per entity; rate limits per instrument, domain, IP [BP] §2.5 |
| PA-19 | `imports`/`exports` queues, storage, JobEnvelope | A/B by import kind | W per batch | new import/export APIs + jobs | dry-run, row report, idempotent batches, rollback by batch id [BP] §6.6; R1 kinds limited to R1 data (employees, leave balances, holidays) `[DERIVED]` |
| PA-25 | ConfigFacade (PROVISIONAL), `legal_entities`, `locations` | config | W | config APIs | fiscal year per legal entity; TZ per location; en + hi [BP] §6.7 |
| PA-30 | queues, `api_rate_tier`, rate limiter | — | — | EnqueueService options | per-tenant caps for payroll/exports/imports [BP] §5.4 |
| BL-01 | TL-01, TL-03..06, `webhook_mappings`, ADR-005 | C, money NUMERIC | W | IBillingGateway (Razorpay); new billing events | prices/plans OPEN-R1-01; RBI limits from gateway config, never hard-coded [BP] §4.5 |
| BL-02 | money contract (CONF-R0-02) | C | W | GSP adapter (OPEN-R0-03) | GST rate + e-invoice threshold are configuration [BP] §4.7 |
| BL-04 | money contract | C receivables ledger (append-only) | W | invoice APIs | TDS receivable handling [BP] §4.7 |
| BL-09 | TL-03..06, PayrollRunStateFacade | C | W | billing jobs | grace 7 d, ≤ 2 extensions with Super-Admin approval (two-person: OPEN-R0-07) [BP] §4.6 |
| BL-11 | QuotaService `max_active_employees`, HR-01 | C snapshots | W | nightly job | billable rule [BP] §4.2; over-cap = RESTRICTED-style writes [BP] §2.5 |
| BL-12 | `webhook_mappings`, inbox dedupe | C | signature first | webhook ingest + recon job | unique event_id, out-of-order by version [BP] §4.8 |
| ES-01 | inbox projection | — | — | dashboard read API | — |
| ES-02 | IdentityFacade, `person_pii`, CryptoFacade | A | W + SR | profile APIs | field-level permitted set `[LLD-DECISION]` |
| ES-03 | StorageFacade, upload pipeline, EVT-019..021 | A objects | W + SR | upload purposes (seed add) | OPEN-R1-03 before first tenant upload |
| ES-04 / ES-05 | ticket engine | A (tickets) | W | ticket read APIs | — |
| ES-06 | workflow tasks, inbox | — | W | ack APIs | — |
| ES-08 | NotificationFacade | — | W | announcement APIs + events | free-tier promise |
| ES-11 | EVT-015..017, `delegations`, ADR-005 deep links | inbox_items read model | W per item; deep link single-use 24 h, step-up for high risk [BP] §6.3 | GET /api/v1/inbox, POST /api/v1/inbox/bulk-action [BP] | 300 ms p95 / 40 items |
| ES-12 | `push_subscriptions`, WebPushPort | — | — | PWA shell | kill-switch PWA path (CONF-R0-10) |
| MG-01/02/03/05/07 | AuthorizationFacade scope `REPORTS`, workflow | reads | W on decisions | approval APIs via workflow | approver re-resolution [BP] §3.3 |
| HR-01 | `persons`, ADR-006, `custom_fields`, OrgFacade | A (PII in `person_pii`) | W + SR | employee APIs; employee events | effective-dated [BP] §11.11; implements ReportingLinePort |
| HR-02 / MG-07 | WorkflowFacade, storage | A docs | W | onboarding APIs | — |
| HR-04 | ConfigFacade (PROVISIONAL) | policy config, versioned | W | policy APIs | Tier 1 versioned, effective-dated config [BP] §3.1 |
| HR-05 / HR-06 | ledger rules, PeriodStateFacade | B (leave ledger) | W | correction APIs | compensating rows only [BP] §1.4 |
| HR-07 | workflow timers | — | W (escalation auditable) | — | [BP] §3.3 |
| HR-08 | HR-01 | A | W | change APIs | effective-dated |
| HR-11 / HR-17 | storage, doc-worker, notifications | A objects | W | template/merge jobs; e-sign optional (OPEN-R0-03) | OPEN-R1-03 |
| HR-12 / CL-01 / CL-02 | storage, workflow | A acks | W | policy + ack APIs | — |
| HR-13 | `exports` queue, `DATA_EXPORT` capability, replica | A in CSV | W + SR on export | export jobs | > 50 ms CPU → worker [BP] §1.7 |
| HR-18 | ReportingLinePort, OrgFacade | A (names) | ABAC filter | keyset pagination | Gate 8 |
| HR-22 | `person_pii`, workflow | A (bank, PAN) | W + SR, proof upload | change-request APIs | bank change → payout hold flag is R2a scope [BP] §1.6 |
| HR-24 / TK-01 / TK-02 | workflow, notifications, storage, custom_fields (`tickets`) | A (tickets) | W; confidential visibility | ticket APIs + events | see watch item W-2 |
| LV-01 | ledger rules, leave balance `NUMERIC(10,4)` rule (FC constraint 4), PeriodStateFacade | B | W | accrual jobs | partitioning-vs-uniqueness ADR deferred to R1 (CONF-R0-13) |
| LV-02 | workflow, inbox, PeriodStateFacade | B | W | `POST /api/v1/leave/requests` [BP] A2.3; leave events | Law 5 mutation routing from R1 (FC constraint 11) |
| AT-01 | PeriodStateFacade, capability matrix | A punches | W | punch + monthly view APIs | Blueprint `attendance_punches` schema [BP] §6.2; see W-1 |
| AT-02 | OrgFacade locations, config | config | W | holiday APIs | per-state calendars [BP] §11.11 |

## 3. R0 → R1 dependency map

Classes: 1 REUSE UNCHANGED · 2 COMPATIBLE EXTENSION · 3 NEW R1 CAPABILITY · 4 POTENTIAL FROZEN-CONTRACT CONFLICT · 5 OPEN DECISION · 6 IMPLEMENTATION-TIME DECISION.

| R1 area | R0 dependency | Class | Contract impact | Decision / gate |
|---|---|---|---|---|
| Tenant isolation, RLS | `tenant_isolation` policy, ENABLE+FORCE, composite FKs, CI gate (ADR-002) | 1 | new `app` tables follow the template | Gate 1 |
| Tenant context | JWT tid, JobEnvelope, webhook + credential mappings (ADR-005) | 1 | API keys (PA-10), deep links (ES-11), billing webhooks use existing sources | — |
| TenantTx | ≤ 5 s, no I/O in tx (ADR-001) | 1 | accrual, import, snapshot jobs chunked | — |
| AuthN | IdentityProviderPort (ADR-009), user accounts | 1 | HR-01 invites via existing identity APIs | OPEN-R0-02 vendor (impl-time, S07) → 6 |
| AuthZ / RBAC-ABAC | permission grammar, roles, scopes incl. `REPORTS` | 2 | new R1 permission keys (additive per §19); ReportingLinePort filled by HR-01 | W-2 confidential cases |
| KMS / encryption | CryptoFacade, `person_pii.field_key` (regex allows pan, aadhaar, uan, bank_account, passport) | 1 | new PII = rows, no DDL (§19) | — |
| Audit | AuditFacade, sensitive-read audit (ADR-007) | 1 | — | — |
| DB conventions | tenant-leading indexes, UUIDv7, `custom_fields` + `schema_version`, money NUMERIC (CONF-R0-02) | 1 | employees, leave_requests, tickets already in `custom_field_definitions.entity` CHECK | — |
| Extensions / DB-000 | `btree_gist` only | 2 | PostGIS needed for `attendance_punches.geo_point geography(Point,4326)` [BP] §6.2 | W-1 |
| Ledgers / partitioning | append-only rule; CONF-R0-13 | 3 | leave ledger, punches: partitioning-vs-uniqueness ADR (deferred to R1 in ADR-INDEX) | new R1 ADR |
| Migrations | expand/contract, `migrator`, direct connection | 1 | R1 migrations additive | ADR-003 mode → 6 |
| API versioning / errors / pagination | `/api/v1`, RFC 9457, cursor ≤ 200, ETag, Idempotency-Key (§7) | 1 | new error codes additive; codes never repurposed | — |
| SCIM paging | CONF-R0-20 PROVISIONAL | 1 (not touched by R1) | none | CONF-R0-20 before S07 |
| Outbox / events | OutboxFacade, InboxFacade, event registry v1, ADR-004 | 2 | new R1 event types registered (additive) | — |
| BullMQ | queue classes, retry, DLQ | 1 | `billing`, `imports`, `exports`, `notifications`, `documents` already exist | — |
| Noisy neighbour | EnqueueService, rate limiter, `api_rate_tier` | 2 | per-tenant concurrency caps may need additive `opts` field | 6 (BullMQ mechanism) |
| Idempotency / concurrency | idempotency store §8.3, ETag | 1 | inbox bulk action per-item idempotency | — |
| Transactions / Law 5 | PeriodStateFacade (no-op until R2a), FC constraint 11 | 1 | every R1 leave/attendance mutation calls it | — |
| Cache | Redis key conventions, entitlement bitmap, TenantGuard | 1 | R1 caches use `t:{tenantId}:…` | — |
| Configuration hierarchy | ConfigFacade, `config_values`, L0–L5 (PROVISIONAL) | 5 | PA-08, PA-25, HR-04, AT-02 consume it; their config contracts cannot freeze before it | Architecture Owner, before R1 freeze (and before R0 S06) |
| Notifications | NotificationFacade, templates, EmailPort, WebPushPort | 1 | new template keys (seed, additive) | email/push vendor OPEN-R0-03 → 6 |
| Workflow | WorkflowFacade, ApproverResolverPort, timers, delegations | 1 | R1 supplies approver resolution data | — |
| Files / documents | StorageFacade, upload pipeline, `ref.upload_purposes` | 2 | new upload purposes (seed, additive) | OPEN-R1-03 DPA before first tenant upload |
| Control plane / lifecycle | TL-01, TL-03..06 defined for R1 billing; capability matrix v1 | 1 | billing engine drives existing transitions; no new capability needed | grace extension two-person: OPEN-R0-07 |
| Entitlements / quotas | `@RequireFeature`, bitmap, QuotaService, module codes | 1 / 5 | R1 features outside §2.4 codes | OPEN-R1-02 |
| Billing data | none in R0 (control-plane allowlist, ADR-002) | 3 | new control-plane Class C tables, added to the allowlist per ADR-002 | OPEN-R1-01 prices/plans |
| Billing gateways | webhook mappings | 3 | IBillingGateway, Razorpay adapter, GSP adapter | OPEN-R0-03 GSP → 6 |
| Observability | OTel, SLO dashboards, DLQ alerts | 1 | new SLIs: inbox 300 ms p95, billing webhook 30 s p95 [BP] §11.5 | backend vendor OPEN-R0-03 → 6 |
| Resilience / DR | §14.3–14.4 | 1 | — | OPEN-R0-01 RPO/RTO (R0 exit) |
| CI/CD | gates 1, 3, 5, 8, 9, 10, 12, 13 | 1 | Gate 3 (entitlement/metering), Gate 8 (inbox) become active for R1 | — |
| Frontend | generated clients, Zod, R0 admin shell | 3 | R1 is the first full web app + PWA [BP] §5.1 (React 19, TanStack Query, Zustand, shadcn/ui; i18n en/hi; WCAG 2.2 AA) | Cmd+K excluded (CONF-R1-02) |
| Retention | `ref.retention_policies` seeds | 5 | values pending | OPEN-R0-06 before first live tenant / R1 free-tier launch |

## 4. Frozen-contract impact

### Reuse unchanged (FC-R0-v1.0)

tenantTx; tenant-context sources; RLS template and roles; JobEnvelope v1; OutboxFacade/InboxFacade; AuditFacade; CryptoFacade; IdentityFacade (`createPerson`, `getPerson`, `updatePersonPii`); AuthorizationFacade; OrgFacade; StorageFacade; NotificationFacade; WorkflowFacade + WorkflowActionRegistry; ControlPlaneFacade; EntitlementFacade; QuotaService; PeriodStateFacade; PayrollRunStateFacade; R0 events EVT-001..022; queue classes and retry policy; API standards and error taxonomy; capability matrix v1; TL-01..06; `person_pii`; `custom_field_definitions`; `delegations`; `push_subscriptions`; `idempotency_keys`.

### Compatible extensions (additive; inside §19 rules; snapshot in R1 Section 20)

| Item | Contract type | Stable ID | Producer → consumer | Mechanism | Approval |
|---|---|---|---|---|---|
| R1 permission keys + role grants | permissions seed | `ref.permissions` (FC) | authz → all R1 modules | additive keys; never rename | R1 LLD approval |
| New event types | event registry | `ref.event_registry` (FC) | R1 modules → inbox, billing, notifications | new `event_type` v1 rows | R1 LLD approval |
| Upload purposes | seed | `ref.upload_purposes` (FC) | storage → ES-03, HR-11, CL-01, TK-01 | additive seed rows | R1 LLD approval |
| Notification template keys | seed | `ref.notification_templates` (FC) | notification → R1 modules | additive | R1 LLD approval |
| PII field keys | data | `app.person_pii.field_key` (FC) | identity → HR-01, ES-02, HR-22 | rows only, regex already permits | none beyond R1 LLD |
| Control-plane billing tables | DB | ADR-002 allowlist | billing → PA-15, BL-* | explicit allowlist entries, no `app_rw` grants | R1 LLD approval (within ADR-002) |
| ReportingLinePort / ApproverResolverPort implementations | facade ports | R0 §20 ports | HR-01 → authz, workflow | implement existing port signatures | R1 LLD approval |
| EnqueueService per-tenant concurrency option | facade | R0 §20 | eventing → PA-30 | optional new `opts` field only | R1 LLD; ADR only if signature semantics change |
| PostGIS extension (W-1) | DB-000 | LLD-R0-DB-000 | migrator → AT-01 | additive `CREATE EXTENSION` migration | R1 LLD decision; ADR if extension policy is deemed material |

### New R1 contracts (to be designed and frozen by the R1 LLD)

Employee master and effective-dated employment (HR-01/HR-08); leave policy, ledger, requests, balances (HR-04/05/06, LV-01/02); `attendance_punches` + monthly view (AT-01) per [BP] §6.2; holiday calendars (AT-02); `inbox_items` read model and inbox APIs (ES-11) per [BP] §6.3; ticket engine and request catalog (TK-01/02, HR-24); policies and acknowledgments (CL-01/02, HR-12); document templates and letters (HR-11); onboarding/probation (HR-02, HR-17, MG-07); data change requests (HR-22); announcements (ES-08); notification preferences (PA-08); API keys and outbound webhooks (PA-10); `import_jobs` per [BP] §6.6 (PA-19); `custom_field_values` projection [BP] §3.3; billing: plans, subscriptions, invoices, credit notes, receivables/TDS ledger, billable-employee snapshots, gateway events (BL-*), IBillingGateway port [BP] §4.5; R1 operator consoles (PA-11, PA-14, PA-15); new R1 ADR for leave-ledger and punch partitioning vs uniqueness (CONF-R0-13).

### Potential frozen-contract conflicts

**None confirmed.** No R1 feature requires renaming, removing or changing the semantics of an FC-R0-v1.0 contract. Watch items for Turn 2:

| ID (working, not stable) | Item | Risk | Resolution path |
|---|---|---|---|
| W-1 | `attendance_punches.geo_point geography(Point,4326)` [BP] §6.2 needs PostGIS; R0 DB-000 installs only `btree_gist` | Additive change to a frozen object | Additive extension migration (compatible) or a different nullable representation — decide in R1 LLD; if neither fits, raise CONF-R1-03 |
| W-2 | HR-24 confidential cases need visibility narrower than the frozen scope enum (TENANT, LEGAL_ENTITY, ORG_UNIT, LOCATION, COST_CENTRE, SELF, REPORTS) | A new scope value would change the frozen grammar | Prefer resource-level case membership inside the ticket module (no grammar change); a new scope value needs an ADR |
| W-3 | Configuration hierarchy is PROVISIONAL and not frozen, yet R1 config contracts sit on it | R1 freeze would rest on an unfrozen base | Architecture Owner decides the hierarchy before the R1 freeze; R1 design may proceed on the provisional model |

## 5. Open and implementation-time decisions touching R1

OPEN (people): OPEN-R1-01, OPEN-R1-02, OPEN-R1-03 (DPA, before first tenant document upload — not "first live tenant"), OPEN-R0-06, OPEN-R0-07 (grace extensions, SECURITY_LOCK two-person), OPEN-R2a-01 (pilot agreements by end of R1).
Implementation-time: OPEN-R0-02 IdP vendor (before S07); OPEN-R0-03 vendors (GSP, e-sign, email/push, secret store, observability); ADR-003 spike result; BullMQ per-tenant concurrency mechanism; rate-limit tuning by load test [BP] §11.2.
PROVISIONAL (Architecture Owner): configuration hierarchy; CONF-R0-20 (no R1 impact).

## 6. Turn 2 input

Turn 2 — R1 Domain & LLD Work-Breakdown Analysis: domains and ownership for the 51 features, resolution path for W-1..W-3, the R1 ADR list, and the R1 LLD section plan. It allocates stable IDs only from the registry next-free values (REQ-R1-052, LLD-R1-*-001, CONF-R1-03, OPEN-R1-04, ERRATA-R1-01, BLK-R1-01).

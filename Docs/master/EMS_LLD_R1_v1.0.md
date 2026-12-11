# EMS — Release R1 Low-Level Design (v1.0)

> Core HR, leave, basic attendance, tickets, billing and free tier. Generated under `Docs/prompts/LLD_MASTER_PROMPT.md` from `Docs/EMS_Master_Blueprint_v5.1.pdf` (read-only). It consumes the frozen R0 baseline `FC-R0-v1.0` (`Docs/master/EMS_LLD_R0_v1.0.md` §20) unchanged. Design inputs: `EMS_R1_Design_Kickoff.md` (Turn 1, with its corrections header), `EMS_R1_Design_Kickoff_Turn2.md` (Turn 2, with the pre-generation gate corrections of 2026-12-02), and the decision register in `Docs/architecture/CURRENT_STATE.md`.
>
> Epistemic tags: `[BP]` Blueprint text · `[BP-CONSTRAINT]` Blueprint law/gate · `[DERIVED]` logically follows from Blueprint · `[LLD-DECISION]` Blueprint silent · `[LLD-DECISION — TEMPORARY]` pending validation · `[ASSUMPTION]` engineering planning value · `[OPEN-DECISION]` human authority needed · `[CONFLICT]` sources contradict. Tags are applied at logical units, not on every line.
>
> **Governance status of this document (updated 2026-12-02):** **APPROVED and FROZEN** by the Architecture Owner (2026-12-02) — see §1 Approval status. Historical wording below ("DRAFT", "PROPOSED", "FROZEN-PENDING-APPROVAL") describes the state before that approval event. Previous status: DRAFT — R1 DESIGN IN PROGRESS, **NOT APPROVED, NOT FROZEN**. Nothing in this document is an approved R1 architecture, an approved R1 contract or a frozen R1 contract until the Architecture Owner approves it. ADRs below are PROPOSED. R0 (`FC-R0-v1.0`) stays APPROVED and FROZEN; no R0 table, API, event, queue, permission, facade signature or state machine is changed here.

---

# 1. Document Control

| Field | Value |
|---|---|
| Document | `Docs/master/EMS_LLD_R1_v1.0.md` |
| Release | R1 — weeks 7–16 — Core HR, leave, basic attendance, tickets, billing and free tier [BP] §8.2, §8.3 p38 |
| Version | 1.0 — APPROVED / FROZEN 2026-12-02 (metadata synced 2026-12-10; was "1.0 (draft)") |
| Status | **APPROVED** — R1 design approved by the Architecture Owner (2026-12-02); snapshot **FC-R1-v1.0 FROZEN** with its provisional portions (§20). Implementation: BLOCKED until the R0 release gate (BLK-R1-01) |
| Blueprint | EMS Master Blueprint v5.1 (59 pages), canonical, unmodified |
| Prerequisite releases | R0 — APPROVED 2026-12-01, baseline `FC-R0-v1.0` FROZEN. R0 implementation is intentionally paused (Architecture Owner sequencing decision 2026-12-02: R1 LLD design before R0 S00 implementation). R1 *implementation* starts only after the R0 release gate passes [BP] §8.1 |
| Frozen contract references | Consumes `FC-R0-v1.0` (R0 LLD §20, `Docs/contracts/FROZEN_CONTRACTS.md`) unchanged. Emits snapshot `FC-R1-v1.0` in Section 20 as FROZEN-PENDING-APPROVAL |
| Governance | Architecture / Product / Engineering Owner: Abhishek Sharma. ADRs in this document are PROPOSED until the Architecture Owner approves them. AI agents are execution actors only |
| Last updated | 2026-12-02 |
| Approval status | **APPROVED — Architecture Owner approval event, 2026-12-02**: R1 LLD v1.0 incl. R1-P3-PATCH-01..04; LLD-R1-ADR-001..005 (ADR-004 implementation-gated by the AD-01 spike before SLC-R1-07); FC-R1-v1.0 FROZEN; CONFIG-HIERARCHY (R0 §6.6 L0–L5 and precedence USER → ORG_UNIT ancestors → LOCATION → LEGAL_ENTITY → TENANT → L1 → L0, L1 ceiling) APPROVED as written. Remain provisional/OPEN: OPEN-R1-07, OPEN-R1-08, OPEN-R1-02, OPEN-R1-04, OPEN-R0-06 and the provisional portions listed in §20. Before approval: NOT APPROVED. Approval required: Sections 1–20 complete, Section 18 review with no open CRITICAL/HIGH finding, Architecture Owner approval of LLD-R1-ADR-001..005, and a decision on the configuration hierarchy (CONFIG-HIERARCHY, R0 §6.6, PROVISIONAL) |
| Generation status | Part 1 (Sections 1–7) COMPLETE — CKPT-R1-P1; Part 2 (Sections 8–14) COMPLETE — CKPT-R1-P2; Part 3 (Sections 15–20) COMPLETE — CKPT-R1-P3; correction pass R1-P3-PATCH-04 + consistency cleanup — CKPT-R1-P4. LLD COMPLETE — DRAFT, awaiting approval. Split per master prompt "Output Limit Split": Part 1 (Sections 1–7) → checkpoint CKPT-R1-P1; Part 2 (Sections 8–14) → CKPT-R1-P2; Part 3 (Sections 15–20) → CKPT-R1-P3 |

---

# 2. Purpose & Release Scope

R1 delivers the first sellable product: the employee master and org chart, leave with an append-only ledger, basic web attendance with holiday calendars, a universal ticket engine with an HR helpdesk, policies and letters, announcements, the unified action inbox, an installable PWA, the import/export toolkit, outbound webhooks and API keys, and the commercial layer — free tier, self-signup with anti-abuse, Rail 1 and Rail 3 billing with GST invoices, dunning and gateway reconciliation [BP] §8.3 p38, A4.4 p13.

## 2.1 In Scope

Exactly the Feature IDs tagged R1 in §14 [BP] §8.1 p38 ("scope is exactly the rows tagged"), §8.3 p38. Verified twice against §14 by PDF word coordinates (2026-12-02): 51 features. `REQ-R1-001..051` were allocated at Phase 0 (`Docs/traceability/TRACEABILITY_MATRIX.md`).

| Feature ID | Feature [BP] §14 | P | Depends on [BP] §14 | REQ | Module (§5) |
|---|---|---|---|---|---|
| PA-08 | Notification preferences | P1 | PA-07 | REQ-R1-001 | notification (R0 ext.) |
| PA-10 | Integrations configuration: outbound webhooks, API keys | P1 | PA-09 | REQ-R1-002 | integrations |
| PA-11 | Admin monitoring (minimal): DLQ, job failures, tenant health | P1 | PA-05, PA-26 | REQ-R1-003 | control-plane (R0 ext.) |
| PA-14 | Control plane: entitlement and quota console | P1 | PA-13, PA-09 | REQ-R1-004 | control-plane (R0 ext.) + web |
| PA-15 | Control plane: billing and usage console | P1 | PA-14, BL-01 | REQ-R1-005 | billing + web |
| PA-17 | Tenant onboarding anti-abuse: verified entity, trial limits | P1 | PA-13 | REQ-R1-006 | billing (signup) |
| PA-19 | Import, export and migration toolkit with dry-run and rollback | P1 | PA-03, PA-21 | REQ-R1-007 | data-io |
| PA-25 | Internationalization, fiscal-year and time-zone settings | P1 | PA-03 | REQ-R1-008 | config (R0 ext.) + web |
| PA-30 | Noisy-neighbour controls: per-tenant quotas, fair-share scheduling | P1 | PA-29 | REQ-R1-009 | eventing (R0 ext.) |
| BL-01 | Subscription checkout (Rail 1: UPI AutoPay or e-Mandate) and plan management | P1 | PA-13, PA-09 | REQ-R1-010 | billing |
| BL-02 | Invoicing with GST: GSTIN capture, SAC, place of supply | P1 | BL-01 | REQ-R1-011 | billing |
| BL-04 | Invoice and annual-prepay rail (Rail 3) with receivables ledger | P1 | BL-02 | REQ-R1-012 | billing |
| BL-09 | Dunning and grace engine (rail-aware) | P1 | BL-01, BL-04 | REQ-R1-013 | billing |
| BL-11 | Free-tier enforcement, billable-employee snapshots, anti-abuse | P1 | PA-17, HR-01 | REQ-R1-014 | billing + core-hr |
| BL-12 | Billing webhook integrity and daily gateway reconciliation | P1 | BL-01 | REQ-R1-015 | billing |
| ES-01 | Employee self-service dashboard | P1 | HR-01, ES-11 | REQ-R1-016 | inbox (BFF) |
| ES-02 | Employee profile: view and update permitted data | P1 | HR-01 | REQ-R1-017 | core-hr |
| ES-03 | My documents: secure upload and download | P1 | PA-21, HR-01 | REQ-R1-018 | hr-documents |
| ES-04 | My requests: timeline, status, comments | P1 | TK-01 | REQ-R1-019 | tickets + inbox (request index) |
| ES-05 | Request catalog: unified request creation | P1 | TK-02 | REQ-R1-020 | tickets |
| ES-06 | My tasks and acknowledgments | P1 | ES-11 | REQ-R1-021 | inbox |
| ES-08 | Announcements: targeted company communications | P1 | PA-07 | REQ-R1-022 | comms |
| ES-11 | Unified action inbox: bulk approve, delegation, out-of-office, deep-link approvals | P1 | PA-06, PA-29 | REQ-R1-023 | inbox |
| ES-12 | Installable PWA: ESS shell and push notifications | P1 | ES-01 | REQ-R1-024 | web |
| MG-01 | Team dashboard: headcount, availability, status | P1 | HR-01, LV-02 | REQ-R1-025 | core-hr (BFF) |
| MG-02 | Leave approvals: approve, reject, return, delegate | P1 | LV-02, ES-11 | REQ-R1-026 | leave |
| MG-03 | Request approvals: assets, software, reimbursement, other | P1 | PA-06, ES-11 | REQ-R1-027 | tickets |
| MG-05 | Team leave calendar | P1 | LV-02 | REQ-R1-028 | leave |
| MG-07 | Onboarding tasks: manager checklist and progress | P1 | HR-02 | REQ-R1-029 | core-hr |
| HR-01 | Employee master: effective-dated employment information and history | P1 | PA-03 | REQ-R1-030 | core-hr |
| HR-02 | Onboarding: checklist, tasks, documents, progress | P1 | HR-01, PA-06, HR-11, CL-02 | REQ-R1-031 | core-hr |
| HR-04 | Leave policy setup: types, eligibility, accrual, carry-forward, caps | P1 | HR-01 | REQ-R1-032 | leave |
| HR-05 | Leave administration: balances, ledger, corrections | P1 | LV-01 | REQ-R1-033 | leave |
| HR-06 | Leave rollback and cancellation with balance refund | P1 | LV-02 | REQ-R1-034 | leave |
| HR-07 | Leave timeout rules: escalation | P1 | LV-02, PA-06 | REQ-R1-035 | leave |
| HR-08 | Employee changes: transfer, manager, location, title (effective-dated) | P1 | HR-01 | REQ-R1-036 | core-hr |
| HR-11 | HR documents and letters: templates and merge (offer, appointment, confirmation) | P1 | HR-01, PA-21 | REQ-R1-037 | hr-documents |
| HR-12 | Policy acknowledgments: publication and tracking (HR view) | P1 | CL-02 | REQ-R1-038 | policy |
| HR-13 | HR reports: headcount, joiners and leavers, leave balances, CSV export | P1 | HR-01, LV-01 | REQ-R1-039 | data-io |
| HR-17 | Probation confirmation and extension workflow | P1 | HR-01, HR-11, PA-06 | REQ-R1-040 | core-hr |
| HR-18 | Org chart and reporting lines (read-only, permission-aware) | P1 | HR-01, PA-03 | REQ-R1-041 | core-hr |
| HR-22 | Data change requests (bank, address, PAN) with proof and approval | P1 | HR-01, PA-06 | REQ-R1-042 | core-hr |
| HR-24 | HR helpdesk and confidential cases (restricted visibility) | P1 | TK-01 | REQ-R1-043 | tickets |
| LV-01 | Leave ledger and accrual engine (append-only) | P1 | HR-04, PA-29 | REQ-R1-044 | leave |
| LV-02 | Leave requests, approvals and balance views | P1 | LV-01, PA-06, ES-11 | REQ-R1-045 | leave |
| AT-01 | Basic web attendance: punch and monthly view | P1 | HR-01 | REQ-R1-046 | attendance |
| AT-02 | Holiday calendars per location with optional and restricted holidays | P1 | PA-03 | REQ-R1-047 | attendance |
| TK-01 | Universal ticket engine | P1 | PA-06, PA-07, PA-21 | REQ-R1-048 | tickets |
| TK-02 | Generic request categories and forms (catalog backend) | P1 | TK-01 | REQ-R1-049 | tickets |
| CL-01 | Policy management: versioning and approval | P1 | PA-21 | REQ-R1-050 | policy |
| CL-02 | Policy acknowledgment tracking and reporting | P1 | CL-01 | REQ-R1-051 | policy |

Every dependency is an R0 feature or an R1 feature (closed set, verified 2026-12-02). No R1 feature depends on an R2a+ feature.

**R1 exit criteria [BP] §8.3 p38:** free tier launches; first paid subscription collected through Rail 1 or Rail 3; import toolkit migrates employees and balances from a competitor export; action inbox answers in 300 ms p95 for 40 pending items. Plus the release gate of §8.1: relevant §13 gates pass, SLO dashboard green for 7 consecutive days on `staging`, R0 defects above severity 2 closed.

**Release rules that bind R1 [BP] §8.5 p39:** rule 1 — billing checkout (BL-01, BL-02) ships before any paid pack; rule 4 — free-tier promises (AT-01, ES-08, ES-11) ship in R1.

## 2.2 Out of Scope

Every other §14 row. Items R1 touches only through a contract or a forward hook:

| Deferred item | Feature / release | R1 provides only |
|---|---|---|
| Rail 2 Razorpay Virtual Accounts | BL-03, R2a | `IBillingGateway` method set and `payments.rail` value `RAIL2` reserved in the CHECK; Rail 1 over-limit fallback goes to Rail 3 in R1 `[DERIVED]` §4.5 |
| GST e-invoice (IRN/QR via GSP), credit notes | BL-05, R2a | `invoices.e_invoice_irn` / `e_invoice_qr` nullable columns; `invoices.kind` CHECK carries only `INVOICE` in R1 (CHECK expansion adds `CREDIT_NOTE` in R2a). R1 plan-change rules need no credit note (§5, billing) |
| B2B TDS receivable and certificate matching | BL-06, R2a | `receivables_ledger.entry_kind` designed for additive `TDS_*` kinds; no TDS logic |
| Metering pipeline `tenant_usage_ledger`, metered overages | BL-07/08, R2b | Nothing beyond R0 quota counters |
| Stripe gateway (global) | BL-10, R3 | `IBillingGateway` abstraction only |
| Web/PWA geolocation punch | AT-12, R2a | `attendance_punches.geo_point ext.geography(Point,4326) NULL` column (LLD-R1-ADR-004) |
| Geofence, velocity / impossible-travel checks | AT-14, R2a | Columns `geo_accuracy_m`, `is_mock_location`, `quarantine_reason` |
| Offline mobile punch, biometric devices | AT-11 (R3), MOBILE_BIOMETRIC | `device_id`, `device_seq`, `attestation_verdict`, `liveness_score` columns, nullable, no FK until R3 `devices` |
| Attendance regularization, team attendance review | MG-04 (R2a) | `attendance_days` is derived and recomputable; compensating-entry model documented |
| Shifts and rostering | R2a | `attendance_punches.shift_id` nullable without FK; `shift_date` = local calendar date in R1 |
| Payroll periods, arrears items | PY-* (R2a) | Every leave and attendance mutation calls `PeriodStateFacade.stateFor` (R0 contract) and routes non-OPEN periods through the new `ArrearsRoutingPort` (R1 contract, R2a implementation) |
| Asset-lite | AM-01..03, R2a | Request categories may be named "asset request"; no asset records |
| Cmd+K palette | PA-27, R2a (CONF-R1-02) | Nothing |
| HR-21 | R2a (CONF-R1-01) | Nothing |
| JIT break-glass support access | PA-16, R2b | Nothing; platform staff still have no tenant-data access |
| Offboarding, archive, crypto-shred, DPDP erasure | PA-24, R2b | Ledgers keep `person_id` only; identifiers stay in `person_pii` |
| Customer plugins | PA-18, R2b | Nothing |
| Native mobile app | R3 | PWA only |
| Bots / WhatsApp / AI | R5 | Nothing |

## 2.3 Prerequisites

| Prerequisite | Verified against | Result |
|---|---|---|
| R0 LLD approved, `FC-R0-v1.0` frozen | `CURRENT_STATE.md`, `FROZEN_CONTRACTS.md`, R0 LLD §1 | APPROVED 2026-12-01; FROZEN |
| R0 contracts R1 consumes | R0 LLD §20 | All present: TenantTx, RLS template, roles, `persons`/`person_pii`, `custom_field_definitions`, workflow runtime and `delegations`, notification send contract and `push_subscriptions`, storage pipeline, entitlement bitmap and `QuotaService`, capability matrix and `TenantGuard`, outbox/inbox, `control.credential_mappings` (`API_KEY`, `DEEP_LINK_KEY` kinds already in its CHECK), `control.webhook_mappings` (`razorpay` already in its CHECK), `control.approval_requests` (`GRACE_EXTENSION` already in its CHECK) |
| R0 forward hooks | R0 LLD §2.4, §19 | `custom_fields` convention; `PeriodStateFacade` (OPEN until R2a); `PayrollRunStateFacade` (false until R2a); `ApproverResolverPort`, `AvailabilityPort`, `ReportingLinePort`, `NotificationPreferencePort` — R1 supplies implementations |
| R0 implementation | `NEXT_ACTIONS.md` | Paused by sequencing decision (not a blocker). R1 implementation entry gate = R0 release gate passed |
| Release dependencies | §14 matrix | Closed set (R0 + R1) |
| Open decisions that gate R1 | Section 16.3 | None blocks LLD generation; they gate the R1 freeze, a slice, production use or R1 exit (listed per slice in Section 17) |

## 2.4 Cross-Release Contracts

Interfaces later releases depend on (frozen in `FC-R1-v1.0` at approval):

| Contract | Consumer releases | Why it must be stable |
|---|---|---|
| `employees` / `employment_records` (effective-dated, `person_id` anchor) and `CoreHrFacade` | R2a payroll, R2b exit, R3 talent, R4 | Every later domain reads employment as of a date |
| `ReportingLinePort` implementation semantics (manager chain as of date, depth limit) | R0 authz `REPORTS` scope, workflow `MANAGER` rule, R2a+ | Authorization correctness |
| Leave ledger (`leave_ledger_entries` kinds, signs, `NUMERIC(10,4)`, `entry_key` registry) and `LeaveFacade.balance/daysTaken` | R2a payroll input snapshot (LOP), R2b FnF encashment | Law 4 + Law 5 |
| `attendance_punches` column set (Blueprint §6.2) incl. `geo_point ext.geography(Point,4326)` and `attendance_days` derivation contract | R2a AT-12/AT-14, rostering, payroll; R3 offline mobile and biometric | Blueprint "Day 1" hook — no table rewrite later [BP] §6 |
| `ArrearsRoutingPort.route(tx, item)` | R2a supplies the implementation | Law 5 mutation routing |
| `inbox_items` projection and `InboxActionRegistry` | Every later module that creates approvals or tasks [BP] §6.3 | One inbox for all modules |
| Ticket engine (`tickets`, `request_categories`, `request_form_versions`, case membership) and `TicketFacade` | R4 ITSM and facilities | Reuse, not rebuild |
| `IBillingGateway`, `control.invoices` / `receivables_ledger` / `payments`, plan versions, `billable_snapshots` | BL-03/05/06 (R2a), BL-07/08 (R2b), BL-10 (R3) | Money and tax evidence |
| Import framework (`import_jobs` [BP] §6.6, batch rollback, `ImportKindHandler` registry) | R2a salary structures, opening balances, YTD, PF/UAN; R2a assets; loans | One toolkit for every import kind |
| Outbound webhook envelope and signature scheme; API-key principal | External integrators | External contract |
| Event types `*.v1` listed in Section 9 | Projections and later modules | Event schema immutability |
| `EntityVerificationPort` | Verification vendor adapter (OPEN-R1-05) | Vendor-neutral |

## 2.5 Negative Scope

R1 MUST NOT:

- change any frozen R0 contract: no R0 table column, CHECK, index or grant changes; no R0 API route or semantics change; no R0 event schema change; no new value in the R0 permission-scope enum, capability enum, queue list or actor-type enum; no change to any role's `search_path`; no facade signature change (new methods are additive only, R0 §19);
- implement Rail 2, e-invoicing, credit notes, TDS receivables, metering, Stripe, geolocation punch, geofence, offline mobile, biometric devices, shifts, payroll periods or arrears calculation (Section 2.2);
- write an arrears item, a payroll period or any payroll table (R2a owns them; R1 only routes through `ArrearsRoutingPort`);
- store any leave balance, money or quantity as JavaScript `number` (Law 3); leave quantities are `NUMERIC(10,4)` / `DecimalString`, money `NUMERIC(15,4)` / `NUMERIC(20,4)` / `MoneyString`;
- UPDATE or DELETE a leave ledger row, an attendance punch, a receivables ledger row, a payment allocation, a ticket event, a policy acknowledgment or an audit row (Law 4) — corrections are compensating rows;
- place Class A or B values in events, job payloads, Redis, logs, metrics, webhook payloads, notification variables outside the encrypted column, or URLs (R0 constraint 8);
- open a TenantTx longer than 5 s or perform network I/O (gateway, KMS, storage, HTTP, Redis) inside any transaction, including control-plane billing transactions (ADR-001 applied to the control plane);
- create a cross-plane foreign key or a transaction that spans the control and tenant planes (R0 §6.1);
- invent statutory or commercial values: GST rates, SAC codes, the platform's GSTIN and billing entity (OPEN-R1-04), plan prices and trial length (OPEN-R1-01), retention periods (OPEN-R0-06), RBI mandate limits (read from gateway configuration [BP] §4.5), leave entitlements (tenant configuration), RPO/RTO (OPEN-R0-01);
- name or assume a vendor for legal-entity verification (OPEN-R1-05), e-sign, email or push (OPEN-R0-03), or a competitor export format (OPEN-R1-08);
- give confidential-case content to anyone outside the case membership, including through the inbox, notifications, exports, reports, search or webhooks;
- execute a deep-link action without a single-use, unexpired token bound to one item and one action [BP] §6.3;
- accept tenant context from a header, query parameter, path or body (R0 constraint 2) — including on the public signup, deep-link and gateway-webhook endpoints.

---

# 3. Blueprint Traceability

**ID convention in this document:** short IDs without a release prefix (`DB-014`, `API-027`, `EVT-009`, `JOB-001`, `TEST-012`, `DOM-002`, `ADR-004`) are R1 IDs (`LLD-R1-DB-014`, …). R0 IDs are always written with their prefix (`R0 DB-042`, `R0 API-041`, `R0 EVT-015`, `LLD-R0-ADR-005`). Event and job IDs are allocated here and specified in Section 9; test IDs are allocated here and specified in Section 15.

## 3.1 Material sub-requirements (allocated REQ-R1-052 … REQ-R1-118)

| REQ | Parent | Sub-requirement | Blueprint ref |
|---|---|---|---|
| REQ-R1-052 | REQ-R1-001 | Per user, per category, per channel notification preferences; critical templates ignore preferences | §14.1 PA-08; R0 §11.2 |
| REQ-R1-053 | REQ-R1-002 | API keys: secret shown once, SHA-256 at rest in `control.credential_mappings`, permission subset, expiry, revoke, rotate | §14.1 PA-10; LLD-R0-ADR-005 |
| REQ-R1-054 | REQ-R1-002 | Outbound webhooks: subscriptions, HMAC signing, retries, delivery log, SSRF-safe egress | §14.1 PA-10; §3.2 |
| REQ-R1-055 | REQ-R1-003 | Operator view of tenant health: DLQ items, failed jobs, outbox backlog, relay lag | §14.1 PA-11 |
| REQ-R1-056 | REQ-R1-004 | Console UI for entitlements and quotas with live usage | §14.1 PA-14; §2.4 |
| REQ-R1-057 | REQ-R1-005 | Console for plans, subscriptions, invoices, payments, billable snapshots, dunning, grace extensions | §14.1 PA-15; §4 |
| REQ-R1-058 | REQ-R1-006 | Self-signup bound to a verified legal entity; one free-tier tenant per verified entity | §2.5 p21 |
| REQ-R1-059 | REQ-R1-006 | Trial and free-tier creation rate-limited per payment instrument, domain and IP | §2.5 p21 |
| REQ-R1-060 | REQ-R1-007 | Import jobs: dry-run, row-level validation report, idempotent batches, rollback by batch id; R1 kinds employees, leave balances, holiday calendars | §6.6 p32 |
| REQ-R1-061 | REQ-R1-007 | Asynchronous CSV exports on the replica | §6.6 p32; §14.1 PA-19 |
| REQ-R1-062 | REQ-R1-007 | Column-mapping templates for common competitor exports | §6.6 p32; §8.3 exit |
| REQ-R1-063 | REQ-R1-008 | UI strings externalized (en, hi); locale formats; fiscal year per legal entity; time zone per location | §6.7 p32; §11.11 |
| REQ-R1-064 | REQ-R1-009 | Per-tenant concurrency caps for imports and exports; fair-share (round-robin) dispatch | §5.4 p30 |
| REQ-R1-065 | REQ-R1-010 | Versioned plan catalog (prices are configuration) | §4.1, §4.3 |
| REQ-R1-066 | REQ-R1-010 | Rail 1 checkout: UPI AutoPay / e-Mandate via Razorpay Subscriptions; limits from gateway configuration; over-limit fallback | §4.5 p27 |
| REQ-R1-067 | REQ-R1-010 | Plan changes: upgrades immediate and prorated by day (Decimal), downgrades at renewal | §4.3 p27 |
| REQ-R1-068 | REQ-R1-011 | GST invoice: customer GSTIN, state and billing entity; place of supply → CGST+SGST or IGST; SAC per plan; rule version stamped | §4.7, §4.2 |
| REQ-R1-069 | REQ-R1-012 | Rail 3 invoice and annual prepay; receivables ledger; manual bank reconciliation; credit period; PO reference | §4.5, §4.7 |
| REQ-R1-070 | REQ-R1-013 | Dunning: Rail 1 retries T+1/T+3/T+5 then PAST_DUE; Rail 3 reminders keyed to due date; 7-day grace; ≤ 2 extensions with Super-Admin approval; RESTRICTED never SECURITY_LOCK; deferred while payroll in flight | §4.6 p27 |
| REQ-R1-071 | REQ-R1-014 | Daily billable snapshot at 23:59 IST; period count = max daily snapshot; 24-hour and exit rules; rule version | §4.2 p26 |
| REQ-R1-072 | REQ-R1-014 | Free tier ≤ 25 billable employees; writes beyond the cap refused, nothing deleted | §4.1, §2.5 |
| REQ-R1-073 | REQ-R1-015 | Gateway webhooks: signature first, unique `event_id`, out-of-order handling by version/timestamp | §4.8 p27 |
| REQ-R1-074 | REQ-R1-015 | Daily gateway-vs-ledger reconciliation with discrepancy report | §4.8 p27 |
| REQ-R1-075 | REQ-R1-016 | ESS dashboard composed from facades | §14.3 ES-01 |
| REQ-R1-076 | REQ-R1-017 | Profile view through field policy; self-update of permitted fields; identifiers only through HR-22 | §14.3 ES-02; §1.9 |
| REQ-R1-077 | REQ-R1-018 | Employee document upload/download through the R0 storage pipeline | §14.3 ES-03; §3.4.5 |
| REQ-R1-078 | REQ-R1-019 | One "my requests" list across request types, with timeline and comments | §14.3 ES-04 |
| REQ-R1-079 | REQ-R1-020 | Request catalog of published categories and forms | §14.3 ES-05 |
| REQ-R1-080 | REQ-R1-021 | My tasks and acknowledgments (onboarding tasks, policy acknowledgments) | §14.3 ES-06 |
| REQ-R1-081 | REQ-R1-022 | Announcements with audience targeting, scheduling, notification | §14.3 ES-08 |
| REQ-R1-082 | REQ-R1-023 | `inbox_items` read model from outbox events; 300 ms p95 for 40 pending items | §6.3 p32; §8.3 exit |
| REQ-R1-083 | REQ-R1-023 | Bulk action: per-item results, idempotent, partial-failure aware | §6.3; A3.2 |
| REQ-R1-084 | REQ-R1-023 | Delegation windows and out-of-office rules | §6.3; §3.3 |
| REQ-R1-085 | REQ-R1-023 | Signed one-time deep links: single use, 24 h, one item + one action, re-auth for high risk | §6.3; A3.2 |
| REQ-R1-086 | REQ-R1-024 | Installable PWA shell, Web Push | §14.3 ES-12 |
| REQ-R1-087 | REQ-R1-025 | Team dashboard: headcount, availability, status | §14.4 MG-01 |
| REQ-R1-088 | REQ-R1-026 | Leave approve, reject, return, delegate | §14.4 MG-02; A3.1 |
| REQ-R1-089 | REQ-R1-027 | Category-driven approval workflows for requests | §14.4 MG-03 |
| REQ-R1-090 | REQ-R1-028 | Team leave calendar | §14.4 MG-05 |
| REQ-R1-091 | REQ-R1-029 | Manager onboarding checklist and progress | §14.4 MG-07 |
| REQ-R1-092 | REQ-R1-030 | Employee master with effective-dated employment records and full history | §14.5 HR-01; §11.11 |
| REQ-R1-093 | REQ-R1-030 | Employee directory search (PostgreSQL FTS; `jsonb_path_ops` GIN only here) | §5.1; §3.3 |
| REQ-R1-094 | REQ-R1-030 | Custom fields on `employees`, `leave_requests`, `tickets`; `custom_field_values` projection for reportable fields | §3.3 p24; §6.1 |
| REQ-R1-095 | REQ-R1-031 | Onboarding checklist, tasks, documents, progress; probation date computed | §14.5 HR-02; A3.3 |
| REQ-R1-096 | REQ-R1-032 | Versioned leave policies: types, eligibility, accrual, carry-forward, caps | §14.5 HR-04 |
| REQ-R1-097 | REQ-R1-033 | Balance and ledger views; corrections as compensating adjustments | §14.5 HR-05; §1.4 |
| REQ-R1-098 | REQ-R1-034 | Cancellation and HR rollback with balance refund by compensating entry | §14.5 HR-06; §1.4 example |
| REQ-R1-099 | REQ-R1-035 | Timeout: escalate, or auto-approve if the policy allows | §14.5 HR-07; A3.1 |
| REQ-R1-100 | REQ-R1-036 | Effective-dated transfer, manager, location, title changes | §14.5 HR-08; §11.11 |
| REQ-R1-101 | REQ-R1-037 | Letter templates (offer, appointment, confirmation) with merge; generated in tenant languages | §14.5 HR-11; §6.7 |
| REQ-R1-102 | REQ-R1-038 | HR view of policy publication and acknowledgment status | §14.5 HR-12 |
| REQ-R1-103 | REQ-R1-039 | Headcount, joiners/leavers, leave balance reports; CSV export | §14.5 HR-13 |
| REQ-R1-104 | REQ-R1-040 | Probation confirmation / extension workflow with reminders | §14.5 HR-17; A3.3 |
| REQ-R1-105 | REQ-R1-041 | Org chart as of date; `ReportingLinePort` feeding `REPORTS` scope and `MANAGER` approver rule | §14.5 HR-18; R0 §5.4.3 |
| REQ-R1-106 | REQ-R1-042 | Data change requests (bank, address, PAN) with proof upload and approval; applied to `person_pii` | §14.5 HR-22; §1.4, §1.9 |
| REQ-R1-107 | REQ-R1-043 | Confidential cases visible only to case members | §14.5 HR-24 |
| REQ-R1-108 | REQ-R1-044 | Append-only leave ledger; balance = ledger total; `REVOKE UPDATE, DELETE, TRUNCATE`; mutation trigger | §1.4 p16; §1.3 |
| REQ-R1-109 | REQ-R1-044 | Accrual engine, carry-forward and lapse; idempotent per period | §14.6 LV-01 |
| REQ-R1-110 | REQ-R1-045 | Requests reserve at submit, consume at approve; balance views | A3.1 p11; §14.6 LV-02 |
| REQ-R1-111 | REQ-R1-045 | Period-state check on every leave/attendance mutation; non-OPEN periods routed to arrears | §1.5 p17; R0 constraint 11 |
| REQ-R1-112 | REQ-R1-046 | Web punch with `client_event_id` dedupe, authoritative server time, Blueprint column set | §6.2 p31 |
| REQ-R1-113 | REQ-R1-046 | Monthly view from derived, recomputable `attendance_days` | §6.2 rule 1 |
| REQ-R1-114 | REQ-R1-047 | Holiday calendars per location, optional and restricted holidays | §14.7 AT-02; §11.11 |
| REQ-R1-115 | REQ-R1-048 | Universal ticket engine: lifecycle, queues, SLA timers, comments, attachments, timeline | §14.9 TK-01 |
| REQ-R1-116 | REQ-R1-049 | Request categories with versioned forms | §14.9 TK-02 |
| REQ-R1-117 | REQ-R1-050 | Policy versions with approval workflow | §14.15 CL-01 |
| REQ-R1-118 | REQ-R1-051 | Acknowledgment tracking and reporting | §14.15 CL-02 |

Next free: REQ-R1-119.

## 3.2 Traceability table

`TRC-R1-NNN` is the R1 traceability record ID (new family in `CURRENT_STATE.md`). One record per in-scope feature; the Requirement column lists the feature requirement and its sub-requirements.

| Traceability ID | Requirement ID | Feature ID | Blueprint Ref | Requirement Summary | LLD Section | Domain | DB | API | Events/Jobs | Test IDs |
|---|---|---|---|---|---|---|---|---|---|---|
| TRC-R1-001 | REQ-R1-001, 052 | PA-08 | §14.1 | Notification preferences | 5.4.12, 11.2 | R0 notification ext. | DB-055 | API-083 | — | TEST-001 |
| TRC-R1-002 | REQ-R1-002, 053, 054 | PA-10 | §14.1, §3.2 | API keys, outbound webhooks | 5.4.11, 11.5, 13.3 | DOM-011 | DB-052..054, DB-075; R0 DB-009 | API-079..082 | EVT-027, JOB-018, JOB-029 | TEST-002, TEST-003, TEST-004 |
| TRC-R1-003 | REQ-R1-003, 055 | PA-11 | §14.1 | Tenant health monitoring | 14.1 | R0 control-plane ext. | DB-072 | API-101 | JOB-023 | TEST-005 |
| TRC-R1-004 | REQ-R1-004, 056 | PA-14 | §14.1, §2.4 | Entitlement and quota console | 12.1 | R0 control-plane ext. | R0 DB-012, DB-013, DB-023 | API-093; R0 API-061, API-062 | R0 EVT-003 | TEST-006 |
| TRC-R1-005 | REQ-R1-005, 057 | PA-15 | §14.1, §4 | Billing and usage console | 5.4.9, 12.1 | DOM-009 | DB-056..069, DB-079, DB-080 | API-094..099, API-102 | — | TEST-007 |
| TRC-R1-006 | REQ-R1-006, 058, 059 | PA-17 | §2.5 | Verified-entity signup, one free tier per entity, rate limits | 5.4.9, 13.3 | DOM-009 | DB-070, DB-071; R0 DB-001 | API-090..092, API-100 | EVT-033, JOB-025 | TEST-008, TEST-009 |
| TRC-R1-007 | REQ-R1-007, 060, 061, 062 | PA-19 | §6.6 | Import/export toolkit | 5.4.10, 11 | DOM-010 | DB-048..051, DB-074 | API-073..078 | EVT-025, EVT-026, JOB-009..012 | TEST-010, TEST-011, TEST-012, TEST-082 |
| TRC-R1-008 | REQ-R1-008, 063 | PA-25 | §6.7, §11.11 | i18n, fiscal year, time zone | 6.6, 12.1 | R0 config ext. | R0 DB-031, DB-034, DB-036 | R0 API-030, API-031 | — | TEST-013 |
| TRC-R1-009 | REQ-R1-009, 064 | PA-30 | §5.4 | Per-tenant caps, fair share | 8, 9 | R0 eventing ext. | — | — | JOB-024 | TEST-014 |
| TRC-R1-010 | REQ-R1-010, 065, 066, 067 | BL-01 | §4.1, §4.3, §4.5 | Checkout Rail 1, plans, changes | 5.2.10, 5.4.9 | DOM-009 | DB-056, DB-057, DB-059, DB-060 | API-084, API-086, API-087 | EVT-028, JOB-006, JOB-028 | TEST-015, TEST-016 |
| TRC-R1-011 | REQ-R1-011, 068 | BL-02 | §4.7, §4.2 | GST invoicing | 5.2.11, 5.4.9 | DOM-009 | DB-058, DB-061..063, DB-077, DB-079, DB-080 | API-085, API-088 | EVT-029, JOB-027 | TEST-017 |
| TRC-R1-012 | REQ-R1-012, 069 | BL-04 | §4.5, §4.7 | Rail 3 and receivables ledger | 5.2.11, 5.4.9 | DOM-009 | DB-062, DB-064..066, DB-082 | API-096, API-097 | EVT-031 | TEST-018 |
| TRC-R1-013 | REQ-R1-013, 070 | BL-09 | §4.6 | Dunning and grace | 5.2.12 | DOM-009 | DB-069; R0 DB-004 | API-098; R0 API-059, API-060 | EVT-030, JOB-007; R0 EVT-001 | TEST-019, TEST-020 |
| TRC-R1-014 | REQ-R1-014, 071, 072 | BL-11 | §4.1, §4.2, §2.5 | Billable snapshots, free-tier cap | 5.4.9, 5.4.1 | DOM-009, DOM-001 | DB-067; R0 DB-023 | API-089 | EVT-032, JOB-005 | TEST-021, TEST-022 |
| TRC-R1-015 | REQ-R1-015, 073, 074 | BL-12 | §4.8 | Webhook integrity, reconciliation | 5.4.9, 11.5 | DOM-009 | DB-068, DB-081 | R0 API-055 (provider `razorpay`), API-099 | JOB-008, JOB-028 | TEST-023, TEST-024 |
| TRC-R1-016 | REQ-R1-016, 075 | ES-01 | §14.3 | ESS dashboard | 5.4.4 | DOM-004 | — (facades) | API-049 | — | TEST-025 |
| TRC-R1-017 | REQ-R1-017, 076 | ES-02 | §14.3, §1.9 | Profile view/update | 5.4.1 | DOM-001 | DB-001, DB-002; R0 DB-021, DB-022 | API-009 | EVT-002 | TEST-026 |
| TRC-R1-018 | REQ-R1-018, 077 | ES-03 | §14.3, §3.4.5 | My documents | 5.4.7 | DOM-007 | DB-046; R0 DB-042 | API-070; R0 API-047..052 | R0 EVT-019, EVT-020 | TEST-027 |
| TRC-R1-019 | REQ-R1-019, 078 | ES-04 | §14.3 | My requests | 5.4.4, 5.4.5 | DOM-004, DOM-005 | DB-029, DB-036, DB-037 | API-048, API-057, API-058 | JOB-020 | TEST-028 |
| TRC-R1-020 | REQ-R1-020, 079 | ES-05 | §14.3 | Request catalog | 5.4.5 | DOM-005 | DB-032, DB-033 | API-053, API-054 | EVT-016 | TEST-029 |
| TRC-R1-021 | REQ-R1-021, 080 | ES-06 | §14.3 | Tasks and acknowledgments | 5.4.4 | DOM-004 | DB-026 | API-042 | EVT-005, EVT-022, JOB-019 | TEST-030 |
| TRC-R1-022 | REQ-R1-022, 081 | ES-08 | §14.3 | Announcements | 5.2.18, 5.4.8 | DOM-008 | DB-047 | API-071, API-072 | EVT-024, JOB-014 | TEST-031 |
| TRC-R1-023 | REQ-R1-023, 082..085 | ES-11 | §6.3, A3.2 | Action inbox | 5.2.13, 5.4.4 | DOM-004 | DB-026..028; R0 DB-053, DB-009 | API-042..047; R0 API-053 | JOB-019, JOB-017; R0 EVT-015..017 | TEST-032, TEST-033, TEST-034, TEST-035 |
| TRC-R1-024 | REQ-R1-024, 086 | ES-12 | §14.3 | PWA, push | 12.1 | web | R0 DB-046 | R0 API-043 | — | TEST-036 |
| TRC-R1-025 | REQ-R1-025, 087 | MG-01 | §14.4 | Team dashboard | 5.4.1 | DOM-001 | DB-002, DB-017, DB-025 | API-018, API-019 | — | TEST-037 |
| TRC-R1-026 | REQ-R1-026, 088 | MG-02 | §14.4, A3.1 | Leave approvals | 5.2.5, 5.4.2 | DOM-002 | DB-014 | API-032; R0 API-041 | EVT-010 | TEST-038 |
| TRC-R1-027 | REQ-R1-027, 089 | MG-03 | §14.4 | Request approvals | 5.2.7, 5.4.5 | DOM-005 | DB-033, DB-034 | API-042, API-043; R0 API-041 | EVT-017; R0 EVT-018 | TEST-039 |
| TRC-R1-028 | REQ-R1-028, 090 | MG-05 | §14.4 | Team leave calendar | 5.4.2 | DOM-002 | DB-014 | API-033 | — | TEST-040 |
| TRC-R1-029 | REQ-R1-029, 091 | MG-07 | §14.4 | Manager onboarding tasks | 5.2.3, 5.4.1 | DOM-001 | DB-006, DB-007 | API-014, API-015 | EVT-005 | TEST-041 |
| TRC-R1-030 | REQ-R1-030, 092, 093, 094 | HR-01 | §14.5, §3.3, §11.11 | Employee master, directory, custom fields | 5.2.1, 5.4.1, 6.2 | DOM-001 | DB-001..004, DB-078; R0 DB-037 | API-001..003, API-005..007 | EVT-001..004, JOB-021, JOB-022 | TEST-042, TEST-043, TEST-044 |
| TRC-R1-031 | REQ-R1-031, 095 | HR-02 | §14.5, A3.3 | Onboarding | 5.2.3, 5.4.1 | DOM-001 | DB-005..007 | API-012..015 | EVT-005, EVT-006 | TEST-045 |
| TRC-R1-032 | REQ-R1-032, 096 | HR-04 | §14.5 | Leave policy setup | 5.4.2, 6.2 | DOM-002 | DB-010..013 | API-020..022 | EVT-013 | TEST-046 |
| TRC-R1-033 | REQ-R1-033, 097 | HR-05 | §14.5, §1.4 | Leave administration | 5.4.2 | DOM-002 | DB-015..017 | API-023..025 | EVT-012 | TEST-047 |
| TRC-R1-034 | REQ-R1-034, 098 | HR-06 | §14.5, §1.4 | Cancellation, rollback | 5.2.5 | DOM-002 | DB-014..017 | API-030, API-031 | EVT-011 | TEST-048 |
| TRC-R1-035 | REQ-R1-035, 099 | HR-07 | §14.5, A3.1 | Timeout rules | 5.2.5, 11.1 | DOM-002 | DB-012; R0 DB-051 | — (policy fields in API-021) | R0 EVT-017 | TEST-049 |
| TRC-R1-036 | REQ-R1-036, 100 | HR-08 | §14.5, §11.11 | Effective-dated changes | 5.4.1 | DOM-001 | DB-002 | API-004 | EVT-002, EVT-004 | TEST-050 |
| TRC-R1-037 | REQ-R1-037, 101 | HR-11 | §14.5, §6.7 | Letters | 5.2.16, 5.4.7 | DOM-007 | DB-043..045 | API-066..069 | EVT-023, JOB-013 | TEST-051, TEST-082 |
| TRC-R1-038 | REQ-R1-038, 102 | HR-12 | §14.5 | Acknowledgment status (HR) | 5.4.6 | DOM-006 | DB-041, DB-042 | API-064 | EVT-021 | TEST-052 |
| TRC-R1-039 | REQ-R1-039, 103 | HR-13 | §14.5 | HR reports, CSV | 5.4.10 | DOM-010 | DB-051 (reads DB-001, DB-002, DB-017) | API-077, API-078 | EVT-026, JOB-012 | TEST-053 |
| TRC-R1-040 | REQ-R1-040, 104 | HR-17 | §14.5, A3.3 | Probation | 5.2.4, 5.4.1 | DOM-001 | DB-008 | API-016, API-017 | EVT-007, JOB-016 | TEST-054 |
| TRC-R1-041 | REQ-R1-041, 105 | HR-18 | §14.5, R0 §5.4.3 | Org chart, reporting lines | 5.4.1, 13.1 | DOM-001 | DB-002 | API-008 | EVT-004 | TEST-055, TEST-056 |
| TRC-R1-042 | REQ-R1-042, 106 | HR-22 | §14.5, §1.9 | Data change requests | 5.2.6, 5.4.1 | DOM-001 | DB-009, DB-076; R0 DB-022 | API-010, API-011 | EVT-008 | TEST-057 |
| TRC-R1-043 | REQ-R1-043, 107 | HR-24 | §14.5 | Confidential cases | 5.4.5, 13.1 | DOM-005 | DB-038 | API-059 | — | TEST-058, TEST-059 |
| TRC-R1-044 | REQ-R1-044, 108, 109 | LV-01 | §1.4, §14.6 | Ledger and accrual | 5.4.2, 6.2, 8 | DOM-002 | DB-015..018 | API-024, API-034 | EVT-012, JOB-001..003 | TEST-060, TEST-061, TEST-062 |
| TRC-R1-045 | REQ-R1-045, 110, 111 | LV-02 | A3.1, §1.5 | Requests and balances | 5.2.5, 5.4.2, 8 | DOM-002 | DB-014..017 | API-023, API-026..029 | EVT-009..011 | TEST-063, TEST-064, TEST-065 |
| TRC-R1-046 | REQ-R1-046, 112, 113 | AT-01 | §6.2 | Web punch, monthly view | 5.4.3, 6.2 | DOM-003 | DB-000, DB-023..025 | API-035..037 | EVT-014, JOB-004 | TEST-066, TEST-067, TEST-068 |
| TRC-R1-047 | REQ-R1-047, 114 | AT-02 | §11.11 | Holiday calendars | 5.2.15, 5.4.3 | DOM-003 | DB-019..022 | API-038..041 | EVT-015 | TEST-069 |
| TRC-R1-048 | REQ-R1-048, 115 | TK-01 | §14.9 | Ticket engine | 5.2.7, 5.4.5 | DOM-005 | DB-030, DB-031, DB-034..038 | API-050, API-054..058 | EVT-016..019 | TEST-070, TEST-071, TEST-081 |
| TRC-R1-049 | REQ-R1-049, 116 | TK-02 | §14.9 | Categories and forms | 5.4.5 | DOM-005 | DB-032, DB-033, DB-073 | API-051, API-052 | — | TEST-072 |
| TRC-R1-050 | REQ-R1-050, 117 | CL-01 | §14.15 | Policy versions and approval | 5.2.8, 5.4.6 | DOM-006 | DB-039, DB-040 | API-060..062 | EVT-020 | TEST-073 |
| TRC-R1-051 | REQ-R1-051, 118 | CL-02 | §14.15 | Acknowledgment tracking | 5.4.6 | DOM-006 | DB-041, DB-042 | API-063..065 | EVT-021, EVT-022, JOB-015 | TEST-074 |

Cross-cutting test IDs (not tied to one feature): TEST-075 tenant-isolation matrix for every new `app` table and path; TEST-076 Gate 1 scan including `ext` exclusion; TEST-077 PeriodStateFacade stub returning `INPUT_FROZEN` (RK-05); TEST-078 no Class A/B in events, job payloads, webhook payloads and logs; TEST-079 inbox 300 ms p95 load test; TEST-080 frozen-R0 contract diff (no R0 object changed).

Coverage: 51/51 features, 118/118 REQ IDs (REQ-R1-001..051 through their sub-requirements), every TRC row has ≥ 1 test ID. Verified again in Section 18.

---

# 4. Architecture Overview & Monorepo

## 4.1 Logical, physical and runtime architecture

**Logical** [BP] §1.2 p15: R1 adds eleven business modules to the R0 modular monolith and extends five R0 modules. They talk only through typed facades (DTOs) or outbox events, as in R0. No new deployable.

> Count correction: the kickoff Turn 2 summary line said "10 new R1 modules", while its own domain table (§2) lists 11 (core-hr, leave, attendance, inbox, tickets, policy, hr-documents, comms, billing, data-io, integrations). This LLD uses the table: **11 modules**. Recorded as a design-note correction, not a scope change.

**Physical** — unchanged from R0 §4.1 (ap-south-1 primary, `ap-south-2` DR copies, PgBouncer transaction mode, three Redis instances, `IStorageProvider`, AWS KMS). R1 adds:

| Addition | Why | Tag |
|---|---|---|
| PostgreSQL extension PostGIS in a dedicated schema `ext` | `attendance_punches.geo_point geography(Point, 4326)` [BP] §6.2 | `[DERIVED]` + LLD-R1-ADR-004 |
| Razorpay as the India gateway behind `IBillingGateway` | [BP] §4.5 names `RazorpayGateway` | `[BP]` |
| Egress proxy (allowlisted HTTPS egress) for outbound webhooks | SSRF control [BP] §3.2 rule 3 | `[LLD-DECISION]` LLD-R1-ADR-003 |
| Platform bucket `ems-{env}-billing` (Class C, write-once) for invoice PDFs | Invoices are control-plane documents, not tenant storage objects | `[LLD-DECISION]` |

**Runtime deployables** (R0 §4.1 unchanged). R1 work placement:

| Deployable | R1 work |
|---|---|
| `api` | All R1 HTTP routes, the public signup and deep-link routes, the gateway webhook route (R0 API-055 with provider `razorpay`) |
| `worker` | Queue classes in use from R1: `platform` (projections, sweeps, accrual fan-out, health snapshots), `notifications` (notifications, announcement fan-out, outbound webhook delivery — `[LLD-DECISION]` reuses the frozen class instead of adding one), `imports`, `exports`, `billing` (gateway events, charges, invoicing, dunning, reconciliation, billable snapshots) |
| `doc-worker` | Letter rendering and invoice PDF rendering (`documents` queue) in addition to malware scanning |
| `scheduler` (inside `worker`) | Daily billable snapshot (23:59 IST), monthly accrual, nightly attendance-day derivation, dunning sweeps, gateway reconciliation, deep-link cleanup, probation and onboarding reminders |
| `web` | React 19 SPA now also serves employees and managers; installable PWA with service worker and Web Push (ES-12) |

## 4.2 Flows

| Flow | R1 path (R0 §4.2 applies unchanged; R1-specific steps only) |
|---|---|
| Request | As R0. `@RequireFeature` uses the module mapping in §13.1 (provisional until OPEN-R1-02). Leave and attendance commands call `PeriodStateFacade.stateFor` inside their TenantTx |
| Async | As R0 (ADR-004). Projection consumers (`inbox_items`, `request_index`, `directory_entries`, `custom_field_values`, `attendance_days`) are idempotent through the R0 inbox |
| Control-plane write from tenant work | Never in one transaction. Example — billable snapshot: scheduler mints one envelope per tenant → worker counts in a read-only TenantTx → commits → separate control-plane transaction (`control_rw`) upserts `control.billable_snapshots` (LLD-R1-ADR-001) |
| Gateway inbound | R0 API-055 `/api/v1/webhooks/razorpay`: signature check first → `control.gateway_events` insert (unique `event_id`) → 200 → `billing` queue processes the event → control-plane transaction updates subscription/payment → control outbox → R0 TL-03/04/06 transitions via the control-plane facade |
| Gateway outbound | Billing worker: read state (short control tx) → call `IBillingGateway` outside any transaction → persist result (short control tx with optimistic version) |
| Deep link | `GET /api/v1/deep-links/{token}` → SHA-256 lookup in `control.credential_mappings` (kind `DEEP_LINK_KEY`, `platform_ro`) → tenant id → TenantTx → token row → confirmation page; `POST …/execute` consumes the token single-use and runs the owner facade action (LLD-R0-ADR-005) |
| Outbound webhook | Business event → `integrations` consumer fans out one delivery row per matching subscription → `notifications` queue job → egress proxy → subscriber |
| Object storage | R0 pipeline. New upload purposes (Section 6.5); letters, exports and import error reports are produced by workers and stored through `StorageFacade.storeGenerated`, which runs the unchanged R0 lifecycle server-side (PENDING_UPLOAD → QUARANTINED → scan → PROMOTED; R1-P3-PATCH-04) |

## 4.3 Monorepo

R0 decision unchanged: Turborepo + pnpm workspaces (R0 §4.3). R1 additions:

```text
packages/
  modules/
    core-hr/        employees, employment records, directory, org chart, onboarding, probation, data changes   owner: Core HR & Workflow squad
    leave/          types, policies, ledger, balances, requests, accrual                                      owner: Core HR & Workflow squad
    attendance/     punches, attendance days, holiday calendars                                               owner: Core HR & Workflow squad
    inbox/          inbox_items, request_index, out-of-office, deep links, dashboard BFF                     owner: Web & Mobile squad
    tickets/        queues, categories, form versions, tickets, comments, case members                       owner: Core HR & Workflow squad
    policy/         policies, versions, acknowledgment requests and records                                  owner: Core HR & Workflow squad
    hr-documents/   letter templates, generated letters, employee documents                                  owner: Core HR & Workflow squad
    comms/          announcements                                                                             owner: Web & Mobile squad
    billing/        plans, accounts, subscriptions, mandates, invoices, payments, receivables, snapshots, dunning, signup   owner: Platform & Security squad
    data-io/        import framework, export jobs, reports                                                   owner: Platform & Security squad
    integrations/   API keys, webhook subscriptions and deliveries                                           owner: Platform & Security squad
  adapters/
    gateway-razorpay/        IBillingGateway implementation                     owner: Platform & Security squad
    entity-verification-*/   EntityVerificationPort implementations (manual review adapter in R1; vendor OPEN-R1-05)
    esign-*/                 optional, ESIGN module, vendor OPEN-R0-03
  contracts/
    config/ (new namespaces), events/ (R1 events), openapi/r1.json, webhooks/ (public payload schemas)
apps/
  web/            + employee/manager surfaces, PWA manifest and service worker
```

## 4.4 Module dependency direction

Layering is the R0 rule (API → Application → Domain → Ports → Infrastructure), enforced by `eslint-plugin-boundaries` and `dependency-cruiser` `no-circular`. Allowed module edges added by R1 (callee through `public` facade only):

| Module | May call (facade) | Consumes events from |
|---|---|---|
| core-hr | tenancy, crypto, audit, eventing, identity, authz, org, config, storage, notification, workflow, hr-documents (letter request), policy (acknowledgment status) | workflow (R0 EVT-016, EVT-018), hr-documents (EVT-023) |
| leave | tenancy, audit, eventing, authz, org, config, workflow, notification, core-hr, attendance (holiday calendar read) | core-hr (EVT-001..003), workflow (R0 EVT-016..018) |
| attendance | tenancy, audit, eventing, authz, org, config, core-hr, leave (approved leave read for day derivation) | core-hr (EVT-001, EVT-002), leave (EVT-010, EVT-011) |
| inbox | tenancy, audit, eventing, authz, identity, workflow (task decision, delegation), leave, attendance, core-hr, tickets, policy, comms (dashboard reads) | R0 EVT-015..018, EVT-005, EVT-009..011, EVT-016..019, EVT-022 |
| tickets | tenancy, crypto, audit, eventing, authz, identity, config, storage, notification, workflow, core-hr | workflow (R0 EVT-018) |
| policy | tenancy, audit, eventing, authz, storage, notification, workflow, core-hr | workflow (R0 EVT-018), core-hr (EVT-001, EVT-002) |
| hr-documents | tenancy, crypto, audit, eventing, authz, storage, config, core-hr, identity | — |
| comms | tenancy, audit, eventing, authz, org, notification, core-hr | — |
| billing | control-plane, crypto, audit, eventing, config, storage (platform bucket only); tenant-plane reads only through `CoreHrFacade.countBillable` inside a separate TenantTx | control-plane (R0 EVT-001) |
| data-io | tenancy, crypto, audit, eventing, authz, storage, core-hr, leave, attendance (import handlers registered by owners) | — |
| integrations | tenancy, crypto, audit, eventing, authz, identity, config | every event type listed in `ref.webhook_event_types` (Section 9) |

Cycle check: the graph above has one potential cycle (leave ↔ attendance). It is broken by direction: **leave → attendance** is a facade call (holiday calendar read); **attendance ← leave** is event-only (EVT-010/011 consumed by attendance), never a facade call. core-hr → hr-documents and hr-documents → core-hr: hr-documents calls `CoreHrFacade` for merge data; core-hr requests letters only by emitting EVT-007 / onboarding events consumed by hr-documents — `[LLD-DECISION]` correction applied while writing this section: core-hr does **not** call the hr-documents facade. `dependency-cruiser` enforces both rules.

No module reads another module's tables. Projections are owned by the projecting module (inbox owns `inbox_items` and `request_index`; core-hr owns `directory_entries`). `custom_field_values` is owned by the config module (R0 module extension) and is written only through the additive method `CustomFieldFacade.project(tx, entity, entityId, values)`, called by the owning module (core-hr, leave, tickets) inside its own TenantTx — see §5.4.12.

## 4.5 DTO / Domain / Persistence

| Layer | Form | Example (leave request) |
|---|---|---|
| API DTO | Zod in `packages/contracts`; quantities as `DecimalString` (`/^-?\d{1,6}(\.\d{1,4})?$/`, NUMERIC(10,4) range), money as `MoneyString`, dates `IsoDate` | `LeaveRequestDto { id, employeeId, leaveTypeId, startDate, startHalf, endDate, endHalf, quantity: DecimalString, status, workflowInstanceId, customFields, version }` |
| Command/Query | carries `TenantContext`, actor, idempotency key | `SubmitLeaveRequestCommand` |
| Domain | `LeaveRequest` aggregate with `submit()`, `approve()`, `return()`, `cancel()`; `Decimal` (decimal.js) quantities | no persistence annotations |
| Persistence | Prisma model from SQL DDL | `app.leave_requests`, `app.leave_ledger_entries` |

`DecimalString` is a new shared primitive (Section 7.2) — the leave-quantity analogue of `MoneyString` [BP] §1.3 ("Leave balances are NUMERIC(10,4)"; "JavaScript number MUST NOT represent … leave balances").

## 4.6 Diagrams

```mermaid
flowchart LR
  EMP["Employee and Manager web and PWA"] --> API["api"]
  ADM["HR and Tenant Admin web"] --> API
  OPS["Super-Admin console"] --> API
  RZP["Razorpay"] -->|"signed webhooks"| API
  API --> PGB["PgBouncer"]
  PGB --> PG["PostgreSQL app control ref ext"]
  API --> RQ["redis-queue"]
  RQ --> WK["worker: platform notifications imports exports billing"]
  RQ --> DW["doc-worker: letters invoices scan"]
  WK -->|"IBillingGateway outside tx"| RZP
  WK --> EGP["Egress proxy"]
  EGP --> SUB["Webhook subscribers"]
  WK --> NP["Email and Web Push providers"]
  DW --> ST["IStorageProvider"]
```

```mermaid
sequenceDiagram
  participant E as Employee
  participant A as api
  participant L as leave module
  participant P as PeriodStateFacade
  participant W as WorkflowFacade
  participant D as PostgreSQL
  participant R as worker
  E->>A: POST /api/v1/leave/requests Idempotency-Key
  A->>L: SubmitLeaveRequest
  L->>D: TenantTx begin, advisory lock person and type
  L->>P: stateFor entity and period
  P-->>L: OPEN
  L->>D: insert leave_requests, ledger RESERVE, update leave_balances
  L->>W: start the policy approval definition leave.request_policyCode
  L->>D: outbox leave.request.submitted
  D-->>A: commit
  A-->>E: 201 status PENDING_APPROVAL
  R->>D: inbox projection from workflow.task.created
```

```mermaid
flowchart TB
  subgraph TenantPlane["Tenant plane app schema"]
    EMPL["employees"]
  end
  subgraph ControlPlane["Control plane control schema"]
    SNAP["billable_snapshots"]
    INV["invoices"]
  end
  SCH["scheduler 23:59 IST"] -->|"signed envelope per tenant"| JOB["billable snapshot job"]
  JOB -->|"read-only TenantTx"| EMPL
  JOB -->|"separate control tx"| SNAP
  SNAP --> INV
```

## 4.7 ADRs introduced (first-use order; full text in Section 16.1)

All PROPOSED — none approved. Working IDs from the kickoff are kept for traceability.

| ADR | Title | Kickoff working ID | Status |
|---|---|---|---|
| LLD-R1-ADR-001 | Billing in the control plane: `IBillingGateway`, Class C billing tables, cross-plane billable snapshot | AD-03 | PROPOSED |
| LLD-R1-ADR-002 | Universal ticket engine and confidential-case visibility (resource-level case membership, no new scope value) | AD-05 | PROPOSED |
| LLD-R1-ADR-003 | Outbound webhooks: egress, signing, delivery (API-key tenant context reuses LLD-R0-ADR-005 unchanged) | AD-06 (narrowed 2026-12-02) | PROPOSED |
| LLD-R1-ADR-004 | PostGIS in a dedicated `ext` schema for `attendance_punches.geo_point`; no role `search_path` change | AD-01 | PROPOSED |
| LLD-R1-ADR-005 | Partitioning vs uniqueness for the leave ledger and attendance punches (monthly partitions + non-partitioned key registry) | AD-02 | PROPOSED |

AD-04 (inbox read model and deep links) is **not** an ADR: deep-link credentials are already decided by LLD-R0-ADR-005; the projection is an `[LLD-DECISION]` in §5.4.4 (reclassified at the pre-generation gate, 2026-12-02).

---

# 5. Domain Design — Vertical Slices

## 5.0 Domain register

| Domain ID | Module | Features | Responsibility |
|---|---|---|---|
| LLD-R1-DOM-001 | core-hr | HR-01, HR-02, HR-08, HR-17, HR-18, HR-22, ES-02, MG-01, MG-07; BL-11 count source | Employees, effective-dated employment, reporting lines, directory, org chart, onboarding, probation, data change requests, team views |
| LLD-R1-DOM-002 | leave | HR-04..07, LV-01, LV-02, MG-02, MG-05 | Leave types, versioned policies, append-only ledger, balances, requests, accrual, carry-forward, team calendar |
| LLD-R1-DOM-003 | attendance | AT-01, AT-02 | Punches (Blueprint schema), derived attendance days, holiday calendars |
| LLD-R1-DOM-004 | inbox | ES-11, ES-06, ES-01, ES-04 (index) | `inbox_items` and `request_index` projections, bulk actions, out-of-office, deep links, ESS dashboard BFF |
| LLD-R1-DOM-005 | tickets | TK-01, TK-02, ES-04, ES-05, MG-03, HR-24 | Queues, categories, versioned forms, tickets, comments, timeline, confidential case membership |
| LLD-R1-DOM-006 | policy | CL-01, CL-02, HR-12 | Policies, versions with approval, acknowledgment requests and records |
| LLD-R1-DOM-007 | hr-documents | HR-11, ES-03 | Letter templates, generated letters, employee documents |
| LLD-R1-DOM-008 | comms | ES-08 | Announcements with audience targeting |
| LLD-R1-DOM-009 | billing (control plane) | BL-01, BL-02, BL-04, BL-09, BL-11, BL-12, PA-15, PA-17 | Plans, billing accounts, subscriptions, mandates, invoices, payments, receivables, billable snapshots, dunning, gateway events, signup and anti-abuse |
| LLD-R1-DOM-010 | data-io | PA-19, HR-13 | Import framework, export jobs, reports |
| LLD-R1-DOM-011 | integrations | PA-10 | API keys, webhook subscriptions and deliveries |
| (R0 extensions) | notification, config, control-plane, eventing, web | PA-08, PA-25, PA-14, PA-11, PA-30, ES-12 | Preferences; locale/fiscal/time-zone namespaces and `custom_field_values`; entitlement/quota and health console; fair-share dispatch; PWA |

## 5.1 Data Ownership Matrix

| Entity/Data | Owner | Write Authority | Readers | External Sync | Lifecycle Owner |
|---|---|---|---|---|---|
| `employees`, `employment_records`, `employee_number_series` | core-hr | `CoreHrService` (HR commands, imports via handler, onboarding) | all R1 modules via `CoreHrFacade`; authz via `ReportingLinePort`; billing via `CoreHrFacade.countBillable` | — | core-hr |
| Person attributes (`persons`, `person_pii`) | identity (R0) | core-hr through `IdentityFacade.createPerson` / `updatePersonPii` only (R0 §5.1 note) | via `IdentityFacade.getPerson` with field policy | IdP (login email) | identity |
| `directory_entries` | core-hr | directory projector (JOB-022) | directory API | — | core-hr |
| `onboarding_templates`, `onboarding_cases`, `onboarding_tasks`, `probation_reviews`, `data_change_requests` | core-hr | core-hr service; task completion by assignee | inbox (events), hr-documents (events) | — | core-hr |
| `leave_types`, `leave_policies`, `leave_policy_versions`, `leave_policy_assignments` | leave | leave admin commands | leave, attendance (paid/unpaid flag), payroll (R2a) via `LeaveFacade` | — | leave |
| `leave_requests`, `leave_ledger_entries`, `leave_ledger_keys`, `leave_balances`, `leave_accrual_runs` | leave | `LeaveService` only (ledger rows only through `LeaveLedger.post`) | inbox, attendance, data-io reports, payroll (R2a) via `LeaveFacade` | — | leave |
| `attendance_punches`, `attendance_punch_keys`, `attendance_days` | attendance | `AttendanceService.recordPunch`; day deriver (JOB-004) | team views, reports, payroll (R2a) | devices (R3) | attendance |
| `holiday_calendars`, `holidays`, `holiday_calendar_assignments`, `optional_holiday_selections` | attendance | HR admin; employee for own selections | leave (quantity calc), dashboard | — | attendance |
| `inbox_items`, `request_index`, `out_of_office_windows`, `deep_link_tokens` | inbox | projectors (JOB-019, JOB-020); user (OOO); notification composer (tokens) | inbox APIs; `AvailabilityPort` reads OOO | — | inbox |
| Delegations (`app.delegations`) | workflow (R0) | workflow via R0 API-053 and the additive `WorkflowFacade.createDelegation` (inbox OOO) | workflow approver resolution | — | workflow |
| `ticket_queues`, `ticket_queue_members`, `request_categories`, `request_form_versions`, `tickets`, `ticket_counters`, `ticket_comments`, `ticket_events`, `ticket_case_members` | tickets | `TicketService` | inbox, request index (events), R4 ITSM via `TicketFacade` | — | tickets |
| `policies`, `policy_versions`, `policy_ack_requests`, `policy_acknowledgments` | policy | policy admin; employee acknowledgment | onboarding (status via `PolicyFacade`), inbox (events) | — | policy |
| `document_templates`, `document_template_versions`, `generated_letters`, `employee_documents` | hr-documents | HR, renderer (`doc-worker`), employee (own documents) | core-hr onboarding (events), ESS | e-sign vendor (optional) | hr-documents |
| `announcements` | comms | comms admin | ESS feed, dashboard | — | comms |
| `import_jobs`, `import_batches`, `import_row_results`, `export_jobs` | data-io | data-io; **row writes to business tables only through the owner's `ImportKindHandler`** | admins | — | data-io |
| `api_keys`, `webhook_subscriptions`, `webhook_deliveries` | integrations | tenant admin; delivery worker | admins | subscriber endpoints | integrations |
| `notification_preferences` | notification (R0 ext.) | user (self) | `NotificationPreferencePort` | — | notification |
| `custom_field_values` [BP] §3.3 | config (R0 ext.) | owning module via additive `CustomFieldFacade.project(tx, entity, entityId, values)` in its own TenantTx; rebuild job JOB-021 | reports, filters | — | config |
| `control.billing_*`, `subscriptions`, `mandates`, `invoice_*`, `payments`, `payment_allocations`, `receivables_ledger`, `billable_snapshots`, `gateway_events`, `dunning_cases`, `free_tier_claims`, `signup_requests` | billing | billing service (`control_rw`); gateway event processor | console (`platform_ro`), tenant billing APIs through `BillingFacade` | Razorpay | billing |
| `control.tenant_health_snapshots` | control-plane (R0 ext.) | health job (JOB-023) | console | — | control-plane |
| `ref.request_category_templates`, `ref.import_templates`, `ref.webhook_event_types`, `ref.person_pii_fields`, `ref.gst_states` | owning module per table | seed migrations only | SELECT | — | owning module |

No module writes another module's tables. Every cross-module write goes through the owner's facade or an owner-registered handler (import).

## 5.2 State Machines

Conventions (R0 §5.2): every transition runs in one TenantTx (or one control transaction for billing), increments `version`, writes an audit entry (`AuditFacade.record`) and, where listed, an outbox event. Guards that read other modules use their facades. "IK" = `Idempotency-Key`.

### 5.2.1 Employee (HR-01)

```mermaid
stateDiagram-v2
  [*] --> PRE_JOIN
  PRE_JOIN --> ACTIVE: joining date reached or confirm join
  PRE_JOIN --> VOIDED: offer withdrawn or import rollback
  ACTIVE --> EXITED: exit recorded and last working day passed
  EXITED --> [*]
  VOIDED --> [*]
```

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| EM-01 | — | `hire` | person created via `IdentityFacade.createPerson`; employee no unique; quota `max_active_employees` (`QuotaService.consume`) when `joining_date ≤ today`; first employment record valid | HR (`core_hr.employee.write`), import handler | `employees` PRE_JOIN or ACTIVE, first `employment_records` row (`change_reason=HIRE`) | onboarding case if a template applies (EVT-001 consumer) | EVT-001 | W | 403 `QUOTA_EXCEEDED` (free-tier cap, REQ-R1-072); 409 duplicate | none | IK; import: (batch, row) |
| EM-02 | PRE_JOIN | `activate` | `joining_date ≤ today` (JOB-016 sweep at 00:05 local) or HR confirm; quota | scheduler / HR | status ACTIVE | — | EVT-002 (`kind=ACTIVATED`) | W | quota → stays PRE_JOIN, HR alerted | — | status predicate |
| EM-03 | PRE_JOIN | `void` | no ledger, punch or ticket rows reference the employee | HR / import rollback | status VOIDED | open onboarding case CANCELLED | EVT-003 (`reason=VOIDED`) | W | 409 `DOMAIN_EMPLOYEE_HAS_ACTIVITY` | — | status predicate |
| EM-04 | ACTIVE | `record_exit` | `last_working_date ≥ joining_date`; step-up | HR | `exit_date`, `exit_reason_code`; closes the open employment record at `last_working_date + 1` | open workflow tasks re-resolved; user account deactivation scheduled at exit via `IdentityFacade` (R0 EVT-007 path) | EVT-003 | W | — | `cancel_exit` before the date (EX-02) | IK |
| EM-05 | ACTIVE (exit recorded) | `cancel_exit` | `today < last_working_date` | HR | clear exit columns; reopen record | — | EVT-002 | W | — | — | IK |
| EM-06 | ACTIVE | `exit_effective` | `today > last_working_date` | JOB-016 | status EXITED | quota release | EVT-003 | W | — | — | status predicate |

Rehire = new `employees` row for the same `person_id` (allowed because the unique index covers non-terminal rows only). Cross-legal-entity transfer = exit + rehire in the target entity (`[LLD-DECISION]`: the employing entity is fixed per employee row, matching LLD-R0-ADR-006 "one employee record per person per legal entity at a time").

### 5.2.2 Employment record timeline (HR-01, HR-08)

Not a state machine — an effective-dated timeline with no overlap (EXCLUDE constraint, §6.2). Operations:

| Op | Rule |
|---|---|
| `change(effectiveFrom, fields)` | Locks the employee row (`SELECT … FOR UPDATE`); `effectiveFrom` must be > the current record's `effective_from`; closes the record covering `effectiveFrom` at `effectiveFrom` and inserts a new open record; future-dated changes allowed; at most one future-dated pending record per employee `[LLD-DECISION]` (a second one replaces the first with an audit) |
| `correct(recordId, fields)` | Rewrites a record's attributes in place with `change_reason=CORRECTION` history kept in the audit chain (before/after hashes); never changes dates of records older than the current one if `PeriodStateFacade.stateFor` is not OPEN for the affected period (R2a) |
| Manager change | Rejected if it creates a reporting cycle as of `effectiveFrom` (walk up ≤ 15 levels under `pg_advisory_xact_lock(hashtext(tenant_id::text||':reporting'))`) → 422 `DOMAIN_REPORTING_CYCLE` |
| Location change | Leave and attendance reads use the location as of the date (holiday calendar, time zone) |

### 5.2.3 Onboarding case and task (HR-02, MG-07)

Case: `OPEN → COMPLETED` (all required tasks DONE) · `OPEN → CANCELLED` (employee voided or HR cancels). Task: `PENDING → DONE` · `PENDING → WAIVED` (HR, reason) · `PENDING → CANCELLED` (case cancelled) · `DONE → PENDING` (HR reopen, reason).

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| OB-01 | — | `open(employee, templateVersion)` | template version PUBLISHED; one non-terminal case per employee | EVT-001 consumer / HR | case OPEN; tasks from template with `due_on = joining_date + offset_days` | — | EVT-005 per task with an assignee | W | 409 | — | (tenant, employee) unique non-terminal |
| OB-02 | PENDING | `complete` | actor = assignee (or HR); kind-specific check: `DOCUMENT` → linked `employee_documents` row PROMOTED; `POLICY_ACK` → `PolicyFacade.isAcknowledged`; `LETTER` → letter ISSUED | assignee | task DONE, `completed_by/at` | case → COMPLETED when last required task done | EVT-006 when case completes | W | 422 `DOMAIN_TASK_PRECONDITION` | reopen (OB-04) | IK + task version |
| OB-03 | PENDING | `waive` | HR, reason | HR | WAIVED | as OB-02 | — | W | — | — | IK |
| OB-04 | DONE | `reopen` | case OPEN | HR | PENDING | inbox item reopened | EVT-005 | W | — | — | IK |

Probation date: `employees.probation_end_date = joining_date + config core_hr.probation.default_months` (namespace `core_hr`, L2 by legal entity / employment type; **L0 default NULL = no probation**, so nothing is invented) [BP] A3.3 "probation date is computed".

### 5.2.4 Probation review (HR-17)

```mermaid
stateDiagram-v2
  [*] --> DUE
  DUE --> RECOMMENDED: manager submits confirm or extend
  RECOMMENDED --> CONFIRMED: approval workflow APPROVED with CONFIRM
  RECOMMENDED --> EXTENDED: approval workflow APPROVED with EXTEND
  RECOMMENDED --> DUE: workflow REJECTED
  DUE --> CANCELLED: employee exited or voided
  EXTENDED --> [*]
  CONFIRMED --> [*]
  CANCELLED --> [*]
```

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PB-01 | — | `create` | `probation_end_date` set; reminder window reached (config `core_hr.probation.reminder_days`, L0 `[15, 7]` `[ASSUMPTION]` product default, tenant-configurable) | JOB-016 | review DUE for manager | notification + inbox item (EVT-005 kind TASK) | EVT-005 | W | — | — | (employee, probation_end_date) unique |
| PB-02 | DUE | `recommend(CONFIRM\|EXTEND, extendToDate?, comment)` | actor = current manager (`ReportingLinePort`) or HR; EXTEND requires date > current end | manager | RECOMMENDED, `reviewer_user_id` = actor; `WorkflowFacade.start('core_hr.probation_review')` | — | — | W | 409 stale version | — | IK |
| PB-03 | RECOMMENDED | workflow completed APPROVED | — | R0 EVT-018 consumer | CONFIRMED (employee `confirmation_status=CONFIRMED`, `confirmed_on`) or EXTENDED (new `probation_end_date`; next review via PB-01) | confirmation letter request (EVT-007 → hr-documents) | EVT-007 | W | — | — | inbox (consumer, event) |
| PB-04 | RECOMMENDED | workflow REJECTED | — | consumer | back to DUE | — | — | W | — | — | inbox |

### 5.2.5 Leave request (LV-02, MG-02, HR-06, HR-07)

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: submit, ledger RESERVE
  PENDING_APPROVAL --> APPROVED: approve, ledger RELEASE plus CONSUME
  PENDING_APPROVAL --> REJECTED: reject, ledger RELEASE
  PENDING_APPROVAL --> RETURNED: return for correction, ledger RELEASE
  RETURNED --> PENDING_APPROVAL: resubmit, ledger RESERVE
  RETURNED --> WITHDRAWN: requester withdraws
  PENDING_APPROVAL --> WITHDRAWN: requester withdraws, ledger RELEASE
  APPROVED --> CANCELLED: cancellation, ledger REVERSAL
  APPROVED --> CANCELLATION_PENDING: cancellation needs approval
  CANCELLATION_PENDING --> CANCELLED: approved, ledger REVERSAL
  CANCELLATION_PENDING --> APPROVED: cancellation rejected
  APPROVED --> ROLLED_BACK: HR rollback, ledger REVERSAL
  REJECTED --> [*]
  WITHDRAWN --> [*]
  CANCELLED --> [*]
  ROLLED_BACK --> [*]
```

Ledger semantics `[DERIVED]` from A3.1 ("writes ledger entry reserved … writes ledger entry consumed") and §1.4 example (minus 2, plus 2): signed `quantity NUMERIC(10,4)`; `RESERVE −q`, `RELEASE +q`, `CONSUME −q`, `REVERSAL +q`. Available balance = Σ ledger. Every transition that touches the ledger runs in one TenantTx with the request update and the `leave_balances` projection update, under `pg_advisory_xact_lock(hashtextextended(tenant_id::text||':'||employee_id::text||':'||leave_type_id::text, 0))`, and first calls `PeriodStateFacade.stateFor(ctx, legalEntityId, period)` for every period the dates touch (R0 constraint 11). In R1 the facade returns `OPEN`; a non-OPEN result routes through `ArrearsRoutingPort.route(tx, item)` (R2a implementation; the R1 binding throws `DOMAIN_PERIOD_ROUTING_UNAVAILABLE` and is exercised only by TEST-077).

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| LR-01 | — | `submit` | employee ACTIVE (or PRE_JOIN within policy); policy version resolved as of `start_date`; eligibility; quantity = working days per policy sandwich rules, holiday calendar of the location as of each date, half-days; no overlap with own non-terminal requests; notice/max-per-request caps; `available − q ≥ −negative_limit`; attachment if `q > attachment_required_after` | employee (self) or HR on behalf (`leave.request.write_on_behalf`) | `leave_requests` PENDING_APPROVAL; ledger RESERVE; balance projection | `WorkflowFacade.start('leave.request_{policyCode}', context{quantity, leaveTypeCode, …})` | EVT-009 | W | 422 `DOMAIN_LEAVE_INSUFFICIENT_BALANCE`, `DOMAIN_LEAVE_OVERLAP`, `DOMAIN_LEAVE_NOT_ELIGIBLE`; 409 | — | IK; ledger key `req:{id}:RESERVE:{n}` |
| LR-02 | PENDING_APPROVAL | workflow APPROVED (R0 EVT-018) | instance pinned to this request | consumer | APPROVED; ledger RELEASE + CONSUME | notify requester | EVT-010 (`decision=APPROVED`) | W | period not OPEN → arrears route (R2a) | — | ledger keys `req:{id}:RELEASE:{n}`, `req:{id}:CONSUME:{n}` |
| LR-03 | PENDING_APPROVAL | workflow REJECTED | — | consumer | REJECTED; RELEASE | notify | EVT-010 (`REJECTED`) | W | — | — | key `req:{id}:RELEASE:{n}` |
| LR-04 | PENDING_APPROVAL | `return(comment)` | actor = current assignee (or delegate) of the open approval task; SoD | approver (MG-02) | RETURNED; RELEASE; `WorkflowFacade.cancel(instance, 'RETURNED')` | notify requester | EVT-010 (`RETURNED`) | W | 409 task not open | — | IK |
| LR-05 | RETURNED | `resubmit(edits)` | as LR-01 on edited values | requester | PENDING_APPROVAL; `submission_no+1`; RESERVE; new workflow instance | — | EVT-009 | W | as LR-01 | — | IK; key uses new `submission_no` |
| LR-06 | PENDING_APPROVAL, RETURNED | `withdraw` | requester | requester | WITHDRAWN; RELEASE if a reservation is open; cancel instance | inbox items closed (R0 EVT-018 CANCELLED) | EVT-011 (`kind=WITHDRAWN`) | W | — | — | IK |
| LR-07 | APPROVED | `cancel` | requester; `start_date > today` or policy `allow_cancel_after_start`; if policy `cancel_requires_approval` → LR-08 instead | requester | CANCELLED; REVERSAL | notify approver | EVT-011 (`CANCELLED`) | W | 422 `DOMAIN_LEAVE_CANCEL_WINDOW` | — | IK; key `req:{id}:REVERSAL` |
| LR-08 | APPROVED | `request_cancellation` | policy flag | requester | CANCELLATION_PENDING; workflow `leave.cancel_{policyCode}` | — | EVT-009 (`kind=CANCELLATION`) | W | — | — | IK |
| LR-09 | CANCELLATION_PENDING | workflow APPROVED / REJECTED | — | consumer | CANCELLED + REVERSAL / back to APPROVED | notify | EVT-011 / EVT-010 | W | — | — | inbox |
| LR-10 | APPROVED | `rollback(reason)` (HR-06) | HR `leave.request.rollback`, step-up; any date | HR | ROLLED_BACK; REVERSAL | notify employee | EVT-011 (`ROLLED_BACK`) | W | period not OPEN → arrears route | — | IK; key `req:{id}:REVERSAL` |
| LR-11 | PENDING_APPROVAL | workflow timeout (R0 EVT-017, node `onTimeout`) | policy `timeout.action` = ESCALATE (default) or AUTO_APPROVE (only if the policy allows it [BP] A3.1) | R0 JOB-011 | ESCALATE: task reassigned (R0 WF-04); AUTO_APPROVE: as LR-02 with `decided_by=SYSTEM` | notify | R0 EVT-017; EVT-010 | W (`leave.request.auto_approved`) | — | — | timer status predicate |

HR-07 "timeout rules" are expressed by generating the leave approval graph from the policy: `approval` node `slaHours = policy.timeout.hours`, `onTimeout = ESCALATE | AUTO_APPROVE` (R0 graph schema already supports both). No new workflow feature is needed.

### 5.2.6 Data change request (HR-22)

`SUBMITTED → APPROVED → APPLIED` · `SUBMITTED → REJECTED` · `SUBMITTED → WITHDRAWN` · `APPROVED → APPLY_FAILED → APPLIED` (retry).

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| DC-01 | — | `submit(fieldKey, newValue, proofObjectId?)` | field key in `ref.person_pii_fields` with `self_service_change=true`; proof required when `proof_required`; proof object PROMOTED and owned by requester; value validated by field validator (e.g. PAN format) | employee | row SUBMITTED with `proposed_value_enc` (class KEK of the field); `proposed_last4` | workflow `core_hr.data_change_approval` | — | W (no values) | 422 | — | IK |
| DC-02 | SUBMITTED | workflow APPROVED | — | consumer | APPROVED then APPLIED in the same TenantTx: `IdentityFacade.updatePersonPii(tx, personId, [{fieldKey, value}])` (decrypt → re-encrypt under the field's class) | notify | EVT-008 (`APPLIED`) | W (+ `before_hash/after_hash`) | crypto unavailable → APPLY_FAILED, retried by consumer retry | — | inbox |
| DC-03 | SUBMITTED | workflow REJECTED / `withdraw` | — | consumer / requester | REJECTED / WITHDRAWN; `proposed_value_enc` cleared (set to an empty ciphertext marker) | notify | EVT-008 | W | — | — | inbox / IK |

### 5.2.7 Ticket (TK-01, MG-03, HR-24)

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: category requires approval
  [*] --> NEW
  PENDING_APPROVAL --> NEW: approved
  PENDING_APPROVAL --> REJECTED: rejected
  NEW --> IN_PROGRESS: picked or assigned
  IN_PROGRESS --> WAITING_ON_REQUESTER
  WAITING_ON_REQUESTER --> IN_PROGRESS: requester comments
  IN_PROGRESS --> RESOLVED
  RESOLVED --> IN_PROGRESS: requester reopens within window
  RESOLVED --> CLOSED: auto close after window
  NEW --> CANCELLED: requester cancels
  PENDING_APPROVAL --> CANCELLED
  CLOSED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
```

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TK-T01 | — | `create(categoryId, formVersionId, answers, attachments)` | category ACTIVE and visible to requester; form version PUBLISHED; answers valid against form schema; attachments PROMOTED and owned by requester | requester (ES-05) or agent on behalf | ticket NEW or PENDING_APPROVAL; number from `ticket_counters` (row lock); `answers_enc`, `subject_enc`, `description_enc` (KEK-A); case member REQUESTER only when `requester_user_id` is set (R1-P3-PATCH-02); SLA due from category | workflow start when `approval_workflow_key` set (MG-03) | EVT-016 | W | 422 | — | IK |
| TK-T02 | PENDING_APPROVAL | workflow completed | — | consumer | NEW or REJECTED | notify | EVT-017 | W | — | — | inbox |
| TK-T03 | NEW, IN_PROGRESS | `assign(userId \| queueId)` | assignee is a member of the category's queue; confidential: assignee becomes case member ASSIGNEE | agent (`tickets.ticket.work`) | `assignee_user_id`, `queue_id` | notify assignee | EVT-018 | W | 422 | — | IK + version |
| TK-T04 | any open | `transition(target, comment?)` | allowed edge above; RESOLVED requires resolution note; reopen only by requester within `reopen_window_days` (category config) | agent / requester | status; `resolved_at`; SLA timers | notify requester | EVT-017 | W | 409 | — | IK + version |
| TK-T05 | any non-terminal | `comment(body, visibility, attachments)` | requester: PUBLIC only; agent: PUBLIC or INTERNAL; confidential: actor is a case member | requester / agent | `ticket_comments` (append-only, `body_enc`); WAITING_ON_REQUESTER → IN_PROGRESS when requester comments | notify other party (PUBLIC only) | EVT-019 | W | 404 for non-members of confidential cases | — | IK |
| TK-T06 | RESOLVED | `auto_close` | `resolved_at + auto_close_days` elapsed | sweep (JOB-016 family) | CLOSED | — | EVT-017 | W | — | — | status predicate |
| TK-T07 | any | `set_case_members(members)` (HR-24) | ticket confidential; actor holds `tickets.case.manage` **and** is a case member (or is the case's queue lead) | HR lead | replace `ticket_case_members` set (requester cannot be removed) | — | — | W (member list) | 422 | — | IK + version |

### 5.2.8 Policy version (CL-01, HR-12, CL-02)

`DRAFT → IN_REVIEW → APPROVED → PUBLISHED → RETIRED`; `IN_REVIEW → DRAFT` (rejected). Only DRAFT is editable. Publish requires `effective_from ≥ today`, the document object PROMOTED, and retires the previously PUBLISHED version of the same policy when the new one becomes effective. Publish with `requires_acknowledgment=true` triggers JOB-015, which creates `policy_ack_requests` (PENDING) for every employee in the audience as of publish time and on later hires (EVT-001 consumer). Acknowledgment: `PENDING → ACKNOWLEDGED` (append-only `policy_acknowledgments` row with `document_sha256`) · `PENDING → WAIVED` (HR) · `PENDING → SUPERSEDED` (newer version published).

### 5.2.9 Leave policy version (HR-04)

`DRAFT → PUBLISHED → RETIRED`. Publishing a version with `effective_from = d` closes the previous PUBLISHED version at `d` (effective-dated, no overlap). Requests and accruals resolve the version as of their date. A PUBLISHED version is immutable (trigger like R0 `workflow_version_freeze`).

### 5.2.10 Subscription (BL-01) — control plane

```mermaid
stateDiagram-v2
  [*] --> PENDING_ACTIVATION
  PENDING_ACTIVATION --> ACTIVE: mandate authenticated or Rail 3 invoice issued
  PENDING_ACTIVATION --> ABANDONED: checkout expired
  ACTIVE --> PAST_DUE: dunning
  PAST_DUE --> ACTIVE: payment received
  PAST_DUE --> SUSPENDED: grace expired
  SUSPENDED --> ACTIVE: payment received
  ACTIVE --> CANCELLED: cancel at period end reached
  SUSPENDED --> CANCELLED: tenant offboarded
  CANCELLED --> [*]
  ABANDONED --> [*]
```

| ID | From | Event | Guard | Actor | DB Mutation (control tx) | Side Effects (outside tx) | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| SB-01 | — | `checkout(planVersion, rail)` | tenant ACTIVE or TRIAL; billing account complete (GSTIN optional for B2C-style tenants; state required for place of supply); plan version PUBLISHED; Rail 1 only if projected charge ≤ mandate limit read from gateway configuration [BP] §4.5, else Rail 3 offered | tenant admin (`billing.subscription.manage`, step-up) | subscription PENDING_ACTIVATION; Rail 1: mandate CREATED | Rail 1: `IBillingGateway.createSubscription` → checkout params to client | — | platform + tenant audit | gateway unavailable → 503, row stays PENDING_ACTIVATION, retry by client | ABANDONED after 24 h `[ASSUMPTION]` | IK |
| SB-02 | PENDING_ACTIVATION | gateway `subscription.authenticated` / `.activated` (Rail 1) or first Rail 3 invoice ISSUED | event verified (BL-12) | gateway processor | ACTIVE; `current_period_*`; tenant entitlements from plan (`source=BILLING`) | R0 TL-02 if tenant TRIAL | EVT-028; R0 EVT-003 | both | — | — | `gateway_events.event_id` |
| SB-03 | ACTIVE | `change_plan(newVersion)` upgrade | new price > current price per unit | tenant admin | Upgrade: immediate — `plan_version_id`, proration invoice line (days remaining / days in period, decimal.js, ROUND_HALF_UP to 4 dp, display rounding at invoice) [BP] §4.3 | gateway update for Rail 1 | EVT-028 | both | — | — | IK |
| SB-04 | ACTIVE | `change_plan` downgrade / monthly→annual | — | tenant admin | `pending_change` set; applied at renewal (SB-05) | — | EVT-028 | both | — | clear `pending_change` | IK |
| SB-05 | ACTIVE | `renew` (period end) | — | JOB-006 | new period; apply `pending_change`; invoice (5.2.11) | Rail 1 charge by gateway schedule | EVT-028 | both | — | — | (subscription, period_start) |
| SB-06 | ACTIVE | dunning `mark_past_due` | 5.2.12 | dunning engine | PAST_DUE | R0 TL-03 `invoice_overdue` via `ControlPlaneFacade` | EVT-028; R0 EVT-001 | both | — | — | (dunning case, stage) |
| SB-07 | PAST_DUE | `grace_expired` | 7-day grace + approved extensions elapsed [BP] §4.6; `PayrollRunStateFacade.hasRunInFlight(tenant) = false` (always false until R2a) | dunning engine | SUSPENDED | R0 TL-05 → RESTRICTED (never SECURITY_LOCK) | EVT-028; R0 EVT-001 | both | in-flight payroll → deferred, retried | — | (case, stage) |
| SB-08 | PAST_DUE, SUSPENDED | `payment_received` covering overdue invoices | allocation complete | payment processor | ACTIVE | R0 TL-04 / TL-06 → ACTIVE within the kill-switch SLO | EVT-028, EVT-031 | both | — | — | payment id |
| SB-09 | ACTIVE | `cancel_at_period_end` | — | tenant admin | flag; at period end CANCELLED; entitlements revert to the free plan (`source=PLAN`) | gateway cancel (Rail 1) | EVT-028 | both | — | un-cancel before period end | IK |

Free plan tenants have a subscription row on the FREE plan version (price 0, no rail) so entitlements always derive from one place `[LLD-DECISION]`.

### 5.2.11 Invoice (BL-02, BL-04)

`DRAFT → ISSUED → PARTIALLY_PAID → PAID` · `ISSUED → OVERDUE → PARTIALLY_PAID/PAID` · `DRAFT → DISCARDED`. Amounts, lines, tax and numbers are immutable from ISSUED (trigger `control.invoice_freeze`); only status, `paid_amount`, `pdf_object_key` and `overdue_at` change afterwards. A wrong ISSUED invoice is corrected by a credit note — **not available until BL-05 (R2a)**; R1 mitigation `[LLD-DECISION]`: R1 never issues an invoice without the operator-confirmed tax configuration (OPEN-R1-04) and the plan-change rules avoid the need for credit notes; a mistaken R1 invoice is handled by a receivables `ADJUSTMENT` entry with two-person approval and is re-papered as a credit note once BL-05 ships (recorded in RK-17).

Issue (ISSUED): allocate number from `invoice_number_series` (row lock; series per supplier entity and fiscal year — GST requires sequential numbering per financial year, numbering format is configuration), compute tax: `place_of_supply = billing_account.state_code`; same state as supplier → CGST + SGST, else IGST [BP] §4.7; rates read from `control.billing_tax_rates` effective on the invoice date (values entered by operators after OPEN-R1-04; issuing fails closed with `DOMAIN_BILLING_TAX_CONFIG_MISSING` if absent); stamp `billable_rule_version` [BP] §4.2; write `receivables_ledger` `INVOICE` (+total); emit EVT-029; enqueue PDF render (JOB-027).

### 5.2.12 Dunning case (BL-09)

Rail-aware stages [BP] §4.6:

| Rail | Stage sequence | Trigger | Customer action |
|---|---|---|---|
| Rail 1 | `RETRY_1 (T+1) → RETRY_2 (T+3) → RETRY_3 (T+5) → PAST_DUE → GRACE (7 days, ≤ 2 extensions) → SUSPENDED` | gateway `payment.failed` / charge failure; T = failed charge date | retries are gateway-scheduled where the gateway supports them, otherwise `IBillingGateway.retryCharge` |
| Rail 3 | `REMINDER_DUE_MINUS (config days) → DUE → OVERDUE (escalate to billing owner) → PAST_DUE → GRACE → SUSPENDED` | invoice `due_date` (date-driven; "no failed charge event") | bank transfer recorded by operator |

Reminder offsets for Rail 3 are configuration (`billing.dunning.rail3_reminder_days`, L0 `[-7, 0, 3]` `[ASSUMPTION]` product default, operator-configurable). Grace extension: operator requests through API-098 → R0 `control.approval_requests` `action_type='GRACE_EXTENSION'` (already in the R0 CHECK) → second Super-Admin decides (R0 API-060) → `extensions_used + 1` (CHECK ≤ 2). Production use needs Super-Admin #2 (OPEN-R0-07). Resolution: payment allocated to all overdue invoices → case RESOLVED → SB-08.

### 5.2.13 Inbox item and deep-link token (ES-11, ES-06)

Inbox item: `OPEN → DONE` (source task decided/completed) · `OPEN → CANCELLED` (source cancelled) · `OPEN → REASSIGNED` (escalation/delegation: old row closed, new row OPEN for the new assignee). Rows are written only by the projector from events; the bulk-action API never writes `inbox_items` directly — it calls the owner facade, and the item closes when the owner's event arrives (read-your-write: the API response returns per-item results, and the UI removes items locally).

Deep-link token: `ISSUED → USED` (single use, `UPDATE … SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now()` — 0 rows ⇒ `AUTH_DEEP_LINK_INVALID`) · `ISSUED → EXPIRED` (24 h [BP] §6.3; cleanup JOB-017 revokes the control-plane credential mapping) · `ISSUED → VOID` (item no longer OPEN).

### 5.2.14 Import job (PA-19)

```mermaid
stateDiagram-v2
  [*] --> UPLOADED
  UPLOADED --> VALIDATING
  VALIDATING --> VALIDATED: no blocking errors
  VALIDATING --> VALIDATION_FAILED
  VALIDATED --> APPLYING: apply and not dry run
  APPLYING --> APPLIED
  APPLYING --> PARTIALLY_APPLIED: some batches failed
  APPLIED --> ROLLING_BACK: rollback batch
  PARTIALLY_APPLIED --> ROLLING_BACK
  ROLLING_BACK --> APPLIED: other batches remain
  ROLLING_BACK --> ROLLED_BACK: all batches rolled back
  VALIDATED --> [*]
  VALIDATION_FAILED --> [*]
  ROLLED_BACK --> [*]
```

Dry run = stop at VALIDATED with the row report (REQ-R1-060). Batches of ≤ 500 rows `[ASSUMPTION]` (each batch one TenantTx ≤ 5 s; sized by staging rehearsal); batch key `import:{jobId}:{batchNo}` makes re-apply a no-op. Rollback by batch id calls `ImportKindHandler.rollback(tx, batch)`: employees → VOIDED (only if EM-03 guard holds, else the row is reported `ROLLBACK_BLOCKED`); leave balances → compensating `ADJUSTMENT` ledger entries keyed `import-rb:{batchId}:{row}`; holiday calendars → delete holidays created by the batch from DRAFT calendars only.

### 5.2.15 Holiday calendar (AT-02)

`DRAFT → PUBLISHED → ARCHIVED`. Holidays are edited only in DRAFT. Changing a PUBLISHED calendar = publish a revision (new `revision_no`, same `calendar_id`): the revision becomes effective immediately for future dates; already-approved leave requests are **not** recomputed automatically — HR sees an impact list (requests whose quantity would change) and may roll back/re-request (`[LLD-DECISION]`, avoids silent ledger changes).

### 5.2.16 Generated letter (HR-11)

`REQUESTED → RENDERING → READY → ISSUED` — RENDERING ends when the PDF is stored through `StorageFacade.storeGenerated` (object QUARANTINED); the letter becomes READY only on R0 EVT-020 (object PROMOTED by the R0 scan); R0 EVT-022 → FAILED (R1-P3-PATCH-04) · `RENDERING → FAILED → RENDERING` (retry, ≤ 8) · `READY → DISCARDED` · `ISSUED → SIGNED` (only with ESIGN entitlement and an e-sign adapter; vendor OPEN-R0-03). READY letters are visible to HR only; ISSUED letters become visible to the employee (ES-03 "my documents").

### 5.2.17 Signup request (PA-17) — control plane

`SUBMITTED → EMAIL_VERIFIED → ENTITY_PENDING_REVIEW → APPROVED → PROVISIONING → COMPLETED` · `→ REJECTED` (entity unverifiable, duplicate free-tier claim, abuse) · `→ EXPIRED` (email not verified in 24 h `[ASSUMPTION]`). APPROVED inserts `control.free_tier_claims(entity_type, entity_ref)` (PK) in the same control transaction — the PK is the "one free-tier tenant per verified entity" guarantee [BP] §2.5 — then starts the R0 provisioning saga (R0 §5.2.2) with plan FREE; at COMPLETE the tenant is activated by R0 TL-01 with actor `SIGNUP` (system) instead of a Super-Admin (R0 TL-01 note: "checkout is R1").

### 5.2.18 Announcement (ES-08)

`DRAFT → SCHEDULED → PUBLISHED → EXPIRED` · `DRAFT → PUBLISHED` (publish now) · `PUBLISHED → WITHDRAWN`. Publishing triggers JOB-014 fan-out (notifications to the resolved audience, batched 500 recipients per job `[ASSUMPTION]`, `notifications` queue under the per-tenant cap).

### 5.2.19 Mandate (BL-01)

`CREATED → AUTHENTICATED → ACTIVE → (PAUSED ↔ ACTIVE) → CANCELLED`; `CREATED → FAILED`. Driven only by verified gateway events with version/timestamp ordering (BL-12): an event older than the stored `gateway_state_at` is recorded and ignored [BP] §4.8.

### 5.2.20 Webhook subscription and delivery (PA-10)

Subscription: `ACTIVE ↔ PAUSED` (admin) · `ACTIVE → DISABLED` (auto after 8 consecutive failed deliveries across ≥ 24 h `[ASSUMPTION]`; EVT-027 notifies admins) · `DISABLED → ACTIVE` (admin re-enable, test ping must succeed). Delivery: `PENDING → SENDING → SUCCEEDED` · `SENDING → RETRY_WAIT → SENDING` (R0 retry policy: 5 s × 2, ±20 %, 8 attempts) · `→ FAILED`.

### 5.2.21 Export job (HR-13, PA-19)

`QUEUED → RUNNING → READY → EXPIRED` — RUNNING ends when the CSV is stored through `StorageFacade.storeGenerated`; READY only on R0 EVT-020 for that object, R0 EVT-022 → FAILED (R1-P3-PATCH-04) — (object deleted after `exports.download_ttl_hours`, L0 72 `[ASSUMPTION]`) · `RUNNING → FAILED`. Exports run on the replica (`analytics_ro`, RLS enforced) in keyset batches, stream CSV into an encrypted Class A/B object, and require capability `DATA_EXPORT` (R0 matrix: allowed in RESTRICTED and OFFBOARDING).

## 5.3 Event Separation

R0 §5.3 rules apply unchanged (domain event in-process; integration event via outbox; audit event via `audit_pending`; operational log via OTel). R1 integration events and jobs are allocated here; payload schemas, ordering keys, consumers and retry classes are specified in Section 9.

| Event ID | Event type (`.v1`) | Producer | Payload rule |
|---|---|---|---|
| LLD-R1-EVT-001 | `core_hr.employee.hired` | core-hr | IDs, legal entity, joining date, employment type |
| LLD-R1-EVT-002 | `core_hr.employment.changed` | core-hr | employee id, record id, effective from, changed attribute names (no values for Class A/B) |
| LLD-R1-EVT-003 | `core_hr.employee.exited` | core-hr | employee id, last working date, reason code (EXITED / VOIDED) |
| LLD-R1-EVT-004 | `core_hr.reporting_line.changed` | core-hr | employee id, old/new manager employee ids, effective from |
| LLD-R1-EVT-005 | `core_hr.task.assigned` | core-hr | task id, kind (ONBOARDING / PROBATION_REVIEW), assignee user id, due, summary key |
| LLD-R1-EVT-006 | `core_hr.onboarding_case.completed` | core-hr | case id, employee id |
| LLD-R1-EVT-007 | `core_hr.probation.decided` | core-hr | review id, employee id, reviewer user id (letter requester, R1-P3-PATCH-04), outcome, new end date |
| LLD-R1-EVT-008 | `core_hr.data_change.decided` | core-hr | request id, field key, outcome (no values) |
| LLD-R1-EVT-009 | `leave.request.submitted` | leave | request id, employee id, type id, dates, quantity (DecimalString), kind (REQUEST / CANCELLATION) |
| LLD-R1-EVT-010 | `leave.request.decided` | leave | request id, decision APPROVED / REJECTED / RETURNED, decided by |
| LLD-R1-EVT-011 | `leave.request.cancelled` | leave | request id, kind WITHDRAWN / CANCELLED / ROLLED_BACK |
| LLD-R1-EVT-012 | `leave.ledger.posted` | leave | entry id, employee id, type id, kind, quantity, effective date |
| LLD-R1-EVT-013 | `leave.policy.published` | leave | policy version id, effective from |
| LLD-R1-EVT-014 | `attendance.punch.recorded` | attendance | punch id, person id, shift date, direction, source channel |
| LLD-R1-EVT-015 | `attendance.holiday_calendar.published` | attendance | calendar id, revision, year |
| LLD-R1-EVT-016 | `tickets.ticket.created` | tickets | ticket id, number, category id, requester person id, confidential flag (confidential: no category for non-members — see §9) |
| LLD-R1-EVT-017 | `tickets.ticket.status_changed` | tickets | ticket id, from, to |
| LLD-R1-EVT-018 | `tickets.ticket.assigned` | tickets | ticket id, assignee user id / queue id |
| LLD-R1-EVT-019 | `tickets.ticket.commented` | tickets | ticket id, comment id, visibility (never body) |
| LLD-R1-EVT-020 | `policy.version.published` | policy | policy id, version id, requires acknowledgment |
| LLD-R1-EVT-021 | `policy.acknowledgment.recorded` | policy | version id, person id |
| LLD-R1-EVT-022 | `policy.ack_request.created` | policy | request id, version id, person id, due |
| LLD-R1-EVT-023 | `hr_documents.letter.generated` | hr-documents | letter id, employee id, template kind, status |
| LLD-R1-EVT-024 | `comms.announcement.published` | comms | announcement id, audience hash |
| LLD-R1-EVT-025 | `data_io.import.completed` | data-io | job id, kind, status, counts |
| LLD-R1-EVT-026 | `data_io.export.ready` | data-io | job id, kind |
| LLD-R1-EVT-027 | `integrations.webhook.disabled` | integrations | subscription id, reason |
| LLD-R1-EVT-028 | `billing.subscription.changed` | billing (control outbox) | tenant id, subscription id, status, plan version id |
| LLD-R1-EVT-029 | `billing.invoice.issued` | billing (control outbox) | tenant id, invoice id, number, total (MoneyString), due date |
| LLD-R1-EVT-030 | `billing.invoice.overdue` | billing (control outbox) | tenant id, invoice id |
| LLD-R1-EVT-031 | `billing.payment.received` | billing (control outbox) | tenant id, payment id, amount, allocations |
| LLD-R1-EVT-032 | `billing.billable_snapshot.recorded` | billing (control outbox) | tenant id, date, billable count |
| LLD-R1-EVT-033 | `billing.signup.completed` | billing (control outbox) | signup id, tenant id |

Jobs allocated (specified in Section 9.3): JOB-001 leave accrual fan-out · JOB-002 leave cycle close (carry-forward/lapse) · JOB-003 leave balance verification · JOB-004 attendance-day derivation · JOB-005 billable snapshot (23:59 IST) · JOB-006 renewal and invoicing · JOB-007 dunning sweep · JOB-008 gateway reconciliation · JOB-009 import validate · JOB-010 import apply batch · JOB-011 import rollback batch · JOB-012 export run · JOB-013 letter render · JOB-014 announcement fan-out · JOB-015 policy acknowledgment requests · JOB-016 core-HR daily sweep (activation, exit, probation reminders, onboarding reminders, ticket auto-close) · JOB-017 deep-link cleanup · JOB-018 webhook delivery · JOB-019 inbox projector · JOB-020 request-index projector · JOB-021 custom-field-values rebuild · JOB-022 directory projector · JOB-023 tenant health snapshot · JOB-024 fair-share dispatcher · JOB-025 signup expiry · JOB-026 partition maintenance (R1 tables) · JOB-027 invoice PDF render · JOB-028 gateway event processor · JOB-029 webhook fan-out.

Audit actions follow R0 grammar `{module}.{resource}.{action}` (e.g. `leave.request.approve`, `core_hr.pii.reveal`, `tickets.case.read`). Audit rows are never used as integration events and vice versa.

## 5.4 Domains

### 5.4.1 LLD-R1-DOM-001 core-hr

- **Aggregates:** `Employee` (root: status machine 5.2.1, `person_id`, employing `legal_entity_id`, `employee_no`, `joining_date`, exit fields, probation fields, `custom_fields`); `EmploymentRecord` (child timeline, 5.2.2: org unit, location, cost centre, manager employee, job title, grade, employment type, work mode); `OnboardingCase` (+ tasks); `ProbationReview`; `DataChangeRequest`; `OnboardingTemplate` (versioned).
- **Value objects:** `EmployeeNo` (config `core_hr.employee_no` {mode: MANUAL|AUTO, prefix, padding}); `EffectivePeriod` [from, to); `EmploymentType` — `[LLD-DECISION]` closed list `PERMANENT | FIXED_TERM | INTERN | APPRENTICE | CONSULTANT` stored as text + CHECK (additive expansion); legal treatment per type is not inferred.
- **Domain services:** `ReportingLineService` (implements R0 `ReportingLinePort`: `managerOf(personId, levels, asOf)`, `managerChain(personId, asOf, maxDepth=15)`, `directReports(personId, asOf)`, `isInReports(managerPersonId, subjectPersonId, asOf)`), `ApproverResolver` (implements R0 `ApproverResolverPort.manager(subjectPersonId, levels)` via `managerOf`), `AvailabilityService` (implements R0 `AvailabilityPort.isAvailable(personId, at)` = not on approved leave covering `at` (via `LeaveFacade.onLeave`) and no active out-of-office window (via `InboxFacade.oooActive`)), `BillableCounter` (`countBillable(date)` per §5.4.9 rules), `DirectoryProjector`.
- **Application services:** hire, change, correct, exit, cancel exit, reveal PII field, submit/withdraw data change, onboarding commands, probation commands, team dashboard queries.
- **Repositories:** `EmployeeRepository`, `EmploymentRecordRepository`, `OnboardingRepository`, `ProbationRepository`, `DataChangeRepository`, `DirectoryRepository` (all inside TenantTx).
- **Policies / invariants:**
  - one non-terminal employee per `(person, legal entity)`; `employee_no` unique per tenant;
  - employment records never overlap and the first starts at `joining_date`; the open record's `effective_from ≤ today` for ACTIVE employees;
  - the manager is an ACTIVE or PRE_JOIN employee of the same tenant as of the effective date, never the employee itself, and no cycle exists (depth ≤ 15 `[ASSUMPTION]` sized for typical org depth; deeper chains fail with `DOMAIN_REPORTING_DEPTH`);
  - Class A/B identifiers (PAN, Aadhaar, bank account, address, personal phone) live only in `person_pii` (R0 ADR-006, [BP] §1.4); `employees` holds none;
  - free-tier cap: `QuotaService.consume(tx, 'max_active_employees', '1')` on transition into ACTIVE (and on PRE_JOIN when `joining_date ≤ today`); release `'-1'` on EXITED/VOIDED.
- **Algorithms:**
  - *Reports set* (REPORTS scope, R0 §5.4.3): `isInReports` walks **up** from the subject (`managerChain`, ≤ 15 hops, one indexed lookup per hop on `employment_records_manager_idx`) — no closure table. Results cached `t:{tid}:rl:{subjectPersonId}:{asOfDate}` in `redis-cache` (TTL 60 s, invalidated by EVT-004) `[LLD-DECISION]`.
  - *Directory search* — names are Class A (R0 `persons.display_name_enc`), so plaintext name search is impossible by design. `[LLD-DECISION]` `directory_entries.name_token_bidx bytea[]` holds HMAC-A blind indexes (R0 `CryptoFacade.blindIndex`, field key `directory.name_token`) of every normalized name token **and every token prefix of length 3..12** (Unicode NFKC, case-folded; Devanagari kept as is); query terms (≥ 3 chars) are blind-indexed the same way and matched with `name_token_bidx @> ARRAY[$1]` on a GIN array index. Non-sensitive attributes (employee number, job title, org unit name, location name — Class C) go into `search_tsv tsvector` (`simple` configuration) with a GIN index; `attributes jsonb` with `jsonb_path_ops` GIN is the single place the Blueprint allows such an index [BP] §3.3. Results (≤ 50) decrypt display names through the DEK cache. Trade-off recorded: prefix blind indexes reveal equality of name prefixes within one tenant to someone holding database access; accepted because the index is keyed per tenant and Class A HMAC keys are shredded with KEK-A (R0 §5.4.9).
  - *Org chart* (HR-18): `GET /api/v1/org-chart?root&asOf&depth≤5` returns nodes built from `employment_records` as of date; each node is filtered through `AuthorizationFacade` (`core_hr.org_chart.read`; nodes outside the caller's scopes are returned as `{masked: true}` placeholders so the tree shape is kept without names) `[LLD-DECISION]`.
- **External dependencies:** none (identity, crypto, storage through R0 facades).
- **Ownership:** Core HR & Workflow squad.

### 5.4.2 LLD-R1-DOM-002 leave

- **Aggregates:** `LeaveType` (code, unit `DAY`, paid flag — read by payroll in R2a as LOP signal, status); `LeavePolicy` (header) with `LeavePolicyVersion` (rules, 5.2.9); `LeavePolicyAssignment` (policy ↔ scope); `LeaveRequest` (5.2.5); `LeaveAccount` (per employee × leave type: the ledger stream + `leave_balances` projection — the consistency boundary for balance checks).
- **Value objects:** `LeaveQuantity` (decimal.js, 4 dp, `NUMERIC(10,4)`); `DayPart` (`FULL`, `FIRST_HALF`, `SECOND_HALF`); `LeaveCycle` (`CALENDAR_YEAR` | `FISCAL_YEAR` of the employing legal entity, R0 `legal_entities.fiscal_year_start_month`).
- **Policy rules schema** (Zod `LeavePolicyRulesV1`, stored in `leave_policy_versions.rules`, all values tenant configuration — nothing statutory is seeded):
  - `eligibility`: `{ employmentTypes[], minServiceDays?, legalEntityIds?, locationIds? }`
  - `accrual`: `{ mode: NONE | UPFRONT | PERIODIC, frequency?: MONTHLY | QUARTERLY | HALF_YEARLY | ANNUAL, amountPerPeriod: DecimalString, creditOn: PERIOD_START | PERIOD_END, prorateOnJoin: boolean, prorateBasis: CALENDAR_DAYS }`
  - `carryForward`: `{ enabled, maxDays?: DecimalString, expiresAfterMonths?: int }`
  - `caps`: `{ maxBalance?, maxPerRequest?, minPerRequest?, minNoticeDays?, maxRequestsPerCycle?, allowNegative: boolean, negativeLimit?: DecimalString }`
  - `dayCounting`: `{ excludeWeeklyOffs: boolean, excludeHolidays: boolean, sandwich: NONE | INCLUDE_ENCLOSED_OFF_DAYS, halfDayAllowed: boolean }`
  - `attachmentRequiredAfterDays?: DecimalString`
  - `approval`: `{ levels: 1..3 (MANAGER rule), timeout: { hours: int, action: ESCALATE | AUTO_APPROVE } , cancelRequiresApproval: boolean, allowCancelAfterStart: boolean }`
- **Domain services:** `LeaveLedger.post(tx, entry)` (only writer of ledger rows: registry insert → entry insert → projection update; idempotent on `entry_key`), `QuantityCalculator` (working days via `AttendanceFacade.calendarFor(locationId, year)` and weekly-off config `attendance.weekly_off` (L2 per location, L0 `["SUN"]` `[ASSUMPTION]` product default)), `AccrualEngine`, `CycleCloser`, `PolicyResolver` (most specific assignment wins: EMPLOYEE > ORG_UNIT (nearest ancestor) > LOCATION > LEGAL_ENTITY > TENANT; same-level tie → 422 at assignment time), `ApprovalGraphFactory` (creates the policy's own system definitions `leave.request_{policyCode}` / `leave.cancel_{policyCode}` and publishes a new version of each at every policy-version publication — HR-07, R1-P3-PATCH-01).
- **Invariants:**
  - balance = Σ ledger for (employee, type) [BP] §1.4; `leave_balances` equals that sum after every committed transaction (verified nightly by JOB-003; drift → alert + rebuild from ledger, never the reverse);
  - ledger rows are append-only (REVOKE + trigger, §6.2); every row carries a unique `entry_key`;
  - a request's reservation is released exactly once (keys `req:{id}:RELEASE:{submission_no}`);
  - no two non-terminal requests of one employee overlap in time (checked under the per-employee advisory lock `hashtextextended(tenant||employee, 0)` taken before the per-type lock — lock order employee → type, documented in §8);
  - `PeriodStateFacade.stateFor` called before every ledger post (R0 constraint 11).
- **Algorithms:**
  - *Accrual* (JOB-001, monthly on day 1 at 01:00 IST per tenant, plus on-demand API-034): for each ACTIVE employee × assigned type with `accrual.mode=PERIODIC` and a period boundary in the run window: `amount = amountPerPeriod`, prorated on join as `amountPerPeriod × (days employed in period ÷ days in period)` with decimal.js (precision 20, ROUND_HALF_UP to 4 dp [BP] §1.3); skip if `caps.maxBalance` would be exceeded (post up to the cap); `entry_key = accrual:{policyVersionId}:{employeeId}:{leaveTypeId}:{periodStart}`. One TenantTx per 200 employees `[ASSUMPTION]` (keyset), keeping each ≤ 5 s.
  - *Cycle close* (JOB-002 on cycle start): `carry = min(available, carryForward.maxDays)`; post `LAPSE −(available − carry)`; carried units expire after `expiresAfterMonths` by a later `LAPSE` keyed `expire:{employee}:{type}:{cycleStart}`.
  - *Quantity*: iterate dates in [start, end]; per date: weekly off / holiday (from the location calendar as of that date) / working; apply sandwich; half-day edges; result `Decimal`.
- **Events:** EVT-009..013. **External dependencies:** none.

### 5.4.3 LLD-R1-DOM-003 attendance

- **Aggregates:** `AttendancePunch` (append-only fact, Blueprint §6.2 columns + `direction`); `AttendanceDay` (derived, recomputable); `HolidayCalendar` (+ holidays, assignments, revisions); `OptionalHolidaySelection`.
- **Punch rules (AT-01):** web/PWA punch `POST /api/v1/attendance/punches {clientEventId, clientTs, direction}`; `server_received_at = now()` is authoritative [BP] §6.2; `skew_flag = |client_ts − server_received_at| > attendance.skew_threshold_minutes` (L0 5 [BP] "default 5 minutes"); `source_channel ∈ {WEB, PWA}` in R1 (`IMPORT` via data-io); `shift_date` = local date at the employee's location time zone as of the punch (no shifts in R1); `effective_period` = month of `shift_date` (the payroll period key used by R2a); `geo_point`, `geo_accuracy_m`, `is_mock_location`, device and attestation columns stay NULL in R1; `quarantine_reason` NULL unless the capability matrix says `QUARANTINE` (`OFFLINE_PUNCH_INGEST` mode in RESTRICTED/SECURITY_LOCK — web punch in RESTRICTED is a WRITE and is denied by `TenantGuard`, so R1 never quarantines web punches; the column is used from R2a/R3).
- **Direction** `[LLD-DECISION]`: Blueprint §6.2 lists no direction column; R1 adds `direction text CHECK (IN, OUT, UNSPECIFIED)` because a web punch knows it; devices that do not (R3 biometric) send `UNSPECIFIED` and pairing falls back to first/last.
- **Dedupe:** `attendance_punch_keys (tenant_id, client_event_id)` PK, inserted in the same TenantTx before the punch (LLD-R1-ADR-005); duplicate → 200 with the original punch (`DUPLICATE` per [BP] §6.2 sync protocol vocabulary).
- **Attendance day derivation (JOB-004)** — rule 1 [BP] §6.2 "derived, recomputable table built from punches by an idempotent job": key (employee, date); inputs: punches of the day, approved leave (`LeaveFacade.leaveOn`), holiday and weekly off; output `status ∈ {PRESENT, INCOMPLETE, ABSENT, ON_LEAVE, HALF_DAY_LEAVE, HOLIDAY, WEEKLY_OFF, NOT_EMPLOYED}`, `first_in`, `last_out`, `worked_minutes` (from paired IN/OUT, else last − first), `derivation_version`; recomputed on EVT-014, EVT-010/011, EVT-015 and nightly for yesterday; upsert by key (it is a projection, not a ledger). Thresholds that turn minutes into half/full days are **not** applied in R1 (R2a attendance depth); `PRESENT` = at least one IN (or any punch when direction is UNSPECIFIED) `[LLD-DECISION]`.
- **Period routing:** each punch insert calls `PeriodStateFacade.stateFor(ctx, legalEntityId, effective_period)`; non-OPEN → `quarantine_reason='PERIOD_LOCKED'` and `ArrearsRoutingPort.route` (R2a) [BP] §6.2 rule 3.
- **Holiday calendars (AT-02):** calendar per legal entity and year, assigned to locations (one active calendar per location per year); holiday `kind ∈ {MANDATORY, OPTIONAL, RESTRICTED}`; `RESTRICTED` holidays count against `restricted_quota` per employee per calendar year (selection table, counted under the employee advisory lock); `OPTIONAL` holidays are informational choices with an optional quota `optional_quota`. Per-state calendars [BP] §11.11 are modelled by assigning a state-specific calendar to the locations in that state.
- **Events:** EVT-014, EVT-015.

### 5.4.4 LLD-R1-DOM-004 inbox

- **Read model** [BP] §6.3: `inbox_items(tenant_id, assignee_user_id, kind, ref_type, ref_id, state, due_at, created_at, summary)` + `queue`, `actions`, `source_event_id`, `priority`, `version`. Projector JOB-019 consumes R0 EVT-015 (task created), EVT-016 (completed), EVT-017 (escalated), EVT-018 (instance completed/cancelled) and R1 EVT-005, EVT-022 (acknowledgment), EVT-016..018 (tickets assigned to a user). `summary` = `{key, params}` with Class C params only (e.g. `{"key":"inbox.leave.approval","params":{"leaveTypeCode":"CL","days":"2.0000","startDate":"2026-12-12"}}`); requester names are resolved at read time through `IdentityFacade` (masked by field policy).
- **Query (300 ms p95 for 40 items, [BP] §8.3):** one indexed keyset query on `inbox_items_assignee_idx (tenant_id, assignee_user_id, state, due_at, id) WHERE state='OPEN'` (LIMIT 50) + one batched display-name decrypt (≤ 40 distinct persons, DEK cache) + queue items for queue members (`workflow_tasks_queue_idx`, R0). No per-item facade calls on the list path. Budget: ≤ 3 SQL round trips, measured by TEST-079 against the OPEN-R1-06 load profile.
- **Bulk action** (API-043): input ≤ 50 items `{itemId, action, comment?}` + `Idempotency-Key`; each item executed in its **own** TenantTx through `InboxActionRegistry.handlerFor(ref_type)` (leave → `LeaveFacade.decide`, workflow tasks → `WorkflowFacade` decision (R0 API-041 semantics), tickets → `TicketFacade.approve`), with per-item idempotency key `{bulkKey}:{itemId}`; response lists `{itemId, result: OK | FAILED, error?: ProblemCode}` per item — one failure never blocks the rest [BP] A3.2. Concurrency 4 per request `[ASSUMPTION]`.
- **Out-of-office** (ES-11): `out_of_office_windows(user, starts_at, ends_at, delegate_user_id?, note)`; `AvailabilityPort` reports unavailable inside a window; when a delegate is set, the inbox service creates an R0 delegation through the additive facade method `WorkflowFacade.createDelegation(tx, {delegatorUserId, delegateUserId, startsAt, endsAt, definitionKeys: null})` and revokes it when the window is deleted (candidate compatible extension, §19).
- **Deep links** (REQ-R1-085): composed when a notification for an approval item is sent (email/push): secret = 256-bit random; `control.credential_mappings(credential_kind='DEEP_LINK_KEY', secret_sha256, tenant_id, expires_at = now()+24 h)` (R0 table, ADR-005) and tenant row `deep_link_tokens(credential_mapping_id, inbox_item_id, action, user_account_id, step_up_required, expires_at)`. `step_up_required = true` when the underlying decision requires step-up (workflow node `requiresStepUp`) or the action is classified high-risk by the owner handler. URL `https://{app-host}/l/{secret}` — the secret never appears in logs (path redaction rule in the OTel masking processor). Execution is single-use (5.2.13); the action runs with `TenantContext{actor: USER(user_account_id), source: CREDENTIAL_MAPPING}`; step-up tokens require an authenticated session with `amr ∋ mfa` and `auth_time` ≤ 10 min for the same user, else 401 `AUTH_STEP_UP_REQUIRED`.
- **Request index** (ES-04): `request_index(requester_person_id, ref_type, ref_id, title_key, status, updated_at)` from EVT-009..011, EVT-016/017, data-change events; `GET /api/v1/me/requests` keyset by `updated_at DESC`.
- **Dashboard BFF** (ES-01, API-049): composes `LeaveFacade.balances(self)`, inbox counts, `AttendanceFacade.today(self)`, upcoming holidays, latest announcements, pending acknowledgments — each with a 300 ms timeout and partial-result semantics (`sections[].status = OK | UNAVAILABLE`).

### 5.4.5 LLD-R1-DOM-005 tickets (LLD-R1-ADR-002)

- **Aggregates:** `Ticket` (root; 5.2.7; owns comments, events, case members); `RequestCategory` (+ `RequestFormVersion`, versioned like workflow versions: DRAFT → PUBLISHED → RETIRED, published immutable, tickets pin `form_version_id`); `TicketQueue` (+ members).
- **Form schema** (`RequestFormSchemaV1`): ordered fields `{key, type: TEXT | LONG_TEXT | NUMBER(string) | DATE | BOOLEAN | PICKLIST | MULTI_PICKLIST | ATTACHMENT | EMPLOYEE_REF, required, validation, label_i18n, piiClass?: A|B}` ≤ 40 fields `[ASSUMPTION]`; answers stored encrypted as one ESDK message (`answers_enc`, KEK-A), never queried; reportable data goes through `custom_fields` on `tickets` (R0 registry entity `tickets`).
- **Visibility model (ADR-002):** a non-confidential ticket is readable by its requester (SELF), by agents of its queue (`tickets.ticket.work` in a scope covering the requester), and by `tickets.ticket.read` holders in scope. A **confidential** ticket (`confidential = true`, set by category `confidential=true` or by HR on intake) is readable only by principals listed in `ticket_case_members` — scope-based permissions do not apply. Enforcement: every ticket query joins `ticket_case_members` for confidential rows inside the repository (`WHERE NOT t.confidential OR EXISTS (member)`), so list, read, comment, export and reports share one predicate; the inbox projector creates items only for members; events about confidential tickets carry no category or subject; webhooks exclude confidential tickets entirely. No new R0 scope value is added (§19).
- **SLA:** category config `{firstResponseHours?, resolutionHours?}` → R0 workflow-style timers are not used; tickets own `ticket_sla_due_at` columns swept by JOB-016 (escalation notification to the queue lead) `[LLD-DECISION]` (keeps tickets independent of approval graphs; R4 ITSM extends the same columns).
- **Numbering:** `ticket_counters(tenant_id, prefix)` row locked `FOR UPDATE` in the create transaction; format `{prefix}-{seq}` (prefix per category queue, e.g. `HR-1042`).
- **Events:** EVT-016..019. **Facade for R4:** `TicketFacade.create/transition/comment/get` with `ticketType` discriminator reserved (`REQUEST` in R1; `INCIDENT`, `PROBLEM`, `CHANGE` added by R4 via CHECK expansion).

### 5.4.6 LLD-R1-DOM-006 policy

- **Aggregates:** `Policy` (code, title i18n, category, owner org unit); `PolicyVersion` (5.2.8; document object (`policy.document` purpose, stored as Class B — R0 upload purposes allow only A, B or PUBLIC, and a company policy is not public `[LLD-DECISION]`), summary, `requires_acknowledgment`, `ack_due_days`, audience rule, approval instance); `AckRequest`; `Acknowledgment` (append-only fact).
- **Audience rule** (shared with comms, `AudienceRuleV1`): `{ all: true } | { legalEntityIds?, locationIds?, orgUnitIds? (includes descendants as of evaluation date), employmentTypes? }` — evaluated against `employment_records` as of the evaluation instant. Stored with its SHA-256 for audit.
- **Acknowledgment record:** `(version_id, person_id, acknowledged_at, method WEB|DEEP_LINK, document_sha256, client_ip_enc (KEK-B))`; unique per (version, person); immutable.
- **HR-12 / CL-02 report:** counts and lists by status (PENDING / ACKNOWLEDGED / WAIVED / SUPERSEDED) per org unit/location, CSV via export job.

### 5.4.7 LLD-R1-DOM-007 hr-documents

- **Aggregates:** `DocumentTemplate` (kind `OFFER | APPOINTMENT | CONFIRMATION | EXTENSION | GENERIC` [BP] HR-11 names the first three) with versions per locale (`en`, `hi` [BP] §6.7); `GeneratedLetter` (5.2.16); `EmployeeDocument` (ES-03).
- **Merge:** logic-less Mustache (R0 notification template rule: no executable helpers); allowed merge fields declared per template kind in `packages/contracts/letters` (e.g. `employee.displayName`, `employee.employeeNo`, `employment.jobTitle`, `employment.location.name`, `legalEntity.legalName`, `probation.endDate`, `custom.*` reportable fields); salary fields are **not** available in R1 (payroll is R2a). The doc-worker fetches merge data itself inside a TenantTx through facades (job payload = IDs only, R0 constraint 8), renders HTML → PDF, encrypts (Class A, purpose `hr_documents.letter`) and stores it through `StorageFacade.storeGenerated`, which runs the unchanged R0 pipeline server-side (SO-01 initiate → encrypted upload to quarantine → SO-02 complete → R0 ClamAV + SHA-256 + magic-byte scan → SO-03 PROMOTED); no scan exemption exists; the object's `created_by` is the letter's `requested_by_user_id` (R1-P3-PATCH-04). Template HTML is also sanitized at template save.
- **Employee documents:** upload purposes `hr_documents.employee_document` (Class A, owner self or HR), categories `ID_PROOF | EDUCATION | EXPERIENCE | LETTER | OTHER`; visibility `EMPLOYEE_AND_HR | HR_ONLY`; downloads via R0 API-051 with `StorageFacade.authorize` delegating to `HrDocumentsAuthorizer`.

### 5.4.8 LLD-R1-DOM-008 comms

- **Aggregate:** `Announcement` (5.2.18): title/body per locale (Markdown subset, sanitized, ≤ 20 000 chars), audience rule (§5.4.6), `publish_at`, `expires_at`, `pinned`, `channels` (IN_APP always; EMAIL/PUSH_WEB optional), `category` (GENERAL).
- **Feed query:** announcements PUBLISHED, not expired, whose audience contains the caller as of now (`AudienceEvaluator` with the caller's current employment record), pinned first then `publish_at DESC`, keyset.
- **Notifications:** non-critical, category GENERAL → suppressed per capability `OUTBOUND_NOTIFY_NONCRITICAL` (R0 §5.4.11) and per preferences (PA-08).

### 5.4.9 LLD-R1-DOM-009 billing (control plane, LLD-R1-ADR-001)

- **Placement:** all billing tables live in `control` (Class C, `control_rw` DML / `platform_ro` SELECT; added to the LLD-R0-ADR-002 allowlist by listing tables — no `app_rw` grant, no BYPASSRLS). Tenant-facing billing APIs run in `api` under the tenant JWT but read/write billing rows through `BillingFacade` on the control pool, keyed by the **verified** `ctx.tenantId` (never from input).
- **Aggregates:** `BillingPlan` + `PlanVersion` (prices, included modules, SAC, period, effective-dated; values come from OPEN-R1-01 / OPEN-R1-04 as operator-entered configuration); `BillingAccount` (customer GSTIN, state code, billing entity name, billing contacts (Class C key), PO reference, credit period); `Subscription` (5.2.10); `Mandate` (5.2.19); `Invoice` + lines (5.2.11); `Payment` + allocations; `ReceivablesLedger` (append-only); `BillableSnapshot`; `DunningCase` (5.2.12); `GatewayEvent`; `SignupRequest` (5.2.17); `FreeTierClaim`; `SupplierEntity` and `TaxRate` (configuration).
- **IBillingGateway** (port, [BP] §4.5 names it):

```ts
export interface IBillingGateway {
  readonly provider: 'razorpay' | 'stripe';                         // stripe = R3 (BL-10)
  railLimits(): Promise<{ rail1MaxPerCharge: MoneyString | null }>; // from gateway configuration, never hard-coded [BP] §4.5
  createCustomer(a: { tenantId: string; name: string; email: string; gstin?: string }): Promise<{ customerRef: string }>;
  createSubscription(s: { customerRef: string; planRef: string; quantity: string; startAt?: string }): Promise<{ subscriptionRef: string; checkout: CheckoutParams }>;
  updateSubscription(s: { subscriptionRef: string; planRef?: string; quantity?: string; prorate: boolean }): Promise<void>;
  cancelSubscription(s: { subscriptionRef: string; atPeriodEnd: boolean }): Promise<void>;
  createInvoiceCharge(c: { subscriptionRef: string; invoiceId: string; amount: MoneyString; idempotencyKey: string }): Promise<{ chargeRef: string }>;
  retryCharge(c: { chargeRef: string; idempotencyKey: string }): Promise<void>;
  verifyWebhook(rawBody: Buffer, headers: Record<string, string>): Promise<VerifiedGatewayEvent>;   // signature FIRST [BP] §4.8
  fetchSubscription(ref: string): Promise<GatewaySubscriptionState>;  // reconciliation
  listPayments(r: { from: string; to: string; cursor?: string }): Promise<{ items: GatewayPayment[]; next?: string }>;
  // Rail 2 (virtual accounts, BL-03) methods are added in R2a; additive.
}
```

- **Billable snapshot** (BL-11, [BP] §4.2): JOB-005 at 23:59 IST per tenant: an employee counts if their record is active at the snapshot instant; excluded: records created and deactivated (VOIDED or EXITED) within 24 hours with no payroll run or payslip (R1 has no payroll, so the "no payslip" part is always true); exited employees remain billable until the payroll for their last month is SETTLED — R1 has no payroll, so the treatment of exited employees of tenants without payroll is **OPEN-R1-07** (Product Owner); the R1 binding of `BillableExitPort.stillBillable(personId, date)` returns `true` through the end of the exit month as an `[LLD-DECISION — TEMPORARY]` until OPEN-R1-07 is decided. Period count = max daily snapshot; `rule_version` (`BILLABLE-1`) stored on snapshots and invoices. Count runs in a read-only TenantTx (`CoreHrFacade.countBillable(date)`), then a separate control transaction upserts `control.billable_snapshots` (unique tenant+date; immutable once referenced by an issued invoice).
- **Free tier** (BL-11, [BP] §4.1, §2.5): FREE plan version → modules (provisionally `CORE_HR`, `LEAVE`, `ATTENDANCE` — OPEN-R1-02) and quota `max_active_employees = 25` [BP] ("Maximum 25 billable employees"). Over the cap: hires/activations are refused (`QUOTA_EXCEEDED`), everything else works; nothing is deleted [BP] §2.5.
- **Plan changes** [BP] §4.3: upgrade immediate with a prorated charge line on the next invoice (or an immediate invoice for Rail 3 when the operator chooses); downgrades and monthly → annual at renewal. Because downgrades never apply mid-period, R1 never owes the customer a difference — no credit note is needed before BL-05 `[DERIVED]`.
- **Rail 1 fallback** [BP] §4.5: if the charge exceeds `railLimits().rail1MaxPerCharge`, the subscription is switched to Rail 3 for that invoice (Rail 2 is BL-03, R2a) `[DERIVED]`; the tenant admin is notified.
- **Signup and anti-abuse** (PA-17, [BP] §2.5): public signup with email verification; legal entity proof (PAN or GSTIN or verified corporate domain) through `EntityVerificationPort.verify({type, ref, evidenceObjectId?}) → VERIFIED | REJECTED | PENDING_REVIEW` — R1 binding = manual Super-Admin review adapter (API-100); a vendor adapter only after OPEN-R1-05. Rate limits per IP, email domain and payment instrument fingerprint (`redis-control` sliding windows `rl:signup:{dim}:{hash}`; thresholds are configuration `billing.signup.limits`, L0 values `[ASSUMPTION]` tuned in staging) and `control.signup_requests` holds only salted hashes of those dimensions (Class C).
- **Gateway events** (BL-12, [BP] §4.8): `verifyWebhook` first; insert `control.gateway_events (provider, event_id)` PK — conflict ⇒ replay no-op; ordering: each mutable gateway-backed row keeps `gateway_state_at` (event `created_at`) and `gateway_seq` where the provider supplies one; an event older than the stored marker is stored with `status=IGNORED_STALE`. Reconciliation JOB-008 daily 03:00 IST `[ASSUMPTION]`: `fetchSubscription` / `listPayments` for the previous day vs `subscriptions`/`payments`/`receivables_ledger`; discrepancies written to `control.billing_reconciliation_items` (see §6.2, DB-081) and alerted; never auto-corrected.
- **Money:** `NUMERIC(15,4)` line values, `NUMERIC(20,4)` totals, decimal.js, `MoneyString` on the wire; tax computed per line, rounded per line with ROUND_HALF_UP to 2 dp for display/payable amounts `[ASSUMPTION — confirm with tax advisor under OPEN-R1-04]`, stored with the rule applied [BP] §1.3 ("display rounding and payable rounding are separate, and the rule that was applied is stored").

### 5.4.10 LLD-R1-DOM-010 data-io

- **Import framework:** `ImportKindHandler` registry (owners register): `{ kind, templateSchema (Zod row schema), validate(ctx, rows) → RowResult[], apply(tx, batch) → AppliedRef[], rollback(tx, batch) }`. R1 handlers: `employees` (core-hr), `leave_balances` (leave: posts `OPENING` ledger entries keyed `import:{batchId}:{row}`), `holiday_calendars` (attendance). The other Blueprint kinds (salary structures, opening balances, YTD payroll and tax, PF and UAN, assets, loans [BP] §6.6) are accepted by the CHECK but have no handler until their release (`DOMAIN_IMPORT_KIND_NOT_AVAILABLE`).
- **Pipeline:** upload CSV/XLSX via R0 storage (purpose `data_io.import_file`, Class A) → API-073 creates job (`dry_run` flag, `template_code`) → JOB-009 streams the file in the `imports` queue (worker, never `api` — Law 7), maps columns through the template (`ref.import_templates`), validates rows, writes `import_row_results` (row number, status, error codes, column names — never cell values for Class A/B columns) → VALIDATED → (apply) JOB-010 per batch → APPLIED. Re-running a batch is a no-op (batch key).
- **Competitor templates** (REQ-R1-062): `ref.import_templates` rows map a source format's columns to the EMS row schema. R1 ships the EMS-native template; which competitor formats are supported is **OPEN-R1-08** (Product Owner) — required for the R1 exit criterion.
- **Exports and reports:** `ReportDefinition` registry (`headcount`, `joiners_leavers`, `leave_balances`, `employee_master`, `policy_acknowledgments`) with typed parameters; synchronous paged JSON for the screen (replica, `analytics_ro`, ≤ 200 rows per page) and async CSV export (JOB-012, `exports` queue, keyset batches of 1 000 `[ASSUMPTION]`, CSV encrypted as Class A object, download TTL). Reports apply authorization scopes to rows (e.g. HR viewer limited to their org units) and the field policy to columns (masked unless clearance) — the same rules as the APIs.

### 5.4.11 LLD-R1-DOM-011 integrations (LLD-R1-ADR-003)

- **API keys** (reuses LLD-R0-ADR-005 unchanged): secret = `ems_live_` + 256-bit base62; `control.credential_mappings(credential_kind='API_KEY', secret_sha256, prefix, tenant_id, expires_at)`; tenant row `api_keys(credential_mapping_id, name, permissions text[] (subset of the creator's permissions at creation, re-checked on use: a key never exceeds its creator's current permissions — if the creator loses a permission the key loses it too), scope_type/scope_id, expires_at ≤ 1 year, status, last_used_at)`. Request principal: `TenantContext{actor: {type: SYSTEM, id: 'apikey:{id}'}, source: CREDENTIAL_MAPPING}` — no new actor type (R0 enum frozen); audit `source_channel='API'`. Rate-limit tier = tenant plan tier (R0 §11.2). Keys cannot call step-up permissions, platform routes, `identity.*`, `authz.*`, `billing.*` or `integrations.*` `[LLD-DECISION]`.
- **Webhook subscriptions:** `url` (https, port 443, no credentials in URL, host resolves only to public addresses), `event_types` from `ref.webhook_event_types` (public subset: employee hired/changed/exited, leave request submitted/decided/cancelled, ticket created/status changed (non-confidential only), announcement published, import completed), signing secret in the managed secret store (`secret_ref`; OPEN-R0-03 vendor), status 5.2.20.
- **Delivery:** JOB-029 consumes each listed event and inserts one `webhook_deliveries` row per matching ACTIVE subscription (inbox-deduped); JOB-018 sends on the `notifications` queue through the egress proxy: `POST` JSON `{id, type, version, occurredAt, tenantId, data}` (IDs + Class C only), headers `EMS-Webhook-Id`, `EMS-Webhook-Timestamp`, `EMS-Signature: v1=hex(HMAC-SHA256(secret, timestamp + "." + body))`; timeout 10 s, no redirects, response body ignored beyond 4 KiB; 2xx = success; retries per R0 policy; per-subscription ordering is **not** guaranteed (documented for integrators; `occurredAt` + event id let them order).

### 5.4.12 R0 module extensions

| R0 module | R1 extension | Contract effect |
|---|---|---|
| notification (PA-08) | `notification_preferences(user, category, channel, enabled)`; implements `NotificationPreferencePort.isEnabled(userId, category, channel)`; `critical` templates ignore preferences (R0 rule); defaults: everything enabled | new table; port implementation |
| config (PA-25, custom fields) | namespaces `locale` (`languages[]`, `default_locale`, `date_format`, `number_format: INDIAN_GROUPING | INTERNATIONAL`), `core_hr`, `leave`, `attendance`, `tickets`, `billing`, `exports`; fiscal year stays on `legal_entities.fiscal_year_start_month` (R0), time zone on `locations.time_zone` (R0); `custom_field_values` table + `CustomFieldFacade.project(tx, entity, entityId, values)` (additive method) writing reportable values synchronously in the owner's TenantTx; JOB-021 rebuilds on R0 EVT-021 | new namespaces, table, additive facade method |
| control-plane (PA-14, PA-11) | console screens over R0 APIs; `GET /platform/tenants/{id}/usage` (API-093); health snapshots (DB-072, JOB-023, API-101) | new table and read APIs |
| eventing (PA-30) | fair-share dispatcher (JOB-024) for `imports` and `exports`: `EnqueueService.enqueue` keeps its frozen signature; for these two classes it parks the job in a per-tenant Redis list `q:fair:{class}:{tenantId}` and the dispatcher moves jobs round-robin across tenants into BullMQ while `q:sem:{class}:{tenantId}` < cap (config `platform.concurrency.{class}`, L1 by plan tier) — BullMQ Pro groups are not required `[LLD-DECISION]` | internal; no contract change |
| web (ES-12) | PWA manifest, service worker (shell cache, offline page — no offline data writes in R1), Web Push subscribe via R0 API-043 | none |

---

# 6. Database, Tenant Isolation & Migrations

## 6.1 ER Diagram & Plane Assignment

R0 plane rules (R0 §6.1) apply unchanged. R1 adds one schema:

| Schema | Plane | Access | Rule |
|---|---|---|---|
| `control` | Control plane | unchanged R0 grants | R1 billing tables are added to the LLD-R0-ADR-002 allowlist by listing them (Section 6.2.4); no `app_rw` / `analytics_ro` grant, no BYPASSRLS |
| `app` | Tenant plane | unchanged | every R1 `app` table: `tenant_id`, ENABLE + FORCE RLS, `tenant_isolation` policy (exact template text), composite FKs, explicit grants |
| `ref` | Global reference | unchanged | R1 seeds additive only |
| `ext` (new) | Extension objects | `USAGE` to `app_rw`, `analytics_ro`; owned by `migrator`; no table DML grants to anyone | Holds only extension-owned objects (PostGIS, `btree_gin`). Not on any role's `search_path` (P3-PATCH-01 pins stay `app, ref` / `control, ref`); objects are used schema-qualified. Excluded from Gate 1 and the data-dictionary check by extension membership (`pg_depend.deptype = 'e'`) — LLD-R1-ADR-004 |

Cross-plane references stay logical: `app.api_keys.credential_mapping_id`, `app.deep_link_tokens.credential_mapping_id` → `control.credential_mappings.id`; `control.*.tenant_id` → `control.tenants` only. The orphan reconciliation of R0 JOB-016 is extended to these pairs (report only, never auto-delete).

```mermaid
erDiagram
  APP_PERSONS ||--o{ APP_EMPLOYEES : anchors
  APP_LEGAL_ENTITIES ||--o{ APP_EMPLOYEES : employs
  APP_EMPLOYEES ||--o{ APP_EMPLOYMENT_RECORDS : timeline
  APP_ORG_UNITS ||--o{ APP_EMPLOYMENT_RECORDS : unit
  APP_LOCATIONS ||--o{ APP_EMPLOYMENT_RECORDS : location
  APP_EMPLOYEES ||--o{ APP_EMPLOYMENT_RECORDS : manages
  APP_EMPLOYEES ||--o{ APP_ONBOARDING_CASES : onboarding
  APP_ONBOARDING_CASES ||--o{ APP_ONBOARDING_TASKS : tasks
  APP_LEAVE_TYPES ||--o{ APP_LEAVE_POLICIES : typed
  APP_LEAVE_POLICIES ||--o{ APP_LEAVE_POLICY_VERSIONS : versions
  APP_EMPLOYEES ||--o{ APP_LEAVE_REQUESTS : requests
  APP_EMPLOYEES ||--o{ APP_LEAVE_LEDGER_ENTRIES : ledger
  APP_EMPLOYEES ||--o{ APP_LEAVE_BALANCES : balance
  APP_EMPLOYEES ||--o{ APP_ATTENDANCE_PUNCHES : punches
  APP_EMPLOYEES ||--o{ APP_ATTENDANCE_DAYS : days
  APP_HOLIDAY_CALENDARS ||--o{ APP_HOLIDAYS : holidays
  APP_REQUEST_CATEGORIES ||--o{ APP_REQUEST_FORM_VERSIONS : forms
  APP_REQUEST_CATEGORIES ||--o{ APP_TICKETS : tickets
  APP_TICKETS ||--o{ APP_TICKET_COMMENTS : comments
  APP_TICKETS ||--o{ APP_TICKET_CASE_MEMBERS : members
  APP_POLICIES ||--o{ APP_POLICY_VERSIONS : versions
  APP_POLICY_VERSIONS ||--o{ APP_POLICY_ACKNOWLEDGMENTS : acks
  APP_IMPORT_JOBS ||--o{ APP_IMPORT_BATCHES : batches
  CONTROL_TENANTS ||--o{ CONTROL_SUBSCRIPTIONS : subscribes
  CONTROL_BILLING_PLAN_VERSIONS ||--o{ CONTROL_SUBSCRIPTIONS : plan
  CONTROL_TENANTS ||--o{ CONTROL_INVOICES : billed
  CONTROL_INVOICES ||--o{ CONTROL_INVOICE_LINES : lines
  CONTROL_PAYMENTS ||--o{ CONTROL_PAYMENT_ALLOCATIONS : allocates
  CONTROL_INVOICES ||--o{ CONTROL_PAYMENT_ALLOCATIONS : settled
  CONTROL_TENANTS ||--o{ CONTROL_BILLABLE_SNAPSHOTS : snapshots
```

## 6.2 Complete PostgreSQL SQL DDL

R0 conventions (R0 §6.2) apply to every R1 table: PK `(tenant_id, id)` with application UUIDv7; composite FKs; text + CHECK enumerations; `version int` where user-mutable (ETag `W/"{version}"`); composite b-tree indexes lead with `tenant_id`; `created_at/updated_at timestamptz`; `effective_from/effective_to date` (`effective_to` exclusive). R1-specific conventions:

- Quantities of leave are `numeric(10,4)` [BP] §1.3; money `numeric(15,4)` line / `numeric(20,4)` aggregate.
- GIN indexes on tenant tables include `tenant_id` as the leading key through `ext.btree_gin` operator classes, so they satisfy CONF-R0-03 (tenant-leading composite indexes) without an exception ADR.
- RLS block per table is written on one line; it is textually the R0 template (Gate 1 compares the policy expression).
- `[ASSUMPTION]` sizes (text lengths, array caps) are engineering limits, tunable by additive migration.

### 6.2.1 Extensions (LLD-R1-DB-000) — LLD-R1-ADR-004

```sql
-- Migration 0101 (R1). Executed as migrator on the direct connection (CONF-R0-14).
-- Managed-PostgreSQL note [ASSUMPTION, spike AD-01]: PostGIS and btree_gin must be on the provider's allowed-extension list in
-- ap-south-1 AND ap-south-2, at the same version, and creatable by migrator (or by the Terraform bootstrap role).
CREATE SCHEMA ext AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA ext FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS postgis   WITH SCHEMA ext;   -- version pinned in infra config; same version dev/CI/staging/prod/DR
CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA ext;   -- tenant-leading GIN indexes
GRANT USAGE ON SCHEMA ext TO app_rw, analytics_ro;          -- types/functions resolvable schema-qualified; no search_path change
-- No DML grant on ext.spatial_ref_sys to anyone; geography(Point,4326) needs no SRID table access at runtime [ASSUMPTION, spike].
-- Gate 1 / data-dictionary exclusion predicate (CI scanner):
--   NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
```

Rollback before any punch exists: `DROP EXTENSION postgis; DROP EXTENSION btree_gin; DROP SCHEMA ext;` (migration 0101 rollback file). After punches exist, the extension is not dropped (the feature is disabled instead). Upgrades are explicit pinned migrations (`ALTER EXTENSION postgis UPDATE TO '<pinned>'`), rehearsed in staging and applied to the DR restore runbook.

### 6.2.2 Tenant plane DDL — core-hr (LLD-R1-DOM-001)

```sql
-- LLD-R1-DB-001 app.employees — employee master [BP] §3.3 (custom_fields), HR-01. Class C (identifiers live in person_pii).
CREATE TABLE app.employees (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  person_id uuid NOT NULL,                                    -- identity anchor, LLD-R0-ADR-006
  legal_entity_id uuid NOT NULL,                              -- employing entity, fixed for the row
  employee_no text NOT NULL CHECK (employee_no ~ '^[A-Za-z0-9][A-Za-z0-9/_-]{0,31}$'),
  user_account_id uuid,                                       -- NULL until the employee has a login
  status text NOT NULL DEFAULT 'PRE_JOIN' CHECK (status IN ('PRE_JOIN','ACTIVE','EXITED','VOIDED')),
  joining_date date NOT NULL,
  probation_end_date date,
  confirmation_status text NOT NULL DEFAULT 'NOT_APPLICABLE' CHECK (confirmation_status IN ('NOT_APPLICABLE','ON_PROBATION','CONFIRMED')),
  confirmed_on date,
  exit_recorded_at timestamptz,
  last_working_date date,
  exit_reason_code text CHECK (exit_reason_code IN ('RESIGNATION','TERMINATION','RETIREMENT','END_OF_CONTRACT','OTHER')),
  exited_at timestamptz,
  import_batch_id uuid,                                       -- data-io batch that created the row (rollback)
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192),   -- [BP] §3.3
  schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employee_no),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK (last_working_date IS NULL OR last_working_date >= joining_date),
  CHECK ((last_working_date IS NULL) = (exit_recorded_at IS NULL)),
  CHECK ((status = 'EXITED') = (exited_at IS NOT NULL)),
  CHECK (probation_end_date IS NULL OR probation_end_date > joining_date),
  CHECK ((confirmation_status = 'CONFIRMED') = (confirmed_on IS NOT NULL))
);
CREATE UNIQUE INDEX employees_person_entity_uq ON app.employees (tenant_id, person_id, legal_entity_id) WHERE status IN ('PRE_JOIN','ACTIVE');
CREATE INDEX employees_status_idx ON app.employees (tenant_id, status, joining_date, id);
CREATE INDEX employees_user_idx ON app.employees (tenant_id, user_account_id) WHERE user_account_id IS NOT NULL;
CREATE INDEX employees_probation_idx ON app.employees (tenant_id, probation_end_date) WHERE confirmation_status = 'ON_PROBATION';
ALTER TABLE app.employees ENABLE ROW LEVEL SECURITY; ALTER TABLE app.employees FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.employees USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.employees TO app_rw;  GRANT SELECT ON app.employees TO analytics_ro;

-- LLD-R1-DB-002 app.employment_records — effective-dated employment, HR-01/HR-08 [BP] §11.11. Class C.
CREATE TABLE app.employment_records (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL,
  effective_from date NOT NULL, effective_to date,
  org_unit_id uuid NOT NULL, location_id uuid NOT NULL, cost_centre_id uuid,
  manager_employee_id uuid,
  job_title text NOT NULL CHECK (length(job_title) BETWEEN 1 AND 120),
  grade text CHECK (length(grade) <= 40),
  employment_type text NOT NULL CHECK (employment_type IN ('PERMANENT','FIXED_TERM','INTERN','APPRENTICE','CONSULTANT')),
  work_mode text NOT NULL DEFAULT 'ONSITE' CHECK (work_mode IN ('ONSITE','HYBRID','REMOTE')),
  change_reason text NOT NULL CHECK (change_reason IN ('HIRE','TRANSFER','PROMOTION','MANAGER_CHANGE','TITLE_CHANGE','LOCATION_CHANGE','REORGANISATION','CORRECTION','EXIT')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES app.org_units (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES app.locations (tenant_id, id),
  FOREIGN KEY (tenant_id, cost_centre_id) REFERENCES app.cost_centres (tenant_id, id),
  FOREIGN KEY (tenant_id, manager_employee_id) REFERENCES app.employees (tenant_id, id),
  CHECK (manager_employee_id IS DISTINCT FROM employee_id),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);
-- Same-legal-entity rule (org unit, location, cost centre belong to employees.legal_entity_id) is checked in the service
-- inside the TenantTx through OrgFacade (cross-table; not expressible as CHECK).
CREATE INDEX employment_records_employee_idx ON app.employment_records (tenant_id, employee_id, effective_from DESC);
CREATE INDEX employment_records_manager_idx  ON app.employment_records (tenant_id, manager_employee_id, effective_from) WHERE manager_employee_id IS NOT NULL;
CREATE INDEX employment_records_unit_idx     ON app.employment_records (tenant_id, org_unit_id, effective_from);
CREATE INDEX employment_records_location_idx ON app.employment_records (tenant_id, location_id, effective_from);
ALTER TABLE app.employment_records ENABLE ROW LEVEL SECURITY; ALTER TABLE app.employment_records FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.employment_records USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.employment_records TO app_rw;  GRANT SELECT ON app.employment_records TO analytics_ro;

-- LLD-R1-DB-003 app.directory_entries — directory search projection [BP] §3.3 (the only table with a jsonb_path_ops GIN index), §5.1 FTS.
CREATE TABLE app.directory_entries (
  tenant_id uuid NOT NULL, employee_id uuid NOT NULL,
  person_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('PRE_JOIN','ACTIVE','EXITED')),
  name_token_bidx bytea[] NOT NULL DEFAULT '{}' CHECK (cardinality(name_token_bidx) <= 200),   -- HMAC-A of tokens and 3..12-char prefixes
  bidx_key_version smallint NOT NULL,
  search_tsv tsvector NOT NULL,                               -- Class C attributes only ('simple' config)
  attributes jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(attributes::text) <= 4096),   -- Class C: employeeNo, jobTitle, orgUnitId, locationId, reportable custom fields
  source_event_id uuid NOT NULL,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, employee_id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id)
);
CREATE INDEX directory_name_gin ON app.directory_entries USING gin (tenant_id, name_token_bidx);
CREATE INDEX directory_tsv_gin  ON app.directory_entries USING gin (tenant_id, search_tsv);
CREATE INDEX directory_attr_gin ON app.directory_entries USING gin (tenant_id, attributes jsonb_path_ops);   -- multicolumn GIN: btree_gin opclass for tenant_id + jsonb_path_ops [BP] §3.3
ALTER TABLE app.directory_entries ENABLE ROW LEVEL SECURITY; ALTER TABLE app.directory_entries FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.directory_entries USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.directory_entries TO app_rw;

-- LLD-R1-DB-004 app.custom_field_values — reportable custom-field projection [BP] §3.3 signature. Owner: config (R0 module extension).
CREATE TABLE app.custom_field_values (
  tenant_id uuid NOT NULL,
  entity text NOT NULL CHECK (entity IN ('employees','leave_requests','expense_claims','tickets','assets','legal_entities','org_units','locations')),  -- same list as R0 DB-037
  entity_id uuid NOT NULL,
  field_id uuid NOT NULL,
  v_text text CHECK (length(v_text) <= 1000),
  v_num numeric,                                              -- [BP] signature "v_num numeric"
  v_date date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, entity, entity_id, field_id),
  FOREIGN KEY (tenant_id, field_id) REFERENCES app.custom_field_definitions (tenant_id, id),
  CHECK (num_nonnulls(v_text, v_num, v_date) = 1)
);
CREATE INDEX cfv_text_idx ON app.custom_field_values (tenant_id, field_id, v_text) WHERE v_text IS NOT NULL;
CREATE INDEX cfv_num_idx  ON app.custom_field_values (tenant_id, field_id, v_num)  WHERE v_num IS NOT NULL;
CREATE INDEX cfv_date_idx ON app.custom_field_values (tenant_id, field_id, v_date) WHERE v_date IS NOT NULL;
ALTER TABLE app.custom_field_values ENABLE ROW LEVEL SECURITY; ALTER TABLE app.custom_field_values FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.custom_field_values USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.custom_field_values TO app_rw;  GRANT SELECT ON app.custom_field_values TO analytics_ro;

-- LLD-R1-DB-078 app.employee_number_series — automatic employee numbers (config core_hr.employee_no mode AUTO).
CREATE TABLE app.employee_number_series (
  tenant_id uuid NOT NULL, series_key text NOT NULL CHECK (series_key ~ '^[A-Z0-9_]{1,30}$'),
  prefix text NOT NULL DEFAULT '' CHECK (prefix ~ '^[A-Za-z0-9/_-]{0,12}$'),
  padding smallint NOT NULL DEFAULT 4 CHECK (padding BETWEEN 1 AND 10),
  next_value bigint NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  PRIMARY KEY (tenant_id, series_key)
);
ALTER TABLE app.employee_number_series ENABLE ROW LEVEL SECURITY; ALTER TABLE app.employee_number_series FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.employee_number_series USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.employee_number_series TO app_rw;

-- LLD-R1-DB-005 app.onboarding_templates — versioned checklist templates (row per version), HR-02.
CREATE TABLE app.onboarding_templates (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  version_no int NOT NULL CHECK (version_no >= 1),
  name text NOT NULL,
  applies_to jsonb NOT NULL DEFAULT '{"all": true}',          -- AudienceRuleV1 (§5.4.6)
  tasks jsonb NOT NULL CHECK (jsonb_typeof(tasks) = 'array' AND jsonb_array_length(tasks) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  published_at timestamptz, published_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, code, version_no),
  CHECK (status = 'DRAFT' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX onboarding_templates_published_uq ON app.onboarding_templates (tenant_id, code) WHERE status = 'PUBLISHED';
ALTER TABLE app.onboarding_templates ENABLE ROW LEVEL SECURITY; ALTER TABLE app.onboarding_templates FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.onboarding_templates USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.onboarding_templates TO app_rw;
CREATE FUNCTION app.versioned_row_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Generic freeze for versioned definition rows: a non-DRAFT row may change only status / lifecycle timestamps / version.
  IF OLD.status <> 'DRAFT' AND (to_jsonb(NEW) - ARRAY['status','version','published_at','published_by','retired_at','effective_to','updated_at'])
                             IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','published_at','published_by','retired_at','effective_to','updated_at']) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_VERSION_IMMUTABLE', DETAIL = TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER onboarding_templates_freeze BEFORE UPDATE ON app.onboarding_templates FOR EACH ROW EXECUTE FUNCTION app.versioned_row_freeze();

-- LLD-R1-DB-006 app.onboarding_cases — HR-02.
CREATE TABLE app.onboarding_cases (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL, template_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','COMPLETED','CANCELLED')),
  opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES app.onboarding_templates (tenant_id, id),
  CHECK ((status = 'OPEN') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX onboarding_cases_open_uq ON app.onboarding_cases (tenant_id, employee_id) WHERE status = 'OPEN';
ALTER TABLE app.onboarding_cases ENABLE ROW LEVEL SECURITY; ALTER TABLE app.onboarding_cases FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.onboarding_cases USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.onboarding_cases TO app_rw;  GRANT SELECT ON app.onboarding_cases TO analytics_ro;

-- LLD-R1-DB-007 app.onboarding_tasks — HR-02, MG-07, ES-06.
CREATE TABLE app.onboarding_tasks (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  case_id uuid NOT NULL,
  task_key text NOT NULL CHECK (task_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  title_i18n jsonb NOT NULL,
  kind text NOT NULL CHECK (kind IN ('TASK','DOCUMENT','POLICY_ACK','LETTER')),
  assignee_role text NOT NULL CHECK (assignee_role IN ('HR','MANAGER','EMPLOYEE')),
  assignee_user_id uuid,                                      -- resolved at case open; NULL = HR queue
  due_on date NOT NULL,
  required boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','DONE','WAIVED','CANCELLED')),
  ref_document_category text, ref_policy_id uuid, ref_letter_id uuid, ref_object_id uuid,
  completed_by uuid, completed_at timestamptz, waive_reason text CHECK (length(waive_reason) <= 500),
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, case_id, task_key),
  FOREIGN KEY (tenant_id, case_id) REFERENCES app.onboarding_cases (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((status = 'DONE') = (completed_at IS NOT NULL)),
  CHECK (status <> 'WAIVED' OR waive_reason IS NOT NULL)
);
CREATE INDEX onboarding_tasks_assignee_idx ON app.onboarding_tasks (tenant_id, assignee_user_id, due_on) WHERE status = 'PENDING';
ALTER TABLE app.onboarding_tasks ENABLE ROW LEVEL SECURITY; ALTER TABLE app.onboarding_tasks FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.onboarding_tasks USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.onboarding_tasks TO app_rw;  GRANT SELECT ON app.onboarding_tasks TO analytics_ro;

-- LLD-R1-DB-008 app.probation_reviews — HR-17. Manager comment is Class B (performance assessment).
CREATE TABLE app.probation_reviews (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL,
  probation_end_date date NOT NULL,
  status text NOT NULL DEFAULT 'DUE' CHECK (status IN ('DUE','RECOMMENDED','CONFIRMED','EXTENDED','CANCELLED')),
  reviewer_user_id uuid,
  recommendation text CHECK (recommendation IN ('CONFIRM','EXTEND')),
  extend_to date,
  comment_enc bytea,                                          -- ESDK KEK-B, purpose 'probation_reviews.comment'
  workflow_instance_id uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employee_id, probation_end_date),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, workflow_instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  FOREIGN KEY (tenant_id, reviewer_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK (status NOT IN ('RECOMMENDED','CONFIRMED','EXTENDED') OR reviewer_user_id IS NOT NULL),   -- letter requester (R1-P3-PATCH-04)
  CHECK ((recommendation = 'EXTEND') = (extend_to IS NOT NULL)),
  CHECK (extend_to IS NULL OR extend_to > probation_end_date)
);
CREATE INDEX probation_reviews_open_idx ON app.probation_reviews (tenant_id, status, probation_end_date) WHERE status IN ('DUE','RECOMMENDED');
ALTER TABLE app.probation_reviews ENABLE ROW LEVEL SECURITY; ALTER TABLE app.probation_reviews FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.probation_reviews USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.probation_reviews TO app_rw;

-- LLD-R1-DB-009 app.data_change_requests — HR-22. Proposed value encrypted under the field's class KEK.
CREATE TABLE app.data_change_requests (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL, person_id uuid NOT NULL,
  field_key text NOT NULL REFERENCES ref.person_pii_fields (field_key),   -- global catalog (single-column FK: ref rows have no tenant_id)
  data_class text NOT NULL CHECK (data_class IN ('A','B')),
  proposed_value_enc bytea NOT NULL,
  proposed_last4 text CHECK (proposed_last4 ~ '^[0-9A-Za-z]{4}$'),
  proof_object_id uuid,
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','APPROVED','APPLIED','APPLY_FAILED','REJECTED','WITHDRAWN')),
  workflow_instance_id uuid,
  submitted_by uuid NOT NULL,
  decided_at timestamptz, applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  CHECK (status NOT IN ('APPROVED','APPLIED','APPLY_FAILED','REJECTED') OR decided_at IS NOT NULL),
  CHECK ((status = 'APPLIED') = (applied_at IS NOT NULL))
);
CREATE UNIQUE INDEX data_change_requests_open_uq ON app.data_change_requests (tenant_id, person_id, field_key) WHERE status IN ('SUBMITTED','APPROVED','APPLY_FAILED');
CREATE INDEX data_change_requests_status_idx ON app.data_change_requests (tenant_id, status, created_at);
ALTER TABLE app.data_change_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE app.data_change_requests FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.data_change_requests USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.data_change_requests TO app_rw;
```

### 6.2.3 Tenant plane DDL — leave, attendance (LLD-R1-DOM-002, DOM-003) — LLD-R1-ADR-005

```sql
-- LLD-R1-DB-010 app.leave_types — HR-04. Class C.
CREATE TABLE app.leave_types (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{0,15}$'),
  name_i18n jsonb NOT NULL,                                   -- {"en": "...", "hi": "..."}
  is_paid boolean NOT NULL,                                   -- read by payroll (R2a) as the LOP signal
  unit text NOT NULL DEFAULT 'DAY' CHECK (unit IN ('DAY')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code)
);
ALTER TABLE app.leave_types ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_types FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_types USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_types TO app_rw;  GRANT SELECT ON app.leave_types TO analytics_ro;

-- LLD-R1-DB-011 app.leave_policies — policy header.
CREATE TABLE app.leave_policies (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z_]{1,40}$'),   -- letters/underscore only: embedded in workflow keys (R1-P3-PATCH-01)
  name text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id, leave_type_id),                      -- target of the assignment consistency FK
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES app.leave_types (tenant_id, id)
);
ALTER TABLE app.leave_policies ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_policies FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_policies USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_policies TO app_rw;  GRANT SELECT ON app.leave_policies TO analytics_ro;

-- LLD-R1-DB-012 app.leave_policy_versions — effective-dated rules (Zod LeavePolicyRulesV1), HR-04, HR-07.
CREATE TABLE app.leave_policy_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  policy_id uuid NOT NULL,
  version_no int NOT NULL CHECK (version_no >= 1),
  rules jsonb NOT NULL CHECK (octet_length(rules::text) <= 16384),
  rules_schema_version int NOT NULL,
  cycle text NOT NULL CHECK (cycle IN ('CALENDAR_YEAR','FISCAL_YEAR')),
  effective_from date NOT NULL, effective_to date,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  workflow_version_id uuid,                                   -- generated system approval graph (R0 DB-048)
  published_by uuid, published_at timestamptz, retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, policy_id, version_no),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES app.leave_policies (tenant_id, id),
  FOREIGN KEY (tenant_id, workflow_version_id) REFERENCES app.workflow_versions (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (status = 'DRAFT' OR (published_at IS NOT NULL AND workflow_version_id IS NOT NULL)),
  EXCLUDE USING gist (tenant_id WITH =, policy_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&) WHERE (status <> 'DRAFT')
);
ALTER TABLE app.leave_policy_versions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_policy_versions FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_policy_versions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_policy_versions TO app_rw;  GRANT SELECT ON app.leave_policy_versions TO analytics_ro;
CREATE TRIGGER leave_policy_versions_freeze BEFORE UPDATE ON app.leave_policy_versions FOR EACH ROW EXECUTE FUNCTION app.versioned_row_freeze();

-- LLD-R1-DB-013 app.leave_policy_assignments — policy ↔ scope, most specific wins (§5.4.2).
CREATE TABLE app.leave_policy_assignments (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  policy_id uuid NOT NULL, leave_type_id uuid NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('TENANT','LEGAL_ENTITY','LOCATION','ORG_UNIT','EMPLOYEE')),
  scope_id uuid,
  effective_from date NOT NULL, effective_to date,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, policy_id, leave_type_id) REFERENCES app.leave_policies (tenant_id, id, leave_type_id),
  CHECK ((scope_type = 'TENANT') = (scope_id IS NULL)),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  EXCLUDE USING gist (tenant_id WITH =, leave_type_id WITH =, scope_type WITH =,
                      (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
                      daterange(effective_from, effective_to, '[)') WITH &&)          -- no same-level tie (§5.4.2)
);
CREATE INDEX leave_policy_assignments_scope_idx ON app.leave_policy_assignments (tenant_id, leave_type_id, scope_type, scope_id, effective_from DESC);
ALTER TABLE app.leave_policy_assignments ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_policy_assignments FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_policy_assignments USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_policy_assignments TO app_rw;

-- LLD-R1-DB-014 app.leave_requests — [BP] §3.3 core table (custom_fields), LV-02. Reason text is Class A (may contain health data).
CREATE TABLE app.leave_requests (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL, person_id uuid NOT NULL,
  leave_type_id uuid NOT NULL, policy_version_id uuid NOT NULL,
  start_date date NOT NULL, start_part text NOT NULL DEFAULT 'FULL' CHECK (start_part IN ('FULL','FIRST_HALF','SECOND_HALF')),
  end_date date NOT NULL,   end_part text NOT NULL DEFAULT 'FULL' CHECK (end_part IN ('FULL','FIRST_HALF','SECOND_HALF')),
  slot_range int4range GENERATED ALWAYS AS (int4range(
      (start_date - DATE '2000-01-01') * 2 + CASE WHEN start_part = 'SECOND_HALF' THEN 1 ELSE 0 END,
      (end_date - DATE '2000-01-01') * 2 + CASE WHEN end_part = 'FIRST_HALF' THEN 1 ELSE 2 END)) STORED,   -- half-day slots
  quantity numeric(10,4) NOT NULL CHECK (quantity > 0),       -- [BP] §1.3 NUMERIC(10,4)
  reason_enc bytea,                                           -- ESDK KEK-A, purpose 'leave_requests.reason'
  attachment_object_id uuid,
  status text NOT NULL CHECK (status IN ('PENDING_APPROVAL','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLATION_PENDING','CANCELLED','ROLLED_BACK')),
  submission_no int NOT NULL DEFAULT 1,
  workflow_instance_id uuid, cancellation_instance_id uuid,
  submitted_by uuid NOT NULL,                                 -- requester or HR acting on behalf
  decided_by text, decided_at timestamptz,                    -- user id or 'SYSTEM' (auto-approve)
  rollback_reason text CHECK (length(rollback_reason) <= 500),
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,   -- [BP] §3.3
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES app.leave_types (tenant_id, id),
  FOREIGN KEY (tenant_id, policy_version_id) REFERENCES app.leave_policy_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, workflow_instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  CHECK (end_date >= start_date),
  CHECK (NOT isempty(slot_range)),
  CHECK (status <> 'ROLLED_BACK' OR rollback_reason IS NOT NULL),
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, slot_range WITH &&)
    WHERE (status IN ('PENDING_APPROVAL','APPROVED','CANCELLATION_PENDING'))          -- no overlapping live requests (half-day precise)
);
CREATE INDEX leave_requests_employee_idx ON app.leave_requests (tenant_id, employee_id, start_date DESC);
CREATE INDEX leave_requests_calendar_idx ON app.leave_requests (tenant_id, start_date, end_date) WHERE status IN ('PENDING_APPROVAL','APPROVED','CANCELLATION_PENDING');
ALTER TABLE app.leave_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_requests FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_requests USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_requests TO app_rw;  GRANT SELECT ON app.leave_requests TO analytics_ro;

-- LLD-R1-DB-015 app.leave_ledger_entries — append-only ledger [BP] §1.4; monthly partitions [BP] §11.6 (LLD-R1-ADR-005). Class B.
CREATE TABLE app.leave_ledger_entries (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  posted_on date NOT NULL,                                    -- partition key (posting date, Asia/Kolkata)
  employee_id uuid NOT NULL, person_id uuid NOT NULL,         -- ledgers reference person_id [BP] §1.4
  leave_type_id uuid NOT NULL,
  entry_kind text NOT NULL CHECK (entry_kind IN ('OPENING','ACCRUAL','ADJUSTMENT','RESERVE','RELEASE','CONSUME','REVERSAL','LAPSE')),
  quantity numeric(10,4) NOT NULL CHECK (quantity <> 0),
  effective_date date NOT NULL,                               -- leave date / accrual period date: drives period routing (Law 5)
  cycle_start date NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('LEAVE_REQUEST','ACCRUAL_RUN','CYCLE_CLOSE','HR_ADJUSTMENT','IMPORT','IMPORT_ROLLBACK')),
  source_id uuid NOT NULL,
  entry_key text NOT NULL CHECK (length(entry_key) BETWEEN 8 AND 200),
  policy_version_id uuid,
  period_state text NOT NULL DEFAULT 'OPEN' CHECK (period_state IN ('OPEN','INPUT_FROZEN','LATER')),   -- state seen at posting
  reason text CHECK (length(reason) <= 500),                 -- adjustments: mandatory, Class C wording rule (no health data)
  created_by text NOT NULL,                                   -- user id or 'SYSTEM'
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id, posted_on),
  CHECK (   (entry_kind IN ('OPENING','ACCRUAL','RELEASE','REVERSAL') AND quantity > 0)
         OR (entry_kind IN ('RESERVE','CONSUME','LAPSE') AND quantity < 0)
         OR  entry_kind = 'ADJUSTMENT'),
  CHECK (entry_kind <> 'ADJUSTMENT' OR reason IS NOT NULL)
) PARTITION BY RANGE (posted_on);
-- Composite FKs on a partitioned table are supported (PG ≥ 12) and enforced per partition.
ALTER TABLE app.leave_ledger_entries ADD FOREIGN KEY (tenant_id, employee_id)   REFERENCES app.employees (tenant_id, id);
ALTER TABLE app.leave_ledger_entries ADD FOREIGN KEY (tenant_id, person_id)     REFERENCES app.persons (tenant_id, id);
ALTER TABLE app.leave_ledger_entries ADD FOREIGN KEY (tenant_id, leave_type_id) REFERENCES app.leave_types (tenant_id, id);
CREATE INDEX leave_ledger_account_idx ON app.leave_ledger_entries (tenant_id, employee_id, leave_type_id, posted_on, id);
CREATE INDEX leave_ledger_source_idx  ON app.leave_ledger_entries (tenant_id, source_type, source_id);
CREATE INDEX leave_ledger_effective_idx ON app.leave_ledger_entries (tenant_id, effective_date, employee_id);   -- payroll period reads (R2a)
CREATE TABLE app.leave_ledger_entries_default PARTITION OF app.leave_ledger_entries DEFAULT;   -- alert if non-empty (JOB-026)
-- Monthly children app.leave_ledger_entries_yYYYYmMM created by migration 0106 (current + 12 ahead + 24 back for opening imports [ASSUMPTION])
-- and by the partition-maintenance pipeline; each child gets the RLS block below.
ALTER TABLE app.leave_ledger_entries ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_ledger_entries FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_ledger_entries USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
ALTER TABLE app.leave_ledger_entries_default ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_ledger_entries_default FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_ledger_entries_default USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.leave_ledger_entries TO app_rw;  GRANT SELECT ON app.leave_ledger_entries TO analytics_ro;
REVOKE UPDATE, DELETE, TRUNCATE ON app.leave_ledger_entries FROM app_rw;                      -- [BP] §1.4
CREATE TRIGGER leave_ledger_immutable  BEFORE UPDATE OR DELETE ON app.leave_ledger_entries FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER leave_ledger_no_truncate BEFORE TRUNCATE ON app.leave_ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-016 app.leave_ledger_keys — non-partitioned uniqueness registry for entry_key (LLD-R1-ADR-005). Append-only.
CREATE TABLE app.leave_ledger_keys (
  tenant_id uuid NOT NULL,
  entry_key text NOT NULL,
  entry_id uuid NOT NULL,
  posted_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, entry_key)                          -- the idempotency guarantee [BP] §1.6-style key per posting
);
ALTER TABLE app.leave_ledger_keys ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_ledger_keys FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_ledger_keys USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.leave_ledger_keys TO app_rw;
REVOKE UPDATE, DELETE, TRUNCATE ON app.leave_ledger_keys FROM app_rw;
CREATE TRIGGER leave_ledger_keys_immutable BEFORE UPDATE OR DELETE ON app.leave_ledger_keys FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-017 app.leave_balances — projection of the ledger, updated in the same TenantTx (§5.4.2). Class B.
CREATE TABLE app.leave_balances (
  tenant_id uuid NOT NULL, employee_id uuid NOT NULL, leave_type_id uuid NOT NULL,
  available numeric(10,4) NOT NULL DEFAULT 0,                 -- = Σ ledger (all kinds)
  pending numeric(10,4) NOT NULL DEFAULT 0 CHECK (pending >= 0),   -- open reservations (absolute)
  cycle_start date NOT NULL,
  accrued_in_cycle numeric(10,4) NOT NULL DEFAULT 0,
  consumed_in_cycle numeric(10,4) NOT NULL DEFAULT 0,
  last_entry_id uuid, last_posted_at timestamptz,
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, employee_id, leave_type_id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES app.leave_types (tenant_id, id)
);
ALTER TABLE app.leave_balances ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_balances FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_balances USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_balances TO app_rw;  GRANT SELECT ON app.leave_balances TO analytics_ro;

-- LLD-R1-DB-018 app.leave_accrual_runs — run registry for JOB-001/JOB-002 (resumable keyset cursor).
CREATE TABLE app.leave_accrual_runs (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  run_kind text NOT NULL CHECK (run_kind IN ('ACCRUAL','CYCLE_CLOSE')),
  period_start date NOT NULL,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','COMPLETED','FAILED')),
  cursor_employee_id uuid,
  posted_count int NOT NULL DEFAULT 0, skipped_count int NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, last_error text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_kind, period_start)
);
ALTER TABLE app.leave_accrual_runs ENABLE ROW LEVEL SECURITY; ALTER TABLE app.leave_accrual_runs FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.leave_accrual_runs USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.leave_accrual_runs TO app_rw;

-- LLD-R1-DB-019 app.holiday_calendars — AT-02; one row per revision.
CREATE TABLE app.holiday_calendars (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_]{2,30}$'),
  name text NOT NULL,
  year smallint NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  revision_no int NOT NULL DEFAULT 1 CHECK (revision_no >= 1),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
  restricted_quota smallint NOT NULL DEFAULT 0 CHECK (restricted_quota BETWEEN 0 AND 366),
  optional_quota smallint CHECK (optional_quota BETWEEN 0 AND 366),            -- NULL = unlimited
  published_at timestamptz, published_by uuid,
  import_batch_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, code, year, revision_no),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id)
);
CREATE UNIQUE INDEX holiday_calendars_published_uq ON app.holiday_calendars (tenant_id, code, year) WHERE status = 'PUBLISHED';
ALTER TABLE app.holiday_calendars ENABLE ROW LEVEL SECURITY; ALTER TABLE app.holiday_calendars FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.holiday_calendars USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.holiday_calendars TO app_rw;  GRANT SELECT ON app.holiday_calendars TO analytics_ro;

-- LLD-R1-DB-020 app.holidays
CREATE TABLE app.holidays (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  calendar_id uuid NOT NULL,
  holiday_date date NOT NULL,
  name_i18n jsonb NOT NULL,
  kind text NOT NULL CHECK (kind IN ('MANDATORY','OPTIONAL','RESTRICTED')),
  import_batch_id uuid,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, calendar_id, holiday_date),
  FOREIGN KEY (tenant_id, calendar_id) REFERENCES app.holiday_calendars (tenant_id, id)
);
ALTER TABLE app.holidays ENABLE ROW LEVEL SECURITY; ALTER TABLE app.holidays FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.holidays USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.holidays TO app_rw;  GRANT SELECT ON app.holidays TO analytics_ro;   -- DELETE only while calendar DRAFT (service guard + trigger)
CREATE FUNCTION app.holidays_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT status FROM app.holiday_calendars c WHERE c.tenant_id = COALESCE(NEW.tenant_id, OLD.tenant_id)
        AND c.id = COALESCE(NEW.calendar_id, OLD.calendar_id)) <> 'DRAFT' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_CALENDAR_NOT_DRAFT';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER holidays_draft_only BEFORE INSERT OR UPDATE OR DELETE ON app.holidays FOR EACH ROW EXECUTE FUNCTION app.holidays_draft_only();

-- LLD-R1-DB-021 app.holiday_calendar_assignments — location ↔ calendar code per year (revisions keep the assignment).
CREATE TABLE app.holiday_calendar_assignments (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  location_id uuid NOT NULL,
  calendar_code text NOT NULL,
  year smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, location_id, year),
  FOREIGN KEY (tenant_id, location_id) REFERENCES app.locations (tenant_id, id)
);
ALTER TABLE app.holiday_calendar_assignments ENABLE ROW LEVEL SECURITY; ALTER TABLE app.holiday_calendar_assignments FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.holiday_calendar_assignments USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.holiday_calendar_assignments TO app_rw;

-- LLD-R1-DB-022 app.optional_holiday_selections — employee choices of OPTIONAL / RESTRICTED holidays.
CREATE TABLE app.optional_holiday_selections (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL, holiday_id uuid NOT NULL,
  calendar_code text NOT NULL, year smallint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('OPTIONAL','RESTRICTED')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','WITHDRAWN')),
  created_at timestamptz NOT NULL DEFAULT now(), withdrawn_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, holiday_id) REFERENCES app.holidays (tenant_id, id)
);
CREATE UNIQUE INDEX optional_holiday_active_uq ON app.optional_holiday_selections (tenant_id, employee_id, holiday_id) WHERE status = 'ACTIVE';
CREATE INDEX optional_holiday_quota_idx ON app.optional_holiday_selections (tenant_id, employee_id, year, kind) WHERE status = 'ACTIVE';
ALTER TABLE app.optional_holiday_selections ENABLE ROW LEVEL SECURITY; ALTER TABLE app.optional_holiday_selections FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.optional_holiday_selections USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.optional_holiday_selections TO app_rw;

-- LLD-R1-DB-023 app.attendance_punches — Blueprint §6.2 column set (append-only), monthly partitions on shift_date (LLD-R1-ADR-005).
-- Class A (location and device data) [BP] §9.2 attendance_punches A.
CREATE TABLE app.attendance_punches (
  tenant_id uuid NOT NULL, id uuid NOT NULL,                  -- [BP] composite primary key (with the partition key)
  person_id uuid NOT NULL,                                    -- [BP] FK on tenant_id and person_id
  employee_id uuid NOT NULL,                                  -- [LLD-DECISION] employment context of the punch
  source_channel text NOT NULL CHECK (source_channel IN ('WEB','PWA','MOBILE','BIOMETRIC','WHATSAPP','SLACK','IMPORT')),   -- [BP] enum
  client_event_id uuid NOT NULL,                              -- [BP] unique per tenant (enforced by DB-024)
  client_ts timestamptz,                                      -- [BP] device-reported, untrusted
  server_received_at timestamptz NOT NULL DEFAULT now(),      -- [BP] authoritative
  monotonic_offset_ms bigint,                                 -- [BP] device monotonic clock offset (R3)
  skew_flag boolean NOT NULL DEFAULT false,                   -- [BP]
  device_id uuid,                                             -- [BP] FK to devices registry — added in R3 (NOT VALID + VALIDATE)
  device_fingerprint varchar(200),                            -- [BP]
  attestation_verdict text CHECK (attestation_verdict IN ('PASS','FAIL','UNAVAILABLE')),   -- [BP]
  geo_point ext.geography(Point, 4326),                       -- [BP] geography(Point, 4326); NULL in R1 (LLD-R1-ADR-004)
  geo_accuracy_m numeric(8,2),                                -- [BP]
  is_mock_location boolean,                                   -- [BP] advisory only
  liveness_score numeric(4,3),                                -- [BP]
  shift_id uuid,                                              -- [BP] FK added with rostering (R2a)
  shift_date date NOT NULL,                                   -- [BP] partition key; R1 = local calendar date
  device_seq bigint,                                          -- [BP] biometric dedupe (DB-024)
  effective_period date NOT NULL,                             -- [BP] payroll period (first day of month in R1)
  quarantine_reason text CHECK (quarantine_reason IN ('TENANT_RESTRICTED','SKEW','ATTESTATION_FAIL','PERIOD_LOCKED')),   -- [BP]
  direction text NOT NULL DEFAULT 'UNSPECIFIED' CHECK (direction IN ('IN','OUT','UNSPECIFIED')),   -- [LLD-DECISION] §5.4.3
  location_id uuid,                                           -- employment location as of the punch (time-zone basis)
  import_batch_id uuid,
  PRIMARY KEY (tenant_id, id, shift_date),
  CHECK (effective_period = date_trunc('month', effective_period)::date),
  CHECK ((device_seq IS NULL) OR (device_id IS NOT NULL))
) PARTITION BY RANGE (shift_date);
ALTER TABLE app.attendance_punches ADD FOREIGN KEY (tenant_id, person_id)   REFERENCES app.persons (tenant_id, id);
ALTER TABLE app.attendance_punches ADD FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id);
CREATE INDEX attendance_punches_employee_idx ON app.attendance_punches (tenant_id, employee_id, shift_date, server_received_at);
CREATE INDEX attendance_punches_period_idx   ON app.attendance_punches (tenant_id, effective_period, person_id);   -- R2a payroll snapshot reads
CREATE TABLE app.attendance_punches_default PARTITION OF app.attendance_punches DEFAULT;
ALTER TABLE app.attendance_punches ENABLE ROW LEVEL SECURITY; ALTER TABLE app.attendance_punches FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.attendance_punches USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
ALTER TABLE app.attendance_punches_default ENABLE ROW LEVEL SECURITY; ALTER TABLE app.attendance_punches_default FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.attendance_punches_default USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.attendance_punches TO app_rw;   -- no analytics_ro grant: Class A location/device data
REVOKE UPDATE, DELETE, TRUNCATE ON app.attendance_punches FROM app_rw;                       -- [BP] §1.4 punches append-only
CREATE TRIGGER attendance_punches_immutable  BEFORE UPDATE OR DELETE ON app.attendance_punches FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER attendance_punches_no_truncate BEFORE TRUNCATE ON app.attendance_punches FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-024 app.attendance_punch_keys — non-partitioned dedupe registry [BP] "unique on tenant_id and client_event_id",
-- "unique on tenant_id, device_id and device_seq" (LLD-R1-ADR-005). Append-only.
CREATE TABLE app.attendance_punch_keys (
  tenant_id uuid NOT NULL,
  client_event_id uuid NOT NULL,
  punch_id uuid NOT NULL, shift_date date NOT NULL,
  device_id uuid, device_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, client_event_id),
  CHECK ((device_seq IS NULL) OR (device_id IS NOT NULL))
);
CREATE UNIQUE INDEX attendance_punch_keys_device_uq ON app.attendance_punch_keys (tenant_id, device_id, device_seq) WHERE device_id IS NOT NULL AND device_seq IS NOT NULL;
ALTER TABLE app.attendance_punch_keys ENABLE ROW LEVEL SECURITY; ALTER TABLE app.attendance_punch_keys FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.attendance_punch_keys USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.attendance_punch_keys TO app_rw;
REVOKE UPDATE, DELETE, TRUNCATE ON app.attendance_punch_keys FROM app_rw;
CREATE TRIGGER attendance_punch_keys_immutable BEFORE UPDATE OR DELETE ON app.attendance_punch_keys FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-025 app.attendance_days — derived, recomputable [BP] §6.2 rule 1. Class B (derived attendance, §9.2).
CREATE TABLE app.attendance_days (
  tenant_id uuid NOT NULL, employee_id uuid NOT NULL, work_date date NOT NULL,
  person_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('PRESENT','INCOMPLETE','ABSENT','ON_LEAVE','HALF_DAY_LEAVE','HOLIDAY','WEEKLY_OFF','NOT_EMPLOYED')),
  first_in timestamptz, last_out timestamptz,
  worked_minutes int CHECK (worked_minutes BETWEEN 0 AND 1440),
  punch_count smallint NOT NULL DEFAULT 0,
  leave_request_id uuid, holiday_id uuid,
  effective_period date NOT NULL,
  derivation_version int NOT NULL,
  derived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, employee_id, work_date),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id)
);
CREATE INDEX attendance_days_period_idx ON app.attendance_days (tenant_id, effective_period, employee_id);
CREATE INDEX attendance_days_date_idx   ON app.attendance_days (tenant_id, work_date, status);
ALTER TABLE app.attendance_days ENABLE ROW LEVEL SECURITY; ALTER TABLE app.attendance_days FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.attendance_days USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.attendance_days TO app_rw;  GRANT SELECT ON app.attendance_days TO analytics_ro;
```

**Partitioning vs uniqueness (LLD-R1-ADR-005, resolves the R0 deferral CONF-R0-13 for R1):** PostgreSQL requires a partitioned table's unique keys to include the partition key. The idempotency keys the Blueprint requires — `entry_key` for ledger postings, `(tenant_id, client_event_id)` and `(tenant_id, device_id, device_seq)` for punches [BP] §6.2 — do not contain the partition key. Each partitioned fact table therefore has a **non-partitioned key registry** written first in the same TenantTx: `INSERT INTO …_keys … ON CONFLICT DO NOTHING RETURNING …`; zero rows ⇒ the posting already exists ⇒ return the stored id (idempotent replay); one row ⇒ insert the fact row with the same id. Both rows commit or neither does. Registries are append-only, small (one narrow row per fact), b-tree indexed and never partitioned in R1 (re-evaluated at 100 M rows `[ASSUMPTION]`, tracked in §14 capacity triggers).

### 6.2.4 Tenant plane DDL — inbox, tickets, policy, hr-documents, comms, data-io, integrations, notification

```sql
-- LLD-R1-DB-026 app.inbox_items — action inbox read model [BP] §6.3 signature + projector columns. Class C (summary params Class C only).
CREATE TABLE app.inbox_items (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  assignee_user_id uuid,                                      -- [BP] assignee_id
  assignee_queue text CHECK (assignee_queue IN ('HR','TENANT_ADMIN')),   -- R0 workflow queues
  kind text NOT NULL CHECK (kind IN ('APPROVAL','TASK','ACKNOWLEDGMENT')),            -- [BP] kind
  ref_type text NOT NULL CHECK (ref_type ~ '^[a-z_]+$'),     -- [BP] ref_type: workflow_task, core_hr_task, policy_ack_request, ticket
  ref_id uuid NOT NULL,                                       -- [BP] ref_id
  subject_type text, subject_id uuid,
  state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN','DONE','CANCELLED','REASSIGNED')),   -- [BP] state
  due_at timestamptz,                                         -- [BP] due_at
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),
  summary jsonb NOT NULL CHECK (octet_length(summary::text) <= 2048),   -- [BP] summary: {key, params} Class C
  actions text[] NOT NULL DEFAULT '{}',                       -- e.g. {APPROVE,REJECT,RETURN}
  source_event_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),              -- [BP] created_at
  closed_at timestamptz,
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((assignee_user_id IS NULL) <> (assignee_queue IS NULL)),
  CHECK ((state = 'OPEN') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX inbox_items_ref_uq ON app.inbox_items (tenant_id, ref_type, ref_id,
  (coalesce(assignee_user_id, '00000000-0000-0000-0000-000000000000'::uuid)), (coalesce(assignee_queue, ''))) WHERE state = 'OPEN';
CREATE INDEX inbox_items_assignee_idx ON app.inbox_items (tenant_id, assignee_user_id, due_at, id) WHERE state = 'OPEN' AND assignee_user_id IS NOT NULL;   -- 300 ms p95 path
CREATE INDEX inbox_items_queue_idx    ON app.inbox_items (tenant_id, assignee_queue, due_at, id) WHERE state = 'OPEN' AND assignee_queue IS NOT NULL;
CREATE INDEX inbox_items_closed_idx   ON app.inbox_items (tenant_id, closed_at) WHERE state <> 'OPEN';   -- cleanup
ALTER TABLE app.inbox_items ENABLE ROW LEVEL SECURITY; ALTER TABLE app.inbox_items FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.inbox_items USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.inbox_items TO app_rw;

-- LLD-R1-DB-027 app.deep_link_tokens — tenant side of the one-time deep link (control side: R0 DB-009 kind DEEP_LINK_KEY).
CREATE TABLE app.deep_link_tokens (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  credential_mapping_id uuid NOT NULL,                        -- logical → control.credential_mappings.id (no cross-plane FK)
  inbox_item_id uuid NOT NULL,
  user_account_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('APPROVE','REJECT','ACKNOWLEDGE')),
  step_up_required boolean NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz, voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, credential_mapping_id),
  FOREIGN KEY (tenant_id, inbox_item_id) REFERENCES app.inbox_items (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK (expires_at <= created_at + interval '24 hours'),    -- [BP] §6.3 24-hour expiry
  CHECK (num_nonnulls(used_at, voided_at) <= 1)
);
CREATE INDEX deep_link_tokens_expiry_idx ON app.deep_link_tokens (tenant_id, expires_at) WHERE used_at IS NULL AND voided_at IS NULL;
ALTER TABLE app.deep_link_tokens ENABLE ROW LEVEL SECURITY; ALTER TABLE app.deep_link_tokens FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.deep_link_tokens USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.deep_link_tokens TO app_rw;

-- LLD-R1-DB-028 app.out_of_office_windows — ES-11.
CREATE TABLE app.out_of_office_windows (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  user_account_id uuid NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  delegate_user_id uuid,
  delegation_id uuid,                                         -- R0 DB-053 row created through WorkflowFacade.createDelegation
  note text CHECK (length(note) <= 500),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, delegate_user_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, delegation_id) REFERENCES app.delegations (tenant_id, id),
  CHECK (ends_at > starts_at), CHECK (delegate_user_id IS DISTINCT FROM user_account_id),
  EXCLUDE USING gist (tenant_id WITH =, user_account_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status = 'ACTIVE')
);
ALTER TABLE app.out_of_office_windows ENABLE ROW LEVEL SECURITY; ALTER TABLE app.out_of_office_windows FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.out_of_office_windows USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.out_of_office_windows TO app_rw;

-- LLD-R1-DB-029 app.request_index — "my requests" projection (ES-04).
CREATE TABLE app.request_index (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  requester_person_id uuid NOT NULL,
  ref_type text NOT NULL CHECK (ref_type IN ('leave_request','ticket','data_change_request')),
  ref_id uuid NOT NULL,
  title_key text NOT NULL, title_params jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(title_params::text) <= 1024),   -- Class C
  status text NOT NULL,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
  source_event_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, ref_type, ref_id),
  FOREIGN KEY (tenant_id, requester_person_id) REFERENCES app.persons (tenant_id, id)
);
CREATE INDEX request_index_requester_idx ON app.request_index (tenant_id, requester_person_id, updated_at DESC, id);
ALTER TABLE app.request_index ENABLE ROW LEVEL SECURITY; ALTER TABLE app.request_index FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.request_index USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.request_index TO app_rw;

-- LLD-R1-DB-030 app.ticket_queues — TK-01 (LLD-R1-ADR-002).
CREATE TABLE app.ticket_queues (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  name text NOT NULL,
  number_prefix text NOT NULL CHECK (number_prefix ~ '^[A-Z]{2,6}$'),
  lead_user_id uuid,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, lead_user_id) REFERENCES app.user_accounts (tenant_id, id)
);
ALTER TABLE app.ticket_queues ENABLE ROW LEVEL SECURITY; ALTER TABLE app.ticket_queues FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.ticket_queues USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.ticket_queues TO app_rw;

-- LLD-R1-DB-031 app.ticket_queue_members
CREATE TABLE app.ticket_queue_members (
  tenant_id uuid NOT NULL, queue_id uuid NOT NULL, user_account_id uuid NOT NULL,
  member_role text NOT NULL DEFAULT 'AGENT' CHECK (member_role IN ('AGENT','LEAD')),
  added_by uuid NOT NULL, added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, queue_id, user_account_id),
  FOREIGN KEY (tenant_id, queue_id) REFERENCES app.ticket_queues (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id)
);
CREATE INDEX ticket_queue_members_user_idx ON app.ticket_queue_members (tenant_id, user_account_id);
ALTER TABLE app.ticket_queue_members ENABLE ROW LEVEL SECURITY; ALTER TABLE app.ticket_queue_members FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.ticket_queue_members USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.ticket_queue_members TO app_rw;

-- LLD-R1-DB-032 app.request_categories — TK-02.
CREATE TABLE app.request_categories (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_i18n jsonb NOT NULL, description_i18n jsonb,
  queue_id uuid NOT NULL,
  confidential boolean NOT NULL DEFAULT false,               -- HR-24
  catalog_audience jsonb NOT NULL DEFAULT '{"all": true}',    -- AudienceRuleV1: who sees it in the catalog
  approval_workflow_key text CHECK (approval_workflow_key ~ '^[a-z_]+\.[a-z_]+$'),   -- MG-03
  sla jsonb NOT NULL DEFAULT '{}',                            -- {firstResponseHours?, resolutionHours?}
  reopen_window_days smallint NOT NULL DEFAULT 7 CHECK (reopen_window_days BETWEEN 0 AND 90),    -- [ASSUMPTION] default, per category
  auto_close_days smallint NOT NULL DEFAULT 7 CHECK (auto_close_days BETWEEN 1 AND 90),         -- [ASSUMPTION] default, per category
  template_code text,                                         -- ref.request_category_templates.code it was created from
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, queue_id) REFERENCES app.ticket_queues (tenant_id, id)
);
ALTER TABLE app.request_categories ENABLE ROW LEVEL SECURITY; ALTER TABLE app.request_categories FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.request_categories USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.request_categories TO app_rw;  GRANT SELECT ON app.request_categories TO analytics_ro;

-- LLD-R1-DB-033 app.request_form_versions — versioned forms; tickets pin the version.
CREATE TABLE app.request_form_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  category_id uuid NOT NULL,
  version_no int NOT NULL CHECK (version_no >= 1),
  form_schema jsonb NOT NULL CHECK (octet_length(form_schema::text) <= 65536),   -- RequestFormSchemaV1
  schema_version int NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  published_at timestamptz, published_by uuid, retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, category_id, version_no),
  FOREIGN KEY (tenant_id, category_id) REFERENCES app.request_categories (tenant_id, id),
  CHECK (status = 'DRAFT' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX request_form_versions_published_uq ON app.request_form_versions (tenant_id, category_id) WHERE status = 'PUBLISHED';
ALTER TABLE app.request_form_versions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.request_form_versions FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.request_form_versions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.request_form_versions TO app_rw;
CREATE TRIGGER request_form_versions_freeze BEFORE UPDATE ON app.request_form_versions FOR EACH ROW EXECUTE FUNCTION app.versioned_row_freeze();

-- LLD-R1-DB-034 app.tickets — universal ticket [BP] §3.3 core table (custom_fields); Class A content (§9.2 operational_tickets A).
CREATE TABLE app.tickets (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  number text NOT NULL CHECK (number ~ '^[A-Z]{2,6}-[0-9]{1,12}$'),
  ticket_type text NOT NULL DEFAULT 'REQUEST' CHECK (ticket_type IN ('REQUEST')),   -- R4 adds INCIDENT, PROBLEM, CHANGE (CHECK expansion)
  category_id uuid NOT NULL, form_version_id uuid NOT NULL, queue_id uuid NOT NULL,
  requester_person_id uuid NOT NULL, requester_user_id uuid, created_by_user_id uuid NOT NULL,   -- requester_user_id NULL = requester without a login (R1-P3-PATCH-02); audit actor = created_by_user_id
  assignee_user_id uuid,
  status text NOT NULL CHECK (status IN ('PENDING_APPROVAL','NEW','IN_PROGRESS','WAITING_ON_REQUESTER','RESOLVED','CLOSED','REJECTED','CANCELLED')),
  priority text NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW','MEDIUM','HIGH','URGENT')),
  confidential boolean NOT NULL,
  subject_enc bytea NOT NULL, description_enc bytea, answers_enc bytea NOT NULL,   -- ESDK KEK-A
  resolution_note_enc bytea,
  workflow_instance_id uuid,
  first_response_due_at timestamptz, resolution_due_at timestamptz,
  first_responded_at timestamptz, resolved_at timestamptz, closed_at timestamptz,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,   -- [BP] §3.3
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, category_id) REFERENCES app.request_categories (tenant_id, id),
  FOREIGN KEY (tenant_id, form_version_id) REFERENCES app.request_form_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, queue_id) REFERENCES app.ticket_queues (tenant_id, id),
  FOREIGN KEY (tenant_id, requester_person_id) REFERENCES app.persons (tenant_id, id),
  FOREIGN KEY (tenant_id, requester_user_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, workflow_instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  CHECK (status NOT IN ('RESOLVED','CLOSED') OR resolved_at IS NOT NULL),   -- reopen keeps the last resolved_at for SLA history
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
);
CREATE INDEX tickets_requester_idx ON app.tickets (tenant_id, requester_person_id, created_at DESC, id);
CREATE INDEX tickets_queue_open_idx ON app.tickets (tenant_id, queue_id, status, resolution_due_at, id) WHERE status NOT IN ('CLOSED','REJECTED','CANCELLED');
CREATE INDEX tickets_assignee_open_idx ON app.tickets (tenant_id, assignee_user_id, status) WHERE assignee_user_id IS NOT NULL AND status NOT IN ('CLOSED','REJECTED','CANCELLED');
CREATE INDEX tickets_sla_idx ON app.tickets (tenant_id, resolution_due_at) WHERE status IN ('NEW','IN_PROGRESS');
ALTER TABLE app.tickets ENABLE ROW LEVEL SECURITY; ALTER TABLE app.tickets FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.tickets USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.tickets TO app_rw;   -- no analytics_ro: confidential predicate must run in the module (exports use the repository)

-- LLD-R1-DB-035 app.ticket_counters — per-prefix sequence (row lock in create tx).
CREATE TABLE app.ticket_counters (
  tenant_id uuid NOT NULL, prefix text NOT NULL CHECK (prefix ~ '^[A-Z]{2,6}$'),
  next_value bigint NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  PRIMARY KEY (tenant_id, prefix)
);
ALTER TABLE app.ticket_counters ENABLE ROW LEVEL SECURITY; ALTER TABLE app.ticket_counters FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.ticket_counters USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.ticket_counters TO app_rw;

-- LLD-R1-DB-036 app.ticket_comments — append-only (ES-04 comments).
CREATE TABLE app.ticket_comments (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  ticket_id uuid NOT NULL, author_user_id uuid NOT NULL,
  visibility text NOT NULL CHECK (visibility IN ('PUBLIC','INTERNAL')),
  body_enc bytea NOT NULL,                                    -- ESDK KEK-A
  attachment_object_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(attachment_object_ids) <= 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES app.tickets (tenant_id, id),
  FOREIGN KEY (tenant_id, author_user_id) REFERENCES app.user_accounts (tenant_id, id)
);
CREATE INDEX ticket_comments_ticket_idx ON app.ticket_comments (tenant_id, ticket_id, created_at, id);
ALTER TABLE app.ticket_comments ENABLE ROW LEVEL SECURITY; ALTER TABLE app.ticket_comments FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.ticket_comments USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.ticket_comments TO app_rw;
CREATE TRIGGER ticket_comments_immutable BEFORE UPDATE OR DELETE ON app.ticket_comments FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-037 app.ticket_events — timeline (append-only).
CREATE TABLE app.ticket_events (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CREATED','STATUS_CHANGED','ASSIGNED','COMMENTED','PRIORITY_CHANGED','APPROVAL_COMPLETED','MEMBERS_CHANGED','SLA_BREACHED')),
  from_value text, to_value text,                             -- enum values / ids only
  actor_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES app.tickets (tenant_id, id)
);
CREATE INDEX ticket_events_ticket_idx ON app.ticket_events (tenant_id, ticket_id, at, id);
ALTER TABLE app.ticket_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.ticket_events FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.ticket_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.ticket_events TO app_rw;
CREATE TRIGGER ticket_events_immutable BEFORE UPDATE OR DELETE ON app.ticket_events FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-038 app.ticket_case_members — confidential-case membership (HR-24, LLD-R1-ADR-002).
CREATE TABLE app.ticket_case_members (
  tenant_id uuid NOT NULL, ticket_id uuid NOT NULL, user_account_id uuid NOT NULL,
  member_role text NOT NULL CHECK (member_role IN ('REQUESTER','ASSIGNEE','INVESTIGATOR','OBSERVER')),
  added_by text NOT NULL, added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ticket_id, user_account_id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES app.tickets (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id)
);
CREATE INDEX ticket_case_members_user_idx ON app.ticket_case_members (tenant_id, user_account_id, ticket_id);
ALTER TABLE app.ticket_case_members ENABLE ROW LEVEL SECURITY; ALTER TABLE app.ticket_case_members FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.ticket_case_members USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.ticket_case_members TO app_rw;

-- LLD-R1-DB-039 app.policies — CL-01. Class C.
CREATE TABLE app.policies (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  title_i18n jsonb NOT NULL,
  category text NOT NULL CHECK (category IN ('HR','IT','SECURITY','FINANCE','CONDUCT','OTHER')),
  owner_org_unit_id uuid,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, owner_org_unit_id) REFERENCES app.org_units (tenant_id, id)
);
ALTER TABLE app.policies ENABLE ROW LEVEL SECURITY; ALTER TABLE app.policies FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.policies USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.policies TO app_rw;  GRANT SELECT ON app.policies TO analytics_ro;

-- LLD-R1-DB-040 app.policy_versions — CL-01 versioning and approval.
CREATE TABLE app.policy_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  policy_id uuid NOT NULL,
  version_no int NOT NULL CHECK (version_no >= 1),
  document_object_id uuid NOT NULL,                           -- R0 storage object, purpose policy.document
  document_sha256 bytea NOT NULL CHECK (octet_length(document_sha256) = 32),
  summary_i18n jsonb,
  requires_acknowledgment boolean NOT NULL DEFAULT false,
  ack_due_days smallint CHECK (ack_due_days BETWEEN 1 AND 365),
  audience jsonb NOT NULL DEFAULT '{"all": true}',
  audience_sha256 bytea NOT NULL CHECK (octet_length(audience_sha256) = 32),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','IN_REVIEW','APPROVED','PUBLISHED','RETIRED')),
  effective_from date,
  approval_instance_id uuid,
  published_at timestamptz, published_by uuid, retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, policy_id, version_no),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES app.policies (tenant_id, id),
  FOREIGN KEY (tenant_id, document_object_id) REFERENCES app.storage_objects (tenant_id, id),
  FOREIGN KEY (tenant_id, approval_instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  CHECK (NOT requires_acknowledgment OR ack_due_days IS NOT NULL),
  CHECK (status NOT IN ('PUBLISHED','RETIRED') OR (published_at IS NOT NULL AND effective_from IS NOT NULL))
);
CREATE UNIQUE INDEX policy_versions_published_uq ON app.policy_versions (tenant_id, policy_id) WHERE status = 'PUBLISHED';
ALTER TABLE app.policy_versions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.policy_versions FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.policy_versions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.policy_versions TO app_rw;  GRANT SELECT ON app.policy_versions TO analytics_ro;
-- Freeze rule: content columns immutable once status <> 'DRAFT' (IN_REVIEW → DRAFT on rejection is a status-only change).
CREATE TRIGGER policy_versions_freeze BEFORE UPDATE ON app.policy_versions FOR EACH ROW EXECUTE FUNCTION app.versioned_row_freeze();

-- LLD-R1-DB-041 app.policy_ack_requests — HR-12 / CL-02 tracking.
CREATE TABLE app.policy_ack_requests (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  version_id uuid NOT NULL, person_id uuid NOT NULL, employee_id uuid NOT NULL,
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACKNOWLEDGED','WAIVED','SUPERSEDED')),
  waived_by uuid, waive_reason text CHECK (length(waive_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz, version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, version_id, person_id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.policy_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  CHECK ((status = 'PENDING') = (closed_at IS NULL))
);
CREATE INDEX policy_ack_requests_status_idx ON app.policy_ack_requests (tenant_id, version_id, status);
CREATE INDEX policy_ack_requests_person_idx ON app.policy_ack_requests (tenant_id, person_id, status);
ALTER TABLE app.policy_ack_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE app.policy_ack_requests FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.policy_ack_requests USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.policy_ack_requests TO app_rw;  GRANT SELECT ON app.policy_ack_requests TO analytics_ro;

-- LLD-R1-DB-042 app.policy_acknowledgments — immutable acknowledgment facts.
CREATE TABLE app.policy_acknowledgments (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  version_id uuid NOT NULL, person_id uuid NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  method text NOT NULL CHECK (method IN ('WEB','DEEP_LINK')),
  document_sha256 bytea NOT NULL CHECK (octet_length(document_sha256) = 32),
  client_ip_enc bytea,                                        -- ESDK KEK-B
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, version_id, person_id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.policy_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id)
);
ALTER TABLE app.policy_acknowledgments ENABLE ROW LEVEL SECURITY; ALTER TABLE app.policy_acknowledgments FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.policy_acknowledgments USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.policy_acknowledgments TO app_rw;  GRANT SELECT ON app.policy_acknowledgments TO analytics_ro;
CREATE TRIGGER policy_acknowledgments_immutable BEFORE UPDATE OR DELETE ON app.policy_acknowledgments FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R1-DB-043 app.document_templates — HR-11.
CREATE TABLE app.document_templates (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  kind text NOT NULL CHECK (kind IN ('OFFER','APPOINTMENT','CONFIRMATION','EXTENSION','GENERIC')),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code)
);
ALTER TABLE app.document_templates ENABLE ROW LEVEL SECURITY; ALTER TABLE app.document_templates FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.document_templates USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.document_templates TO app_rw;

-- LLD-R1-DB-044 app.document_template_versions — per locale [BP] §6.7.
CREATE TABLE app.document_template_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  template_id uuid NOT NULL,
  locale text NOT NULL CHECK (locale IN ('en','hi')),
  version_no int NOT NULL CHECK (version_no >= 1),
  body_html text NOT NULL CHECK (octet_length(body_html) <= 204800),   -- sanitized at save; Mustache, no helpers
  merge_fields text[] NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  published_at timestamptz, published_by uuid, retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, template_id, locale, version_no),
  FOREIGN KEY (tenant_id, template_id) REFERENCES app.document_templates (tenant_id, id),
  CHECK (status = 'DRAFT' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX document_template_versions_published_uq ON app.document_template_versions (tenant_id, template_id, locale) WHERE status = 'PUBLISHED';
ALTER TABLE app.document_template_versions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.document_template_versions FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.document_template_versions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.document_template_versions TO app_rw;
CREATE TRIGGER document_template_versions_freeze BEFORE UPDATE ON app.document_template_versions FOR EACH ROW EXECUTE FUNCTION app.versioned_row_freeze();

-- LLD-R1-DB-045 app.generated_letters — HR-11. Letter PDFs are Class A storage objects.
CREATE TABLE app.generated_letters (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  employee_id uuid NOT NULL, template_version_id uuid NOT NULL,
  kind text NOT NULL, locale text NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','RENDERING','READY','FAILED','DISCARDED','ISSUED','SIGNED')),
  object_id uuid,
  render_attempts smallint NOT NULL DEFAULT 0 CHECK (render_attempts BETWEEN 0 AND 8),
  request_reason text NOT NULL CHECK (request_reason IN ('MANUAL','ONBOARDING','PROBATION_CONFIRMATION','PROBATION_EXTENSION')),
  source_ref_id uuid,
  requested_by_user_id uuid NOT NULL,                         -- initiating HR user (API-068) or, for probation letters, the review's reviewer_user_id; becomes storage_objects.created_by (R1-P3-PATCH-04)
  issued_at timestamptz, issued_by uuid,
  esign_status text NOT NULL DEFAULT 'NONE' CHECK (esign_status IN ('NONE','SENT','SIGNED','DECLINED','EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, template_version_id) REFERENCES app.document_template_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by_user_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, object_id) REFERENCES app.storage_objects (tenant_id, id),
  CHECK (status NOT IN ('READY','ISSUED','SIGNED') OR object_id IS NOT NULL),
  CHECK ((status IN ('ISSUED','SIGNED')) = (issued_at IS NOT NULL))
);
CREATE UNIQUE INDEX generated_letters_source_uq ON app.generated_letters (tenant_id, request_reason, source_ref_id) WHERE source_ref_id IS NOT NULL AND status <> 'DISCARDED';
CREATE INDEX generated_letters_employee_idx ON app.generated_letters (tenant_id, employee_id, created_at DESC);
ALTER TABLE app.generated_letters ENABLE ROW LEVEL SECURITY; ALTER TABLE app.generated_letters FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.generated_letters USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.generated_letters TO app_rw;

-- LLD-R1-DB-046 app.employee_documents — ES-03 "my documents".
CREATE TABLE app.employee_documents (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  person_id uuid NOT NULL, employee_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('ID_PROOF','EDUCATION','EXPERIENCE','LETTER','OTHER')),
  title_enc bytea NOT NULL,                                   -- ESDK KEK-A (titles may carry personal data)
  object_id uuid NOT NULL,
  visibility text NOT NULL DEFAULT 'EMPLOYEE_AND_HR' CHECK (visibility IN ('EMPLOYEE_AND_HR','HR_ONLY')),
  source text NOT NULL CHECK (source IN ('EMPLOYEE_UPLOAD','HR_UPLOAD','GENERATED_LETTER')),
  letter_id uuid,
  uploaded_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DELETED')),
  deleted_at timestamptz, deleted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES app.employees (tenant_id, id),
  FOREIGN KEY (tenant_id, object_id) REFERENCES app.storage_objects (tenant_id, id),
  FOREIGN KEY (tenant_id, letter_id) REFERENCES app.generated_letters (tenant_id, id),
  CHECK ((status = 'DELETED') = (deleted_at IS NOT NULL)),
  CHECK ((source = 'GENERATED_LETTER') = (letter_id IS NOT NULL))
);
CREATE INDEX employee_documents_person_idx ON app.employee_documents (tenant_id, person_id, created_at DESC) WHERE status = 'ACTIVE';
ALTER TABLE app.employee_documents ENABLE ROW LEVEL SECURITY; ALTER TABLE app.employee_documents FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.employee_documents USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.employee_documents TO app_rw;

-- LLD-R1-DB-047 app.announcements — ES-08. Class C (company communication).
CREATE TABLE app.announcements (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  title_i18n jsonb NOT NULL, body_i18n jsonb NOT NULL CHECK (octet_length(body_i18n::text) <= 40960),
  audience jsonb NOT NULL DEFAULT '{"all": true}',
  audience_sha256 bytea NOT NULL CHECK (octet_length(audience_sha256) = 32),
  channels text[] NOT NULL DEFAULT '{IN_APP}' CHECK (channels <@ ARRAY['IN_APP','EMAIL','PUSH_WEB']::text[]),
  pinned boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SCHEDULED','PUBLISHED','EXPIRED','WITHDRAWN')),
  publish_at timestamptz, expires_at timestamptz, published_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  CHECK (expires_at IS NULL OR publish_at IS NULL OR expires_at > publish_at),
  CHECK (status <> 'SCHEDULED' OR publish_at IS NOT NULL)
);
CREATE INDEX announcements_feed_idx ON app.announcements (tenant_id, status, pinned DESC, publish_at DESC, id);
ALTER TABLE app.announcements ENABLE ROW LEVEL SECURITY; ALTER TABLE app.announcements FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.announcements USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.announcements TO app_rw;

-- LLD-R1-DB-048 app.import_jobs — [BP] §6.6 signature (tenant_id, id, kind, status, source_file, dry_run, summary, errors).
CREATE TABLE app.import_jobs (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('employees','leave_balances','holiday_calendars','salary_structures','opening_balances',
                                     'ytd_payroll_tax','pf_uan','assets','loans')),   -- [BP] kinds; R1 handlers: first three
  status text NOT NULL DEFAULT 'UPLOADED' CHECK (status IN ('UPLOADED','VALIDATING','VALIDATED','VALIDATION_FAILED','APPLYING',
                                     'APPLIED','PARTIALLY_APPLIED','ROLLING_BACK','ROLLED_BACK','FAILED')),
  source_file_object_id uuid NOT NULL,                        -- [BP] source_file
  template_code text NOT NULL,                                -- ref.import_templates.code
  dry_run boolean NOT NULL,                                   -- [BP] dry_run
  summary jsonb NOT NULL DEFAULT '{}',                        -- [BP] summary: counts only
  errors_report_object_id uuid,                               -- [BP] errors: row report object (Class A, values never included)
  total_rows int, requested_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, source_file_object_id) REFERENCES app.storage_objects (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.user_accounts (tenant_id, id)          -- created_by of the error-report object (R1-P3-PATCH-04)
);
CREATE INDEX import_jobs_created_idx ON app.import_jobs (tenant_id, created_at DESC, id);
ALTER TABLE app.import_jobs ENABLE ROW LEVEL SECURITY; ALTER TABLE app.import_jobs FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.import_jobs USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.import_jobs TO app_rw;

-- LLD-R1-DB-049 app.import_batches — idempotent batches, rollback by batch id [BP] §6.6.
CREATE TABLE app.import_batches (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  job_id uuid NOT NULL, batch_no int NOT NULL CHECK (batch_no >= 1),
  first_row int NOT NULL, last_row int NOT NULL CHECK (last_row >= first_row),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPLIED','FAILED','ROLLED_BACK','ROLLBACK_PARTIAL')),
  batch_key text NOT NULL,                                    -- import:{jobId}:{batchNo}
  applied_at timestamptz, rolled_back_at timestamptz, error_code text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, batch_key), UNIQUE (tenant_id, job_id, batch_no),
  FOREIGN KEY (tenant_id, job_id) REFERENCES app.import_jobs (tenant_id, id)
);
ALTER TABLE app.import_batches ENABLE ROW LEVEL SECURITY; ALTER TABLE app.import_batches FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.import_batches USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.import_batches TO app_rw;

-- LLD-R1-DB-050 app.import_row_results — row-level validation report (no cell values).
CREATE TABLE app.import_row_results (
  tenant_id uuid NOT NULL, job_id uuid NOT NULL, row_no int NOT NULL CHECK (row_no >= 1),
  status text NOT NULL CHECK (status IN ('VALID','WARNING','ERROR','APPLIED','SKIPPED','ROLLED_BACK','ROLLBACK_BLOCKED')),
  error_codes text[] NOT NULL DEFAULT '{}', error_columns text[] NOT NULL DEFAULT '{}',
  target_type text, target_id uuid, batch_id uuid,
  PRIMARY KEY (tenant_id, job_id, row_no),
  FOREIGN KEY (tenant_id, job_id) REFERENCES app.import_jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES app.import_batches (tenant_id, id)
);
CREATE INDEX import_row_results_status_idx ON app.import_row_results (tenant_id, job_id, status, row_no);
ALTER TABLE app.import_row_results ENABLE ROW LEVEL SECURITY; ALTER TABLE app.import_row_results FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.import_row_results USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.import_row_results TO app_rw;

-- LLD-R1-DB-051 app.export_jobs — HR-13, PA-19.
CREATE TABLE app.export_jobs (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  report_key text NOT NULL CHECK (report_key IN ('headcount','joiners_leavers','leave_balances','employee_master','policy_acknowledgments')),
  params jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(params::text) <= 4096),
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','READY','FAILED','EXPIRED')),
  object_id uuid, row_count int,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, expires_at timestamptz,
  error_code text, version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, object_id) REFERENCES app.storage_objects (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.user_accounts (tenant_id, id),         -- created_by of the export object (R1-P3-PATCH-04)
  CHECK ((status = 'READY') = (object_id IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX export_jobs_requester_idx ON app.export_jobs (tenant_id, requested_by, requested_at DESC);
ALTER TABLE app.export_jobs ENABLE ROW LEVEL SECURITY; ALTER TABLE app.export_jobs FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.export_jobs USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.export_jobs TO app_rw;

-- LLD-R1-DB-052 app.api_keys — PA-10 (credential lives in R0 DB-009 kind API_KEY; LLD-R0-ADR-005).
CREATE TABLE app.api_keys (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  credential_mapping_id uuid NOT NULL,                        -- logical → control.credential_mappings.id
  prefix text NOT NULL CHECK (length(prefix) = 8),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  permissions text[] NOT NULL CHECK (cardinality(permissions) BETWEEN 1 AND 100),   -- validated against ref.permissions in the service
  scope_type text NOT NULL DEFAULT 'TENANT' CHECK (scope_type IN ('TENANT','LEGAL_ENTITY','ORG_UNIT','LOCATION')),
  scope_id uuid,
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED','EXPIRED')),
  revoked_at timestamptz, last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, credential_mapping_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((scope_type = 'TENANT') = (scope_id IS NULL)),
  CHECK (expires_at <= created_at + interval '366 days')
);
ALTER TABLE app.api_keys ENABLE ROW LEVEL SECURITY; ALTER TABLE app.api_keys FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.api_keys USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.api_keys TO app_rw;

-- LLD-R1-DB-053 app.webhook_subscriptions — PA-10 (LLD-R1-ADR-003).
CREATE TABLE app.webhook_subscriptions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  url text NOT NULL CHECK (url ~ '^https://[^/@:\s]+(:443)?(/[^\s]*)?$' AND length(url) <= 2048),
  event_types text[] NOT NULL CHECK (cardinality(event_types) BETWEEN 1 AND 50),
  secret_ref text NOT NULL,                                   -- managed secret store path; secret never in DB
  secret_version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','DISABLED')),
  consecutive_failures int NOT NULL DEFAULT 0, disabled_reason text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.user_accounts (tenant_id, id)
);
CREATE INDEX webhook_subscriptions_active_idx ON app.webhook_subscriptions (tenant_id, status) WHERE status = 'ACTIVE';
ALTER TABLE app.webhook_subscriptions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.webhook_subscriptions FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.webhook_subscriptions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.webhook_subscriptions TO app_rw;

-- LLD-R1-DB-054 app.webhook_deliveries — delivery log.
CREATE TABLE app.webhook_deliveries (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  event_id uuid NOT NULL, event_type text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','RETRY_WAIT','SUCCEEDED','FAILED')),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
  response_status smallint, last_error text CHECK (length(last_error) <= 500),
  next_attempt_at timestamptz, delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, subscription_id, event_id),
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES app.webhook_subscriptions (tenant_id, id)
);
CREATE INDEX webhook_deliveries_due_idx ON app.webhook_deliveries (tenant_id, status, next_attempt_at) WHERE status IN ('PENDING','RETRY_WAIT');
CREATE INDEX webhook_deliveries_sub_idx ON app.webhook_deliveries (tenant_id, subscription_id, created_at DESC);
ALTER TABLE app.webhook_deliveries ENABLE ROW LEVEL SECURITY; ALTER TABLE app.webhook_deliveries FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.webhook_deliveries USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.webhook_deliveries TO app_rw;

-- LLD-R1-DB-055 app.notification_preferences — PA-08 (implements R0 NotificationPreferencePort).
CREATE TABLE app.notification_preferences (
  tenant_id uuid NOT NULL, user_account_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('WORKFLOW','GENERAL','SYSTEM')),   -- SECURITY, BILLING, OFFBOARDING are critical-only categories, not user-configurable
  channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, user_account_id, category, channel),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id)
);
ALTER TABLE app.notification_preferences ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notification_preferences FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON app.notification_preferences USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.notification_preferences TO app_rw;
```

### 6.2.5 Control plane DDL — billing and signup (LLD-R1-DOM-009, LLD-R1-ADR-001)

All tables: Class C; `GRANT SELECT … TO platform_ro; GRANT SELECT, INSERT[, UPDATE] … TO control_rw`; no `app_rw` / `analytics_ro` grant; listed in the LLD-R0-ADR-002 control allowlist file (`packages/db/control-allowlist.txt`). Control-plane transactions follow ADR-001 limits (≤ 5 s, no network I/O inside).

```sql
-- Immutability helper for control-plane ledgers (R0's app.reject_mutation lives in app; control gets its own copy).
CREATE FUNCTION control.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_LEDGER_IMMUTABLE', DETAIL = TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
END $$;

-- LLD-R1-DB-056 control.billing_plans
CREATE TABLE control.billing_plans (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_]{1,30}$'),     -- e.g. FREE; paid plan codes come from OPEN-R1-01
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('FREE','PAID')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.billing_plans TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_plans TO control_rw;

-- LLD-R1-DB-057 control.billing_plan_versions — prices and SAC are operator-entered configuration (OPEN-R1-01, OPEN-R1-04).
CREATE TABLE control.billing_plan_versions (
  id uuid PRIMARY KEY,
  plan_code text NOT NULL REFERENCES control.billing_plans(code),
  version_no int NOT NULL CHECK (version_no >= 1),
  billing_period text NOT NULL CHECK (billing_period IN ('MONTHLY','ANNUAL','NONE')),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR')),             -- non-INR is BL-10 (R3)
  unit text NOT NULL DEFAULT 'BILLABLE_EMPLOYEE' CHECK (unit IN ('BILLABLE_EMPLOYEE')),
  unit_price numeric(15,4) NOT NULL CHECK (unit_price >= 0),
  min_monthly_commitment numeric(15,4) CHECK (min_monthly_commitment >= 0),
  included_modules text[] NOT NULL,                           -- ref.modules codes
  quota_limits jsonb NOT NULL DEFAULT '{}',                   -- {"max_active_employees": "25"} decimal strings
  sac_code text CHECK (sac_code ~ '^[0-9]{6}$'),              -- required to publish a PAID version (service rule)
  gateway_plan_ref text,                                      -- Razorpay plan id (Rail 1)
  effective_from date NOT NULL, effective_to date,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  created_by uuid NOT NULL, published_by uuid, published_at timestamptz,
  version int NOT NULL DEFAULT 1,
  UNIQUE (plan_code, version_no),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (status = 'DRAFT' OR published_at IS NOT NULL),
  CHECK (published_by IS NULL OR published_by <> created_by),           -- price publication is two-person [LLD-DECISION]
  EXCLUDE USING gist (plan_code WITH =, billing_period WITH =, daterange(effective_from, effective_to, '[)') WITH &&) WHERE (status <> 'DRAFT')
);
GRANT SELECT ON control.billing_plan_versions TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_plan_versions TO control_rw;

-- LLD-R1-DB-079 control.billing_tax_rates — GST rates by kind and SAC, effective-dated (values from OPEN-R1-04; none seeded).
CREATE TABLE control.billing_tax_rates (
  id uuid PRIMARY KEY,
  tax_kind text NOT NULL CHECK (tax_kind IN ('CGST','SGST','IGST')),
  sac_code text NOT NULL CHECK (sac_code ~ '^[0-9]{6}$'),
  rate numeric(7,4) NOT NULL CHECK (rate >= 0 AND rate < 100),
  effective_from date NOT NULL, effective_to date,
  source_ref text NOT NULL,                                   -- advisor / notification reference
  entered_by uuid NOT NULL, approved_by uuid NOT NULL CHECK (approved_by <> entered_by),   -- two-person
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  EXCLUDE USING gist (tax_kind WITH =, sac_code WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);
GRANT SELECT ON control.billing_tax_rates TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_tax_rates TO control_rw;

-- LLD-R1-DB-080 control.billing_supplier_entities — platform billing entity (OPEN-R1-04: legal name, GSTIN, state).
CREATE TABLE control.billing_supplier_entities (
  id uuid PRIMARY KEY,
  legal_name text NOT NULL,
  gstin text NOT NULL CHECK (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  state_code text NOT NULL REFERENCES ref.gst_states(state_code),
  pan text CHECK (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  address text NOT NULL,
  invoice_prefix text NOT NULL CHECK (invoice_prefix ~ '^[A-Z0-9/-]{1,8}$'),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RETIRED')),
  effective_from date NOT NULL, effective_to date,
  version int NOT NULL DEFAULT 1
);
GRANT SELECT ON control.billing_supplier_entities TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_supplier_entities TO control_rw;

-- LLD-R1-DB-058 control.billing_accounts — customer billing identity [BP] §4.7 "GSTIN, state and billing entity captured at checkout".
CREATE TABLE control.billing_accounts (
  tenant_id uuid PRIMARY KEY REFERENCES control.tenants(id),
  billing_name text NOT NULL,
  gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),          -- NULL = unregistered customer
  state_code text NOT NULL REFERENCES ref.gst_states(state_code),   -- place of supply
  billing_email_enc bytea NOT NULL,                           -- ESDK, Class C platform key (CONF-R0-09)
  billing_address_enc bytea NOT NULL,
  billing_owner_name_enc bytea,                               -- escalation contact [BP] §4.6 "billing owner"
  po_reference text CHECK (length(po_reference) <= 60),
  credit_period_days smallint NOT NULL DEFAULT 0 CHECK (credit_period_days BETWEEN 0 AND 120),
  gateway_customer_ref text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  CHECK (gstin IS NULL OR substr(gstin, 1, 2) = state_code)  -- GSTIN state prefix must match the declared state
);
GRANT SELECT ON control.billing_accounts TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_accounts TO control_rw;

-- LLD-R1-DB-059 control.subscriptions — §5.2.10.
CREATE TABLE control.subscriptions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  plan_version_id uuid NOT NULL REFERENCES control.billing_plan_versions(id),
  status text NOT NULL CHECK (status IN ('PENDING_ACTIVATION','ACTIVE','PAST_DUE','SUSPENDED','CANCELLED','ABANDONED')),
  rail text NOT NULL CHECK (rail IN ('NONE','RAIL1','RAIL2','RAIL3')),    -- RAIL2 reserved for BL-03 (R2a); NONE = free plan
  current_period_start date, current_period_end date,
  pending_change jsonb,                                       -- {planVersionId, effectiveAt} for downgrades / period switches
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  gateway_subscription_ref text UNIQUE,
  gateway_state_at timestamptz, gateway_seq bigint,           -- out-of-order guard [BP] §4.8
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  CHECK (current_period_end IS NULL OR current_period_end > current_period_start)
);
CREATE UNIQUE INDEX subscriptions_live_uq ON control.subscriptions (tenant_id) WHERE status IN ('PENDING_ACTIVATION','ACTIVE','PAST_DUE','SUSPENDED');
CREATE INDEX subscriptions_renewal_idx ON control.subscriptions (current_period_end) WHERE status IN ('ACTIVE','PAST_DUE');
GRANT SELECT ON control.subscriptions TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.subscriptions TO control_rw;

-- LLD-R1-DB-060 control.mandates — Rail 1 (UPI AutoPay / e-Mandate), §5.2.19.
CREATE TABLE control.mandates (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  subscription_id uuid NOT NULL REFERENCES control.subscriptions(id),
  method text NOT NULL CHECK (method IN ('UPI_AUTOPAY','EMANDATE')),
  gateway_token_ref text UNIQUE,
  max_amount numeric(15,4) CHECK (max_amount > 0),            -- as registered with the bank; limits from gateway config [BP] §4.5
  status text NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','AUTHENTICATED','ACTIVE','PAUSED','CANCELLED','FAILED')),
  gateway_state_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1
);
GRANT SELECT ON control.mandates TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.mandates TO control_rw;

-- LLD-R1-DB-061 control.invoice_number_series — sequential numbering per supplier entity and financial year.
CREATE TABLE control.invoice_number_series (
  supplier_entity_id uuid NOT NULL REFERENCES control.billing_supplier_entities(id),
  fiscal_year text NOT NULL CHECK (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$'),     -- e.g. 2026-27 (April–March [BP] §11.11)
  next_no bigint NOT NULL DEFAULT 1 CHECK (next_no >= 1),
  PRIMARY KEY (supplier_entity_id, fiscal_year)
);
GRANT SELECT ON control.invoice_number_series TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.invoice_number_series TO control_rw;

-- LLD-R1-DB-062 control.invoices — §5.2.11; GST fields [BP] §4.7; rule version [BP] §4.2.
CREATE TABLE control.invoices (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  subscription_id uuid REFERENCES control.subscriptions(id),
  supplier_entity_id uuid NOT NULL REFERENCES control.billing_supplier_entities(id),
  kind text NOT NULL DEFAULT 'INVOICE' CHECK (kind IN ('INVOICE')),       -- CREDIT_NOTE added with BL-05 (R2a)
  number text,                                                -- assigned at ISSUE
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','DISCARDED','ISSUED','OVERDUE','PARTIALLY_PAID','PAID')),
  issue_date date, due_date date,
  period_start date, period_end date,
  currency text NOT NULL DEFAULT 'INR',
  supplier_gstin text, supplier_state text,
  customer_name text, customer_gstin text, place_of_supply_state text,
  subtotal numeric(20,4) NOT NULL DEFAULT 0,
  cgst numeric(20,4) NOT NULL DEFAULT 0, sgst numeric(20,4) NOT NULL DEFAULT 0, igst numeric(20,4) NOT NULL DEFAULT 0,
  total numeric(20,4) NOT NULL DEFAULT 0,
  paid_amount numeric(20,4) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  rounding_rule text,                                         -- rule applied, stored with the result [BP] §1.3
  billable_rule_version text,                                 -- [BP] §4.2 "rule version is stamped on every invoice"
  tax_rate_ids uuid[] NOT NULL DEFAULT '{}',                  -- control.billing_tax_rates rows used
  rail text NOT NULL CHECK (rail IN ('RAIL1','RAIL2','RAIL3')),
  po_reference text,
  e_invoice_irn text, e_invoice_qr text,                      -- BL-05 (R2a); NULL in R1
  pdf_object_key text,                                        -- platform billing bucket
  overdue_at timestamptz, issued_by text,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  UNIQUE (supplier_entity_id, number),
  CHECK (total = subtotal + cgst + sgst + igst),
  CHECK (cgst = sgst),
  CHECK (igst = 0 OR (cgst = 0 AND sgst = 0)),
  CHECK (paid_amount <= total),
  CHECK (status IN ('DRAFT','DISCARDED') OR (number IS NOT NULL AND issue_date IS NOT NULL AND due_date IS NOT NULL
         AND place_of_supply_state IS NOT NULL AND supplier_gstin IS NOT NULL AND billable_rule_version IS NOT NULL))
);
CREATE INDEX invoices_tenant_idx ON control.invoices (tenant_id, issue_date DESC);
CREATE INDEX invoices_due_idx ON control.invoices (due_date) WHERE status IN ('ISSUED','OVERDUE','PARTIALLY_PAID');
GRANT SELECT ON control.invoices TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.invoices TO control_rw;
CREATE FUNCTION control.invoice_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status NOT IN ('DRAFT') AND (to_jsonb(NEW) - ARRAY['status','paid_amount','overdue_at','pdf_object_key','version','e_invoice_irn','e_invoice_qr'])
                                 IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','paid_amount','overdue_at','pdf_object_key','version','e_invoice_irn','e_invoice_qr']) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_INVOICE_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoices_freeze BEFORE UPDATE ON control.invoices FOR EACH ROW EXECUTE FUNCTION control.invoice_freeze();
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON control.invoices FOR EACH ROW EXECUTE FUNCTION control.reject_mutation();

-- LLD-R1-DB-063 control.invoice_lines
CREATE TABLE control.invoice_lines (
  invoice_id uuid NOT NULL REFERENCES control.invoices(id),
  line_no smallint NOT NULL CHECK (line_no >= 1),
  kind text NOT NULL CHECK (kind IN ('SUBSCRIPTION','PRORATION','MIN_COMMITMENT','ONE_TIME_SERVICE','ADJUSTMENT_CHARGE')),
  description text NOT NULL CHECK (length(description) <= 300),
  sac_code text NOT NULL CHECK (sac_code ~ '^[0-9]{6}$'),
  quantity numeric(20,4) NOT NULL CHECK (quantity > 0),
  unit_price numeric(15,4) NOT NULL CHECK (unit_price >= 0),
  amount numeric(15,4) NOT NULL CHECK (amount >= 0),
  cgst_rate numeric(7,4) NOT NULL DEFAULT 0, sgst_rate numeric(7,4) NOT NULL DEFAULT 0, igst_rate numeric(7,4) NOT NULL DEFAULT 0,
  cgst numeric(15,4) NOT NULL DEFAULT 0, sgst numeric(15,4) NOT NULL DEFAULT 0, igst numeric(15,4) NOT NULL DEFAULT 0,
  period_start date, period_end date,
  PRIMARY KEY (invoice_id, line_no)
);
CREATE FUNCTION control.invoice_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT status FROM control.invoices i WHERE i.id = COALESCE(NEW.invoice_id, OLD.invoice_id)) <> 'DRAFT' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_INVOICE_IMMUTABLE';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER invoice_lines_freeze BEFORE INSERT OR UPDATE OR DELETE ON control.invoice_lines FOR EACH ROW EXECUTE FUNCTION control.invoice_lines_freeze();
GRANT SELECT ON control.invoice_lines TO platform_ro;  GRANT SELECT, INSERT, UPDATE, DELETE ON control.invoice_lines TO control_rw;   -- DELETE only while DRAFT (trigger)

-- LLD-R1-DB-064 control.payments
CREATE TABLE control.payments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  rail text NOT NULL CHECK (rail IN ('RAIL1','RAIL2','RAIL3')),
  source text NOT NULL CHECK (source IN ('GATEWAY','BANK_TRANSFER','CHEQUE')),
  gateway_payment_ref text UNIQUE,
  bank_reference text CHECK (length(bank_reference) <= 60),
  amount numeric(20,4) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR',
  received_on date NOT NULL,
  recorded_by text NOT NULL,                                  -- 'GATEWAY' or operator id
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source = 'GATEWAY') = (gateway_payment_ref IS NOT NULL))
);
CREATE UNIQUE INDEX payments_bank_ref_uq ON control.payments (tenant_id, bank_reference) WHERE bank_reference IS NOT NULL;   -- manual double-entry guard
GRANT SELECT ON control.payments TO platform_ro;  GRANT SELECT, INSERT ON control.payments TO control_rw;
CREATE TRIGGER payments_immutable BEFORE UPDATE OR DELETE ON control.payments FOR EACH ROW EXECUTE FUNCTION control.reject_mutation();

-- LLD-R1-DB-065 control.payment_allocations — "partial payments and over-payments create allocation entries" [BP] §4.5. Append-only.
CREATE TABLE control.payment_allocations (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES control.payments(id),
  invoice_id uuid NOT NULL REFERENCES control.invoices(id),
  amount numeric(20,4) NOT NULL CHECK (amount > 0),
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, invoice_id)
);
GRANT SELECT ON control.payment_allocations TO platform_ro;  GRANT SELECT, INSERT ON control.payment_allocations TO control_rw;
CREATE TRIGGER payment_allocations_immutable BEFORE UPDATE OR DELETE ON control.payment_allocations FOR EACH ROW EXECUTE FUNCTION control.reject_mutation();

-- LLD-R1-DB-066 control.receivables_ledger — append-only [BP] §4.7 receivables ledger (TDS kinds added with BL-06, R2a).
CREATE TABLE control.receivables_ledger (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  entry_kind text NOT NULL CHECK (entry_kind IN ('INVOICE','PAYMENT','UNAPPLIED_CREDIT','CREDIT_APPLIED','ADJUSTMENT')),
  amount numeric(20,4) NOT NULL CHECK (amount <> 0),          -- + increases what the customer owes
  invoice_id uuid REFERENCES control.invoices(id),
  payment_id uuid REFERENCES control.payments(id),
  adjustment_request_id uuid,                                 -- control.billing_adjustment_requests (two-person)
  entry_key text NOT NULL UNIQUE,
  reason text CHECK (length(reason) <= 500),
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (entry_kind <> 'ADJUSTMENT' OR (adjustment_request_id IS NOT NULL AND reason IS NOT NULL)),
  CHECK ((entry_kind = 'INVOICE' AND amount > 0) OR (entry_kind IN ('PAYMENT','CREDIT_APPLIED') AND amount < 0)
         OR (entry_kind = 'UNAPPLIED_CREDIT' AND amount < 0) OR entry_kind = 'ADJUSTMENT')
);
CREATE INDEX receivables_ledger_tenant_idx ON control.receivables_ledger (tenant_id, created_at);
GRANT SELECT ON control.receivables_ledger TO platform_ro;  GRANT SELECT, INSERT ON control.receivables_ledger TO control_rw;
CREATE TRIGGER receivables_ledger_immutable BEFORE UPDATE OR DELETE ON control.receivables_ledger FOR EACH ROW EXECUTE FUNCTION control.reject_mutation();
CREATE TRIGGER receivables_ledger_no_truncate BEFORE TRUNCATE ON control.receivables_ledger FOR EACH STATEMENT EXECUTE FUNCTION control.reject_mutation();

-- LLD-R1-DB-082 control.billing_adjustment_requests — two-person receivable adjustments (R0 approval_requests CHECK is frozen; not reused).
CREATE TABLE control.billing_adjustment_requests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  invoice_id uuid REFERENCES control.invoices(id),
  amount numeric(20,4) NOT NULL CHECK (amount <> 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','EXECUTED','EXPIRED')),
  requested_by uuid NOT NULL, decided_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, expires_at timestamptz NOT NULL,
  version int NOT NULL DEFAULT 1,
  CONSTRAINT two_person CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CONSTRAINT decided_pair CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
GRANT SELECT ON control.billing_adjustment_requests TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_adjustment_requests TO control_rw;

-- LLD-R1-DB-067 control.billable_snapshots — [BP] §4.2 daily snapshot at 23:59 IST.
CREATE TABLE control.billable_snapshots (
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  snapshot_date date NOT NULL,
  active_count int NOT NULL CHECK (active_count >= 0),
  billable_count int NOT NULL CHECK (billable_count >= 0),
  excluded_24h_count int NOT NULL DEFAULT 0,
  exited_still_billable_count int NOT NULL DEFAULT 0,
  rule_version text NOT NULL,                                 -- 'BILLABLE-1'
  computed_at timestamptz NOT NULL DEFAULT now(),
  locked_by_invoice_id uuid REFERENCES control.invoices(id),  -- immutable once referenced
  PRIMARY KEY (tenant_id, snapshot_date)
);
GRANT SELECT ON control.billable_snapshots TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billable_snapshots TO control_rw;

-- LLD-R1-DB-068 control.gateway_events — [BP] §4.8 unique event_id, signature-verified only.
CREATE TABLE control.gateway_events (
  provider text NOT NULL CHECK (provider IN ('razorpay','stripe')),
  event_id text NOT NULL,
  event_type text NOT NULL,
  tenant_id uuid REFERENCES control.tenants(id),              -- resolved from control.webhook_mappings / gateway refs; NULL if unknown
  event_created_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  signature_verified boolean NOT NULL CHECK (signature_verified),   -- unverified events are never stored
  payload jsonb NOT NULL CHECK (octet_length(payload::text) <= 65536),   -- allowlisted fields only; no card/bank numbers
  payload_sha256 bytea NOT NULL CHECK (octet_length(payload_sha256) = 32),
  status text NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','PROCESSED','IGNORED_STALE','IGNORED_UNKNOWN','FAILED')),
  processed_at timestamptz, error text,
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX gateway_events_pending_idx ON control.gateway_events (received_at) WHERE status IN ('RECEIVED','FAILED');
GRANT SELECT ON control.gateway_events TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.gateway_events TO control_rw;

-- LLD-R1-DB-069 control.dunning_cases — [BP] §4.6, §5.2.12.
CREATE TABLE control.dunning_cases (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  invoice_id uuid NOT NULL REFERENCES control.invoices(id),
  rail text NOT NULL CHECK (rail IN ('RAIL1','RAIL2','RAIL3')),
  stage text NOT NULL CHECK (stage IN ('RETRY_1','RETRY_2','RETRY_3','REMINDER','DUE','OVERDUE','PAST_DUE','GRACE','SUSPENDED')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED','CANCELLED')),
  next_action_at timestamptz,
  grace_ends_at timestamptz,
  extensions_used smallint NOT NULL DEFAULT 0 CHECK (extensions_used BETWEEN 0 AND 2),   -- [BP] "capped at 2"
  last_action_at timestamptz, deferred_reason text,           -- e.g. PAYROLL_IN_FLIGHT (R2a)
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX dunning_cases_open_uq ON control.dunning_cases (invoice_id) WHERE status = 'OPEN';
CREATE INDEX dunning_cases_due_idx ON control.dunning_cases (next_action_at) WHERE status = 'OPEN';
GRANT SELECT ON control.dunning_cases TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.dunning_cases TO control_rw;

-- LLD-R1-DB-081 control.billing_reconciliation_items — [BP] §4.8 daily reconciliation discrepancies.
CREATE TABLE control.billing_reconciliation_items (
  id uuid PRIMARY KEY,
  run_date date NOT NULL,
  provider text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('MISSING_INTERNAL','MISSING_GATEWAY','AMOUNT_MISMATCH','STATUS_MISMATCH')),
  tenant_id uuid REFERENCES control.tenants(id),
  internal_ref text, gateway_ref text,
  detail jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED','ACCEPTED')),
  resolved_by uuid, resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_reconciliation_open_idx ON control.billing_reconciliation_items (run_date) WHERE status = 'OPEN';
GRANT SELECT ON control.billing_reconciliation_items TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.billing_reconciliation_items TO control_rw;

-- LLD-R1-DB-070 control.free_tier_claims — "one free-tier tenant per verified entity" [BP] §2.5 (PK is the guarantee).
CREATE TABLE control.free_tier_claims (
  entity_type text NOT NULL CHECK (entity_type IN ('PAN','GSTIN','DOMAIN')),
  entity_ref text NOT NULL,                                   -- normalized (upper-case PAN/GSTIN; lower-case registrable domain)
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  signup_request_id uuid,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_ref)
);
GRANT SELECT ON control.free_tier_claims TO platform_ro;  GRANT SELECT, INSERT ON control.free_tier_claims TO control_rw;

-- LLD-R1-DB-071 control.signup_requests — PA-17 (§5.2.17).
CREATE TABLE control.signup_requests (
  id uuid PRIMARY KEY,
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','EMAIL_VERIFIED','ENTITY_PENDING_REVIEW','APPROVED',
                                                            'PROVISIONING','COMPLETED','REJECTED','EXPIRED')),
  legal_name text NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('PAN','GSTIN','DOMAIN')),
  entity_ref text NOT NULL,                                   -- business identifier (Class C)
  admin_email_enc bytea NOT NULL,                             -- ESDK Class C platform key
  admin_email_sha256 bytea NOT NULL CHECK (octet_length(admin_email_sha256) = 32),   -- salted, for rate limiting / dedupe
  email_verify_token_sha256 bytea,
  ip_hash bytea NOT NULL, domain_hash bytea, instrument_hash bytea,   -- salted hashes [BP] §2.5 rate-limit dimensions
  evidence_object_key text,                                   -- uploaded proof in the platform signup bucket (Class C)
  verification_result text CHECK (verification_result IN ('VERIFIED','REJECTED','PENDING_REVIEW')),
  reject_reason text,
  reviewer_operator_id uuid,
  tenant_id uuid REFERENCES control.tenants(id),
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','hi')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1
);
CREATE INDEX signup_requests_review_idx ON control.signup_requests (status, created_at) WHERE status = 'ENTITY_PENDING_REVIEW';
CREATE INDEX signup_requests_ip_idx ON control.signup_requests (ip_hash, created_at);
GRANT SELECT ON control.signup_requests TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.signup_requests TO control_rw;

-- LLD-R1-DB-072 control.tenant_health_snapshots — PA-11 (no tenant business data).
CREATE TABLE control.tenant_health_snapshots (
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  captured_at timestamptz NOT NULL,
  dlq_items int NOT NULL DEFAULT 0, failed_jobs_24h int NOT NULL DEFAULT 0,
  outbox_backlog int NOT NULL DEFAULT 0, oldest_unpublished_age_s int NOT NULL DEFAULT 0,
  queue_wait_p95_ms jsonb NOT NULL DEFAULT '{}',              -- {queueClass: ms}
  health text NOT NULL CHECK (health IN ('OK','WARN','CRITICAL')),
  PRIMARY KEY (tenant_id, captured_at)
);
GRANT SELECT ON control.tenant_health_snapshots TO platform_ro;  GRANT SELECT, INSERT, DELETE ON control.tenant_health_snapshots TO control_rw;
```

### 6.2.6 Global reference DDL (`ref`) — R1 additions

```sql
-- LLD-R1-DB-076 ref.person_pii_fields — catalog of person_pii field keys (R0 DB-022 regex already admits them; no R0 DDL change).
CREATE TABLE ref.person_pii_fields (
  field_key text PRIMARY KEY CHECK (field_key ~ '^[a-z_]{2,40}$'),
  data_class text NOT NULL CHECK (data_class IN ('A','B')),
  retention_record_type text NOT NULL REFERENCES ref.retention_policies(record_type),
  blind_index boolean NOT NULL, last4 boolean NOT NULL,
  self_service_change boolean NOT NULL, proof_required boolean NOT NULL,
  validator text NOT NULL,                                    -- validator key in packages/contracts/pii (e.g. PAN_FORMAT)
  since_release text NOT NULL
);
-- LLD-R1-DB-077 ref.gst_states — GST state/UT codes for place of supply. Seed loaded from the official list and reviewed under OPEN-R1-04;
-- no values are written in this LLD.
CREATE TABLE ref.gst_states (
  state_code text PRIMARY KEY CHECK (state_code ~ '^[0-9]{2}$'),
  name text NOT NULL, is_union_territory boolean NOT NULL,
  source_ref text NOT NULL, reviewed_by text, reviewed_at timestamptz
);
-- LLD-R1-DB-073 ref.request_category_templates — starter categories (generic, no legal content).
CREATE TABLE ref.request_category_templates (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_i18n jsonb NOT NULL, default_form jsonb NOT NULL, suggested_queue_code text NOT NULL,
  confidential boolean NOT NULL DEFAULT false, approval_suggested boolean NOT NULL DEFAULT false, since_release text NOT NULL
);
-- LLD-R1-DB-074 ref.import_templates — column maps (EMS native in R1; competitor formats per OPEN-R1-08).
CREATE TABLE ref.import_templates (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  import_kind text NOT NULL, source_format text NOT NULL, version int NOT NULL,
  column_map jsonb NOT NULL, since_release text NOT NULL
);
-- LLD-R1-DB-075 ref.webhook_event_types — public event subset for outbound webhooks.
CREATE TABLE ref.webhook_event_types (
  event_type text NOT NULL, event_version smallint NOT NULL,
  public_name text NOT NULL UNIQUE, payload_schema jsonb NOT NULL, since_release text NOT NULL,
  PRIMARY KEY (event_type, event_version),
  FOREIGN KEY (event_type, event_version) REFERENCES ref.event_registry (event_type, event_version)
);
```

Grants come from the R0 default privileges on `ref` (SELECT to all four runtime roles).

### 6.2.7 Per-table applicability matrix

Legend as R0 §6.2.5: **T** `tenant_id`, **V** `version`, **SD** soft delete, **ED** effective dating, **R** retention (record type, values SEED — OPEN-R0-06), **E** encryption, **P** partitioning.

| Table | T | V | SD | ED | R | E | P |
|---|---|---|---|---|---|---|---|
| app.employees | Applicable — PK, RLS | Applicable — ETag | N/A — VOIDED/EXITED status; row kept (ledgers reference it) | N/A — dated facts (`joining_date`, exit); history in DB-002 | `profile_contact` A for linked person data; employee row C — kept for `EMPLOYMENT_DURATION` + B retention of dependent ledgers | N/A — no Class A/B column (identifiers in `person_pii`) | N/A — ≤ 10⁵ rows/tenant |
| app.employment_records | Applicable | Applicable | N/A — closed by `effective_to` | Applicable — `daterange` EXCLUDE, current = `effective_to IS NULL` | C, with employee | N/A | N/A |
| app.directory_entries | Applicable | N/A — projection | N/A — deleted on VOIDED | N/A | rebuilt from source | Applicable — name tokens as HMAC-A blind indexes; no plaintext | N/A |
| app.custom_field_values | Applicable | N/A — projection | N/A — deleted with field retirement | N/A | follows owning entity | N/A — only `reportable` fields, which can never be `pii_class` (R0 CHECK) | N/A |
| app.employee_number_series | Applicable | N/A — locked counter | N/A | N/A | C | N/A | N/A |
| app.onboarding_templates | Applicable | Applicable (+ `version_no` rows) | N/A — RETIRED | N/A — versions | C | N/A | N/A |
| app.onboarding_cases / tasks | Applicable | Applicable | N/A — CANCELLED / WAIVED | N/A | `workflow_history` B | N/A | N/A |
| app.probation_reviews | Applicable | Applicable | N/A | N/A | `workflow_history` B | Applicable — `comment_enc` KEK-B | N/A |
| app.data_change_requests | Applicable | Applicable | N/A — terminal states; proposed value cleared on reject/withdraw | N/A | `identity_kyc` A / payroll identifiers B per field | Applicable — `proposed_value_enc` under the field's class KEK | N/A |
| app.leave_types / leave_policies | Applicable | Applicable | N/A — ARCHIVED | N/A | C | N/A | N/A |
| app.leave_policy_versions | Applicable | Applicable (+ `version_no`) | N/A — RETIRED | Applicable — EXCLUDE on non-DRAFT periods | C | N/A | N/A |
| app.leave_policy_assignments | Applicable | Applicable | N/A — end-dated | Applicable — EXCLUDE per (type, scope) | C | N/A | N/A |
| app.leave_requests | Applicable | Applicable | N/A — terminal statuses | N/A — date span, overlap EXCLUDE on half-day slots | `derived_attendance_leave` B | Applicable — `reason_enc` KEK-A | N/A — ≤ 10⁶ rows/tenant/year; revisit (§14) |
| app.leave_ledger_entries | Applicable | N/A — immutable | N/A — compensating entries | N/A — `effective_date` per row | `derived_attendance_leave` B 8 y seed | N/A — quantities and IDs only | Applicable — RANGE(`posted_on`) monthly [BP] §11.6; registry DB-016 (ADR-005); children created 12 months ahead; never dropped in R1 (PA-24, R2b) |
| app.leave_ledger_keys | Applicable | N/A | N/A | N/A | with ledger | N/A | N/A — narrow registry (ADR-005) |
| app.leave_balances | Applicable | Applicable | N/A | N/A | with ledger | N/A | N/A |
| app.leave_accrual_runs | Applicable | N/A | N/A | N/A | C 2 y `[ASSUMPTION]` | N/A | N/A |
| app.holiday_calendars / holidays / assignments | Applicable | Applicable (calendars, assignments) / N/A (holidays) | N/A — ARCHIVED; holidays deleted only in DRAFT | Applicable — `year` + revision; assignments per year | C | N/A | N/A |
| app.optional_holiday_selections | Applicable | N/A | N/A — WITHDRAWN | N/A | `derived_attendance_leave` B | N/A | N/A |
| app.attendance_punches | Applicable | N/A — immutable | N/A — compensating entries (R2a regularization) | N/A — `shift_date`, `effective_period` | `attendance_punches` A 3 y seed | N/A in R1 — no Class A value captured by web punch (geo/device NULL); R2a/R3 decide field encryption of `geo_point` (RK-15: physical deletion at offboarding) | Applicable — RANGE(`shift_date`) monthly; registry DB-024 (ADR-005) |
| app.attendance_punch_keys | Applicable | N/A | N/A | N/A | with punches | N/A | N/A |
| app.attendance_days | Applicable | N/A — recomputed | N/A — recomputed | N/A | `derived_attendance_leave` B | N/A | N/A in R1 — candidate monthly partitioning in R2a when payroll volumes are known (OPEN-R1-06) |
| app.inbox_items | Applicable | Applicable | N/A — closed rows deleted after 90 d `[ASSUMPTION]` | N/A | operational 90 d | N/A — Class C summary only | N/A |
| app.deep_link_tokens | Applicable | N/A — single-use update | N/A | N/A — `expires_at` | 30 d after expiry `[ASSUMPTION]` | N/A — secret only as SHA-256 in control | N/A |
| app.out_of_office_windows | Applicable | Applicable | N/A — REVOKED | Applicable — `tstzrange` EXCLUDE | C | N/A | N/A |
| app.request_index | Applicable | N/A — projection | N/A | N/A | follows source | N/A | N/A |
| app.ticket_queues / members / categories | Applicable | Applicable / N/A / Applicable | N/A — ARCHIVED / delete membership | N/A | C | N/A | N/A |
| app.request_form_versions | Applicable | Applicable (+ `version_no`) | N/A — RETIRED | N/A — versions | C | N/A | N/A |
| app.tickets | Applicable | Applicable | N/A — terminal statuses | N/A | `operational_tickets` A 3 y AFTER_CLOSURE seed | Applicable — subject, description, answers, resolution KEK-A | N/A |
| app.ticket_counters | Applicable | N/A | N/A | N/A | C | N/A | N/A |
| app.ticket_comments / ticket_events | Applicable | N/A — immutable | N/A | N/A | `operational_tickets` A | Applicable (comments `body_enc` KEK-A) / N/A (events) | N/A |
| app.ticket_case_members | Applicable | N/A | N/A — row delete (membership change audited) | N/A | with ticket | N/A | N/A |
| app.policies / policy_versions | Applicable | Applicable | N/A — ARCHIVED / RETIRED | Applicable — `effective_from` of versions | B — `policy_documents` B UNTIL_REPLACED (new seed record type, `[ASSUMPTION]`, OPEN-R0-06) | N/A | N/A |
| app.policy_ack_requests | Applicable | Applicable | N/A | N/A | `workflow_history` B | N/A | N/A |
| app.policy_acknowledgments | Applicable | N/A — immutable | N/A | N/A | `workflow_history` B 8 y seed | Applicable — `client_ip_enc` KEK-B | N/A |
| app.document_templates / versions | Applicable | Applicable | N/A — ARCHIVED / RETIRED | N/A — versions | C | N/A | N/A |
| app.generated_letters | Applicable | Applicable | N/A — DISCARDED | N/A | `personal_documents` A | Applicable — PDF object Class A (ESDK) | N/A |
| app.employee_documents | Applicable | Applicable | Applicable — `status=DELETED`, `deleted_at/by`; object soft-deleted via R0 SO-06 | N/A | `personal_documents` A | Applicable — `title_enc` KEK-A; object Class A | N/A |
| app.announcements | Applicable | Applicable | N/A — WITHDRAWN / EXPIRED | Applicable — `publish_at` / `expires_at` window | C 2 y `[ASSUMPTION]` | N/A | N/A |
| app.import_jobs / batches / row_results | Applicable | Applicable (jobs) / N/A | N/A | N/A | `import_records` C 1 y `[ASSUMPTION]`; source file per purpose (A, 30 d `[ASSUMPTION]`) | N/A — row results hold no cell values | N/A |
| app.export_jobs | Applicable | Applicable | N/A — EXPIRED (object deleted) | N/A | object TTL 72 h `[ASSUMPTION]` | Applicable — CSV object Class A/B | N/A |
| app.api_keys | Applicable | Applicable | N/A — REVOKED/EXPIRED | N/A — `expires_at` | C | Applicable — secret only as SHA-256 (control) | N/A |
| app.webhook_subscriptions | Applicable | Applicable | N/A — DISABLED | N/A | C | Applicable — signing secret in secret store, never in DB | N/A |
| app.webhook_deliveries | Applicable | N/A | N/A — deleted after 30 d `[ASSUMPTION]` | N/A | operational 30 d | N/A — payload not stored | N/A |
| app.notification_preferences | Applicable | Applicable | N/A | N/A | C | N/A | N/A |
| control.billing_plans / plan_versions | N/A — global catalog | N/A / Applicable | N/A — ARCHIVED/RETIRED | Applicable (versions) — EXCLUDE per plan & period | `billing` C 8 y | N/A | N/A |
| control.billing_tax_rates / supplier_entities | N/A — global | N/A / Applicable | N/A | Applicable — EXCLUDE / `effective_*` | `billing` C 8 y | N/A | N/A |
| control.billing_accounts | Applicable — PK | Applicable | N/A | N/A | `billing` C 8 y | Applicable — contact and address ESDK Class C platform key | N/A |
| control.subscriptions / mandates | Applicable | Applicable | N/A — terminal states | N/A — periods | `billing` C 8 y | N/A | N/A |
| control.invoice_number_series | N/A — per supplier entity | N/A — locked counter | N/A | N/A — per fiscal year | `billing` C | N/A | N/A |
| control.invoices / invoice_lines | Applicable | Applicable (invoices) | N/A — DISCARDED only before issue; issued immutable | N/A | `billing` C 8 y | N/A | N/A — low volume |
| control.payments / payment_allocations / receivables_ledger | Applicable | N/A — immutable | N/A — compensating rows | N/A | `billing` C 8 y | N/A | N/A |
| control.billing_adjustment_requests | Applicable | Applicable | N/A | N/A | `billing` C 8 y | N/A | N/A |
| control.billable_snapshots | Applicable | N/A — immutable once locked | N/A | N/A — dated | `billing` C 8 y (invoice evidence) | N/A | N/A — 365 rows/tenant/year |
| control.gateway_events | Applicable (nullable) | N/A | N/A | N/A | `billing` C 8 y | N/A — allowlisted Class C fields only | N/A — revisit at 10 M rows |
| control.dunning_cases | Applicable | Applicable | N/A | N/A | `billing` C 8 y | N/A | N/A |
| control.billing_reconciliation_items | Applicable (nullable) | N/A | N/A | N/A | `billing` C 8 y | N/A | N/A |
| control.free_tier_claims | Applicable | N/A | N/A — kept for tenant life + retention (abuse evidence) | N/A | `platform_security_audit` C 7 y | N/A — business identifier | N/A |
| control.signup_requests | Applicable (after provisioning) | Applicable | N/A — terminal states | N/A | C 1 y after terminal `[ASSUMPTION]`; email ciphertext cleared at COMPLETED + 30 d | Applicable — admin email ESDK Class C; IP/domain/instrument as salted hashes | N/A |
| control.tenant_health_snapshots | Applicable | N/A | N/A — rolling delete | N/A | 30 d `[ASSUMPTION]` | N/A | N/A |
| ref.* (5 R1 tables) | N/A — global | N/A — seed versioned | N/A | N/A | until replaced | N/A | N/A |

New retention record types requested from counsel (seeded with `reviewed_by = NULL`, OPEN-R0-06): `policy_documents` B UNTIL_REPLACED, `import_records` C 1 y ROLLING, `inbox_operational` C 90 d ROLLING. Existing R0 record types cover the rest.

### 6.2.8 Index rationale (key indexes)

| Index | Access pattern | Predicate | Columns / order | Selectivity |
|---|---|---|---|---|
| `inbox_items_assignee_idx` | "My open items by due date" — the 300 ms p95 path | `state='OPEN' AND assignee_user_id IS NOT NULL` | tenant, assignee, due_at, id (keyset) | Partial; tens of rows per user |
| `leave_ledger_account_idx` | Ledger history / balance rebuild per account | — | tenant, employee, type, posted_on, id | High; partition pruning on `posted_on` for ranges |
| `leave_ledger_effective_idx` | R2a payroll snapshot: leave by effective date | — | tenant, effective_date, employee | High |
| `leave_requests` EXCLUDE (gist) | Overlap rejection | live statuses | tenant, employee, slot_range | Exact |
| `leave_requests_calendar_idx` | Team calendar date window | live statuses | tenant, start_date, end_date | Medium; filtered by the team's employee ids |
| `employment_records_manager_idx` | Direct reports as of date; reports walk | `manager_employee_id IS NOT NULL` | tenant, manager, effective_from | High |
| `employment_records_employee_idx` | Record as of date | — | tenant, employee, effective_from DESC | Unique-ish |
| `directory_name_gin` | Name search by blind-indexed token/prefix | — | tenant (btree_gin), token array | High within tenant |
| `attendance_punches_employee_idx` | Monthly view, day derivation | — | tenant, employee, shift_date, server_received_at | High; partition pruning |
| `tickets_queue_open_idx` | Agent queue view by SLA | open statuses | tenant, queue, status, resolution_due_at, id | Partial |
| `request_index_requester_idx` | "My requests" keyset | — | tenant, requester, updated_at DESC, id | High |
| `subscriptions_renewal_idx` (control) | Renewal sweep | ACTIVE/PAST_DUE | current_period_end | Partial (control schema: no tenant-leading rule) |
| `dunning_cases_due_idx` (control) | Dunning sweep | OPEN | next_action_at | Partial |

### 6.2.9 DDL object count reconciliation (R1 additions only)

Counting convention identical to R0 §6.2.7 (one object per explicit `CREATE`; constraints and implicit indexes not counted; GRANT/REVOKE/ALTER … ADD FOREIGN KEY create no counted object).

| Category | Count | Notes |
|---|---:|---|
| DB catalog entries | 83 | `LLD-R1-DB-000` (schema `ext`, 2 extensions) + `LLD-R1-DB-001..082` |
| Logical tables | 82 | app 56, control 21, ref 5 |
| — regular / partitioned | 80 / 2 | partitioned: `leave_ledger_entries`, `attendance_punches` |
| Partitions in the DDL text | 2 | the two DEFAULT partitions; monthly children by migrations 0106 and 0109 and the partition pipeline |
| Functions | 5 | `app.versioned_row_freeze`, `app.holidays_draft_only`, `control.reject_mutation`, `control.invoice_freeze`, `control.invoice_lines_freeze` (R0 `app.reject_mutation` reused) |
| Triggers | 22 | app 15 + control 7 (listed in the note below) |
| Explicit indexes | 75 | `CREATE [UNIQUE] INDEX` statements in §6.2.2–§6.2.5 (counted mechanically from the DDL text, 2026-12-02) |
| Extensions / schemas | 2 / 1 | `postgis`, `btree_gin` / `ext` |
| Roles | 0 | none added |
| RLS policies | 58 | 56 `app` tables + 2 default partitions |

Note on triggers: counted from the DDL text — app: `onboarding_templates_freeze`, `leave_policy_versions_freeze`, `leave_ledger_immutable`, `leave_ledger_no_truncate`, `leave_ledger_keys_immutable`, `holidays_draft_only`, `attendance_punches_immutable`, `attendance_punches_no_truncate`, `attendance_punch_keys_immutable`, `request_form_versions_freeze`, `ticket_comments_immutable`, `ticket_events_immutable`, `policy_versions_freeze`, `policy_acknowledgments_immutable`, `document_template_versions_freeze` = **15**; control: `invoices_freeze`, `invoices_no_delete`, `invoice_lines_freeze`, `payments_immutable`, `payment_allocations_immutable`, `receivables_ledger_immutable`, `receivables_ledger_no_truncate` = **7**; total **22**. Tables, indexes, policies, triggers and functions were counted mechanically from the DDL text of §6.2 (2026-12-02); Section 18 repeats the check against the migration files.

**Physical DDL objects (R1):** 82 tables + 2 partitions + 5 functions + 22 triggers + 75 indexes + 2 extensions + 1 schema + 58 policies = **247**.

## 6.3 Tenant Isolation Proof

The R0 fail-closed chain (R0 §6.3: verified source → TenantTx GUC → forced RLS → composite FKs → per-tenant keys) covers every R1 tenant table because each one follows the template (Gate 1 scans all 56 new `app` tables and both default partitions; monthly children are created with the RLS block by the partition pipeline and scanned too). R1-specific paths:

| Path | Tenant source | Verification | Unset / invalid behaviour | Proof test |
|---|---|---|---|---|
| HTTP (all R1 tenant routes) | JWT `tid` (R0) | as R0 | as R0 | TEST-075 |
| API keys (PA-10) | Verified credential mapping `API_KEY` (LLD-R0-ADR-005) | SHA-256 lookup on `platform_ro`; `ACTIVE`, not expired; then `app.api_keys` row in TenantTx must be `ACTIVE` and match `credential_mapping_id` | 401 `AUTH_TOKEN_INVALID`; no tenant context | TEST-002 |
| Deep links (ES-11) | Verified credential mapping `DEEP_LINK_KEY` | as above + `deep_link_tokens` row unused, unexpired, item OPEN, user ACTIVE | 401 `AUTH_DEEP_LINK_INVALID` (same response for unknown, used, expired — no oracle) | TEST-035 |
| Public signup (PA-17) | none — no tenant exists | control-plane only; tenant created by the R0 provisioning saga | no tenant data reachable; `control_rw` writes only `signup_requests` | TEST-008 |
| Gateway webhooks (BL-12) | Provider signature, then `control.webhook_mappings(provider='razorpay')` / gateway refs → `tenant_id` | signature first [BP] §4.8 | unknown mapping → stored with `tenant_id NULL`, `IGNORED_UNKNOWN`, 200 | TEST-023 |
| Workers: projections, accrual, day derivation, imports, exports, letters, webhooks | Signed job envelope (R0) | as R0; envelope `tenantId` must equal the event's tenant | DLQ + `SYSTEM_ENVELOPE_INVALID` | TEST-075 |
| Scheduled per-tenant jobs (accrual, billable snapshot, sweeps) | Platform scheduler mints one envelope per tenant (R0) | as R0 | scheduler never opens a TenantTx itself | TEST-075 |
| Billable snapshot (cross-plane) | Envelope (tenant read) + control transaction keyed by the **envelope's** tenant id | the control write uses `envelope.tenantId`, never a value read from tenant data | mismatch impossible by construction; asserted in code | TEST-021 |
| Tenant-facing billing APIs | JWT `tid` → `BillingFacade` uses `ctx.tenantId` on the control pool | no tenant id parameter exists in billing DTOs | — | TEST-007 |
| Files (letters, documents, imports, exports) | `storage_objects` row in TenantTx (R0) | R0 + owner authorizer | 404 | TEST-027 |
| Imports | Envelope; file object resolved inside TenantTx; handlers write through owner facades in the same TenantTx | RLS | DLQ | TEST-010 |
| Exports / reports | Replica TenantTx (`analytics_ro`, RLS enforced) | R0 | zero rows | TEST-053 |
| Search (directory) | TenantTx; blind indexes keyed per tenant (a token hash from another tenant can never match) | RLS + per-tenant HMAC key | zero rows | TEST-043 |
| Outbound webhooks | Delivery rows created only from the tenant's own events inside its TenantTx | RLS; subscription lookup in the same tenant | — | TEST-004 |
| Confidential cases (within a tenant) | Membership predicate in the repository (ADR-002) | applies to list, read, comment, inbox, export | 404 `NOT_FOUND_RESOURCE` | TEST-058, TEST-059 |
| AI | Not in R1 | — | — | — |
| Mobile | PWA uses the HTTP path; native mobile R3 | — | — | — |

Cache isolation: new Redis keys follow `t:{tenantId}:…` (`t:{tid}:rl:…` reports cache, `t:{tid}:inbox:cnt:{userId}`, `t:{tid}:cfg:…`); control keys (`rl:signup:…`, `q:fair:{class}:{tid}`, `q:sem:{class}:{tid}`) carry no tenant data.

## 6.4 Migration Strategy

R0 tooling and rules apply unchanged (plain SQL files, `migrator`, direct connection, expand → backfill → switch → contract, N/N-1, `-- ems:phase` / `-- ems:reversible` headers, rehearsal on staging, `prisma db pull` diff in CI). R1-specific points:

- **Prisma and PostGIS** `[ASSUMPTION — AD-01 spike]`: `prisma db pull` renders `geo_point` as `Unsupported("geography")`; the CI diff must stay stable with the `ext` schema excluded from Prisma's schema list; Prisma Client cannot read or write `Unsupported` columns, so `geo_point` (first written in R2a, AT-12) is accessed through parameterised raw SQL in the attendance repository. In R1 the column is always NULL and never selected.
- **Partitioned tables:** migrations create the parent, the DEFAULT partition and the initial monthly children (with the RLS block); the R0 partition-maintenance pipeline is extended to `leave_ledger_entries` and `attendance_punches` (12 months ahead; alert when < 3 future partitions or a DEFAULT partition has rows, JOB-026).
- **Opening-balance imports** may post ledger entries with `posted_on` = the import date (not a historic date), so no back-dated partitions are needed beyond the 24 months created up front `[ASSUMPTION]`.
- **Control tables** are added to `packages/db/control-allowlist.txt` in the same migration that creates them (Gate 1 fails otherwise).

R1 migration sequence (vertical-slice order, Section 17; numbering continues after R0 `0013`):

| # | Migration | Slice | Rollback |
|---|---|---|---|
| 0101 | schema `ext`, PostGIS, btree_gin (DB-000) | SLC-R1-07 (may be applied early in SLC-R1-01) | drop (no dependants yet) |
| 0102 | `ref.person_pii_fields`, `ref.gst_states` (structure), `ref.request_category_templates`, `ref.import_templates`, `ref.webhook_event_types`; R1 permissions, roles, templates, upload purposes, retention record types, event registry rows (seeds) | SLC-R1-01 | drop tables; seed rows deleted by key |
| 0103 | `app.versioned_row_freeze()`, `custom_field_values`, `notification_preferences` | SLC-R1-01 | drop |
| 0104 | `employees`, `employment_records`, `employee_number_series`, `directory_entries`, `data_change_requests` | SLC-R1-02 | drop |
| 0105 | holiday calendars, holidays, assignments, selections; leave types, policies, versions, assignments | SLC-R1-03 | drop |
| 0106 | leave ledger (partitioned + 37 children), ledger keys, balances, accrual runs | SLC-R1-04 | drop |
| 0107 | inbox items, deep-link tokens, out-of-office, request index | SLC-R1-05 | drop |
| 0108 | `leave_requests` | SLC-R1-06 | drop |
| 0109 | attendance punches (partitioned + 37 children), punch keys, attendance days | SLC-R1-07 | drop |
| 0110 | ticket queues, members, categories, form versions, tickets, counters, comments, events, case members | SLC-R1-08 | drop |
| 0111 | policies, versions, ack requests, acknowledgments; document templates, versions, letters, employee documents | SLC-R1-09 | drop |
| 0112 | onboarding templates, cases, tasks; probation reviews | SLC-R1-10 | drop |
| 0113 | announcements | SLC-R1-11 | drop |
| 0114 | control billing tables (DB-056..069, 079..082), `control.reject_mutation`, invoice functions; FREE plan seed | SLC-R1-12 | drop (no rows in production before launch) |
| 0115 | `free_tier_claims`, `signup_requests` | SLC-R1-13 | drop |
| 0116 | import jobs, batches, row results, export jobs | SLC-R1-14 | drop |
| 0117 | API keys, webhook subscriptions, deliveries; `tenant_health_snapshots` | SLC-R1-15 | drop |

SLC-R1-07 depends only on SLC-R1-02, so 0109 may be applied before 0108 when slices run in parallel; the runner orders by number, so parallel slices merge their migrations in number order on `main` (rebase rule).

Every migration is `expand` and reversible while its tables are empty; once a slice is live in production, rollback is "disable the feature flag, keep the tables" (contract never runs in R1). Verification per migration as R0 §6.4 plus the `ext` exclusion check (TEST-076) and the frozen-R0 diff (TEST-080: no `ALTER`/`DROP` on any R0 object in R1 migrations, except `GRANT` additions none of which touch R0 tables).

## 6.5 Seed & Reference Data Lifecycle

| Dataset | Classification | Source | Owner | Version | Tenant override | Effective date | Migration / rollback | Audit | Env differences |
|---|---|---|---|---|---|---|---|---|---|
| R1 permissions, system-role permission additions, SoD seeds (§13.1) | global | this LLD | authz | `since_release='R1'` | custom roles (tenant) | release | 0102; additive only; system roles in existing tenants updated by idempotent data migration (R0 PV-04 rule) | `authz.role.seeded` | none |
| `ref.person_pii_fields` | global | this LLD (§5.4.1 classification) | identity + crypto | `since_release` | none | release | 0102 | migration PR approved by Compliance Owner (classification) | none |
| `ref.gst_states` | global, statutory reference | official GST state-code list, reviewed by tax advisor (OPEN-R1-04) | billing | `reviewed_at` | none | release | data migration once reviewed; until then the table is empty and checkout fails closed (`DOMAIN_BILLING_TAX_CONFIG_MISSING`) | migration PR approved by business owner | none |
| `control.billing_tax_rates`, `billing_supplier_entities` | environment-specific configuration | OPEN-R1-04 | billing | effective-dated rows | none | per row | entered through the console (two-person for rates); **never in migrations** | platform audit | production values only in prod; staging uses clearly fake test entities |
| `control.billing_plans`, `billing_plan_versions` | environment-specific configuration | OPEN-R1-01 (paid); FREE plan from [BP] §4.1 | billing | version rows | none | `effective_from` | FREE plan row (price 0, `max_active_employees` 25 [BP], modules per OPEN-R1-02) seeded by 0114; paid plans entered via console (two-person publish) | platform audit | per env |
| `ref.request_category_templates` | global | this LLD (generic: IT software request, asset request, reimbursement request, HR query, HR confidential case) | tickets | `since_release` | tenant copies into `request_categories` | release | 0102 | — | none |
| `ref.import_templates` | global | EMS native in R1; competitor formats after OPEN-R1-08 | data-io | `version` | none | release | 0102 + later additive migrations | — | none |
| `ref.webhook_event_types` | global | §5.4.11 list | integrations | `event_version` | subscriptions choose a subset | release | 0102 | CI contract test | none |
| `ref.upload_purposes` (R1 rows) | global | owning modules: `core_hr.data_change_proof` (A), `hr_documents.employee_document` (A), `hr_documents.letter` (A, server-generated), `policy.document` (B `[LLD-DECISION]`; R0 purposes allow A/B/PUBLIC only), `tickets.attachment` (A), `data_io.import_file` (A), `data_io.export_file` (A), `leave.attachment` (A; specified in §11.3) | storage | release | none | release | 0102 | — | none |
| `ref.notification_templates` (R1 keys) | global, tenant-overridable | modules (leave, inbox, tickets, policy, onboarding, probation, billing, signup) | notification | `version` | R0 override table | release | 0102 | override changes audited | none |
| `ref.event_registry` (R1 events EVT-001..033) | global | `packages/contracts/events` | eventing | `event_version` | none | release | 0102 | CI contract test | none |
| `ref.retention_policies` (3 new record types, §6.2.7) | global, counsel-governed | [ASSUMPTION] pending counsel | crypto + Compliance Owner | `reviewed_at` | none | release | 0102 with `reviewed_by = NULL` (OPEN-R0-06) | Compliance Owner PR approval | none |
| Leave types, policies, holiday calendars, onboarding templates, letter templates, request categories | tenant-owned | the tenant (optionally copied from starter templates) | owning module | versions | — | effective-dated | none in migrations; tenant data | audited per write | none |

No statutory leave entitlement, holiday list, GST rate, price or retention value is seeded by this LLD.

## 6.6 Configuration Hierarchy

The layer model and precedence are R0 §6.6 — **`[LLD-DECISION — PROVISIONAL]`, not frozen, Architecture Owner decision pending (CONFIG-HIERARCHY)**. R1 consumes them as written and does not deviate, so no ADR is needed; if the Architecture Owner changes R0 §6.6, the R1 namespaces below are re-validated before the R1 freeze (RK-01).

R1 namespaces (registered in `packages/contracts/config`, `piiAllowed: false` for all):

| Namespace | Keys (L0 default) | Allowed scopes (L2) | Entitlement ceiling (L1) | Source of the default |
|---|---|---|---|---|
| `locale` | `languages` (`["en","hi"]`), `default_locale` (`en`), `date_format` (`DD-MM-YYYY`), `number_format` (`INDIAN_GROUPING`) | TENANT, LEGAL_ENTITY, LOCATION, USER (`default_locale` only) | — | [BP] §6.7 (en/hi); formats `[ASSUMPTION]` |
| `core_hr` | `employee_no.mode` (`MANUAL`), `employee_no.series_key`, `probation.default_months` (`null`), `probation.reminder_days` (`[15,7]`), `onboarding.default_template` (`null`) | TENANT, LEGAL_ENTITY | CORE_HR | `[ASSUMPTION]` product defaults; probation `null` = none |
| `leave` | `cycle.default` (`FISCAL_YEAR`), `team_calendar.visibility` (`TEAM_ONLY`) | TENANT, LEGAL_ENTITY | LEAVE | `[ASSUMPTION]` |
| `attendance` | `weekly_off` (`["SUN"]`), `skew_threshold_minutes` (`5`), `punch.allow_pwa` (`true`) | TENANT, LEGAL_ENTITY, LOCATION | ATTENDANCE | skew 5 [BP] §6.2; weekly off `[ASSUMPTION]` |
| `tickets` | `default_priority` (`MEDIUM`), `requester_can_cancel` (`true`) | TENANT | CORE_HR (provisional, OPEN-R1-02) | `[ASSUMPTION]` |
| `inbox` | `bulk_max_items` (`50`), `deep_links.enabled` (`true`) | TENANT | — | `[ASSUMPTION]` |
| `exports` | `download_ttl_hours` (`72`) | TENANT | — | `[ASSUMPTION]` |
| `platform.concurrency` (L1 only, by plan tier) | `imports`, `exports`, `notifications` per-tenant caps | — | plan tier | `[ASSUMPTION]`, tuned under OPEN-R1-06 |
| `billing` (control-plane config, operator-set) | `dunning.rail3_reminder_days` (`[-7,0,3]`), `signup.limits`, `checkout.abandon_hours` (`24`) | platform only | — | `[ASSUMPTION]`; Rail 1 retries T+1/T+3/T+5 and 7-day grace are [BP] §4.6 constants in code |

Custom fields: R1 makes the R0 registry live for `employees`, `leave_requests` and `tickets` (R0 CHECK already lists them); reportable values are projected synchronously into `custom_field_values` (§5.4.12). Downgrade behaviour (R0 §6.6) applies when a plan change removes a module: values stay stored and resolve to L0.

Entitlement evaluation for R1 routes: `@RequireFeature(code)` with the provisional mapping in §13.1 (Section 13, Part 3) — CORE_HR for core-hr, onboarding, probation, data changes, documents, letters, policies, tickets and announcements; LEAVE for leave; ATTENDANCE for attendance and holiday calendars; platform routes (inbox, integrations, imports/exports, billing, notification preferences) need no module code. Final codes are OPEN-R1-02.

---

# 7. API Design, Versioning & Errors

R0 standards apply unchanged (R0 §7, [BP-CONSTRAINT] §11.1): `/api/v1`, RFC 9457, cursor pagination (max 200, default 50), `Idempotency-Key` on every non-GET command (24 h), `ETag`/`If-Match` (412), JSON Merge Patch, UUIDv7, ISO-8601 with offset, `MoneyString`; OpenAPI 3.1 generated from Zod (`packages/contracts/openapi/r1.json`). R1 adds `DecimalString` for leave quantities (§7.2). Three R1 routes are deliberately outside the tenant-JWT model and are listed with their own AuthN: public signup (no tenant yet), deep links (verified credential, ADR-005) and the Razorpay webhook (R0 API-055 route reused with provider `razorpay`).

## 7.1 Complete API Catalog

Legend — as R0 §7.1, plus: **AuthN** `AK` API key (verified credential mapping `API_KEY`; accepted on routes marked `JWT/AK`), `DL` deep-link secret, `PUB` public with CAPTCHA-style challenge `[LLD-DECISION]` and IP rate limit. **Ent.** module code per the provisional mapping (OPEN-R1-02): `CH` CORE_HR, `LV` LEAVE, `AT` ATTENDANCE, `—` platform. **Perm** keys are R1 additions finalised in Section 13.1; `self` = the caller acting on their own record (SELF scope). **Cap** capability when not the R0 default (`SIGN_IN_READ` for GET, `WRITE` otherwise). Every route emits the R0 `http.server.duration` span/metric; extra metrics are listed under Obs.

### Core HR (LLD-R1-DOM-001)

| ID | Method | Route | Purpose | AuthN | AuthZ (permission) | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-001 | GET, POST | /api/v1/employees | List / hire | JWT/AK | `core_hr.employee.read` (scope) / `core_hr.employee.write` | tid | CH | `HireEmployeeCommand {person{displayName, email?, phone?, locale}, legalEntityId, employeeNo?, joiningDate, employment{orgUnitId, locationId, costCentreId?, managerEmployeeId?, jobTitle, grade?, employmentType, workMode}, customFields?}` | `EmployeeDto`; list `Page<EmployeeSummaryDto>` | entity/unit/location same entity; quota `max_active_employees`; manager no cycle; custom fields via registry | IK | C | status, legalEntityId, orgUnitId, locationId, joinedFrom/To; sort `employeeNo`, `joiningDate` | R | U+T | W | EVT-001 | `core_hr.hire.count` |
| LLD-R1-API-002 | GET, PATCH | /api/v1/employees/{id} | Detail / edit non-dated fields (employee no, probation end, custom fields) | JWT/AK | read / write | tid | CH | merge-patch | `EmployeeDto` (current record + masked person fields) | probation > joining; custom fields | IK | — | — | R/IM | U+T | W / SR on unmasked | EVT-002 | — |
| LLD-R1-API-003 | GET | /api/v1/employees/{id}/employment-records | Full history (HR-01) | JWT/AK | `core_hr.employee.read` | tid | CH | `?asOf` | `EmploymentRecordDto[]` | — | — | — | asOf | — | U+T | — | — | — |
| LLD-R1-API-004 | POST | /api/v1/employees/{id}/employment-changes | Effective-dated change / correction (HR-08) | JWT | `core_hr.employee.write` in source and target scope | tid | CH | `{effectiveFrom, changeReason, orgUnitId?, locationId?, costCentreId?, managerEmployeeId?, jobTitle?, grade?, employmentType?, workMode?, correctsRecordId?}` | `EmploymentRecordDto` | §5.2.2 rules; no cycle; period state for corrections | IK | — | — | IM (employee) | U+T | W | EVT-002, EVT-004 | — |
| LLD-R1-API-005 | POST | /api/v1/employees/{id}/exit, /exit/cancellation, /void | Record exit / cancel exit / void pre-join | JWT | `core_hr.employee.exit` (step-up) | tid | CH | `{lastWorkingDate, reasonCode}` / `{}` / `{reason}` | `EmployeeDto` | EM-04/05/03 guards | IK | — | — | IM | U+T | W | EVT-003 / EVT-002 | — |
| LLD-R1-API-006 | POST | /api/v1/employees/{id}/pii-reveal | Unmask one identifier for a purpose | JWT | `core_hr.pii.reveal` + `data.class_{a,b}.read` in scope (step-up) | tid | CH | `{fieldKey, purpose}` | `{fieldKey, value}` (`Cache-Control: no-store`) | field in `ref.person_pii_fields`; purpose enum | — (read) | — | — | — | U+T (10/min/user `[ASSUMPTION]`) | SR (`core_hr.pii.reveal`, purpose) | — | `core_hr.pii.reveal.count` |
| LLD-R1-API-007 | GET | /api/v1/directory | Employee directory search (HR-01, free tier) | JWT | `core_hr.directory.read` (default: all employees, TENANT scope) | tid | CH | `?q (≥3 chars)&orgUnitId&locationId&status=ACTIVE&cursor` | `Page<DirectoryEntryDto {employeeId, displayName, jobTitle, orgUnit, location, workEmail?(masked policy)}>` | q length; tokens ≤ 5 | — | C | filters; relevance then name | — | U+T | — | — | `directory.search.ms` |
| LLD-R1-API-008 | GET | /api/v1/org-chart | Org chart as of date (HR-18) | JWT | `core_hr.org_chart.read` | tid | CH | `?rootEmployeeId&asOf&depth≤5` | `OrgChartNode[]` (out-of-scope nodes masked) | depth | — | C (per level) | asOf | — | U+T | — | — | `org_chart.nodes` |
| LLD-R1-API-009 | GET, PATCH | /api/v1/me/profile | Own profile view / update permitted fields (ES-02) | JWT | self | tid | CH | merge-patch `{locale?, personalEmail?, phone?, emergencyContact?, customFields? (self-editable only)}` | `MyProfileDto` (own identifiers last4 only; reveal via API-006 self path) | field policy `self_editable`; identifiers rejected → HR-22 | IK | — | — | R/IM | U+T | W | EVT-002 | — |
| LLD-R1-API-010 | GET, POST | /api/v1/data-change-requests | List (self / HR) / submit (HR-22) | JWT | self / `core_hr.data_change.read` (scope) | tid | CH | `{fieldKey, newValue, proofObjectId?}` | `DataChangeRequestDto` (value masked) | DC-01 | IK | C | status, fieldKey | R | U+T | W (no value) | — | — |
| LLD-R1-API-011 | GET, POST | /api/v1/data-change-requests/{id}[/withdrawal] | Detail / withdraw | JWT | requester / HR read | tid | CH | `{}` | `DataChangeRequestDto` | DC-03 | IK | — | — | R/IM | U+T | W | EVT-008 | — |
| LLD-R1-API-012 | GET, POST, PUT, POST | /api/v1/onboarding/templates[/{id}][/publish] | Checklist templates (HR-02) | JWT | `core_hr.onboarding.write` | tid | CH | `{code, name, appliesTo, tasks[]}` | `OnboardingTemplateDto` | ≤ 100 tasks; refs exist | IK / nat | C | status | R/IM | U+T | W | — | — |
| LLD-R1-API-013 | GET, POST | /api/v1/onboarding/cases | List / open manually | JWT | `core_hr.onboarding.read` / `.write` | tid | CH | `{employeeId, templateId}` | `OnboardingCaseDto` | OB-01 | IK | C | status, employeeId | R | U+T | W | EVT-005 | — |
| LLD-R1-API-014 | GET | /api/v1/onboarding/cases/{id} | Case with tasks and progress (HR-02, MG-07) | JWT | `core_hr.onboarding.read` or manager of the employee (REPORTS) | tid | CH | — | `OnboardingCaseDto {tasks[], progressPct}` | — | — | — | — | R | U+T | — | — | — |
| LLD-R1-API-015 | POST | /api/v1/onboarding/tasks/{id}/completion, /waiver, /reopen | Complete / waive / reopen task | JWT | assignee; HR for waive/reopen | tid | CH | `{comment?, refObjectId?}` / `{reason}` | `OnboardingTaskDto` | OB-02..04 | IK | — | — | IM | U+T | W | EVT-006 (case done) | — |
| LLD-R1-API-016 | GET, POST | /api/v1/probation-reviews | List (HR / manager) / create ad hoc | JWT | `core_hr.probation.read` / `.write`; manager via REPORTS | tid | CH | `{employeeId}` | `ProbationReviewDto` | PB-01 | IK | C | status, dueBefore | R | U+T | W | EVT-005 | — |
| LLD-R1-API-017 | POST | /api/v1/probation-reviews/{id}/recommendation | Manager recommendation (HR-17) | JWT | current manager or HR | tid | CH | `{recommendation, extendTo?, comment?}` | `ProbationReviewDto` | PB-02 | IK | — | — | IM | U+T | W | — | — |
| LLD-R1-API-018 | GET | /api/v1/team/dashboard | Team dashboard (MG-01) | JWT | `core_hr.team.read` (REPORTS) | tid | CH | `?date` | `{headcount, byStatus, onLeaveToday[], absentToday[], pendingApprovals, probationDue[]}` | — | — | — | — | — | U+T | — | — | `team.dashboard.ms` |
| LLD-R1-API-019 | GET | /api/v1/team/members | Direct / all reports as of date | JWT | `core_hr.team.read` (REPORTS) | tid | CH | `?scope=direct\|all&asOf&cursor` | `Page<TeamMemberDto>` | depth ≤ 15 | — | C | name | — | U+T | — | — | — |

### Leave (LLD-R1-DOM-002)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-020 | GET, POST, PATCH | /api/v1/leave/types[/{id}] | Leave types (HR-04) | JWT | read: authenticated; write `leave.type.write` | tid | LV | `{code, nameI18n, isPaid}` | `LeaveTypeDto` | code unique | IK | — | status | R/IM | U+T | W | — | — |
| LLD-R1-API-021 | GET, POST; POST; PUT; POST | /api/v1/leave/policies; /{id}/versions; /api/v1/leave/policy-versions/{id}; /{id}/publish | Policies and versions | JWT | `leave.policy.read` / `.write`; publish `leave.policy.publish` (step-up) | tid | LV | `LeavePolicyRulesV1` (§5.4.2), `{cycle, effectiveFrom}` | `LeavePolicyVersionDto` | Zod rules; DRAFT only for PUT; publish closes previous version, generates approval graph (R0 workflow publish) | IK / nat | C | status | R/IM | U+T | W | EVT-013 | — |
| LLD-R1-API-022 | GET, POST, POST | /api/v1/leave/policy-assignments[/{id}/end] | Assign policy to scope | JWT | `leave.policy.write` | tid | LV | `{policyId, scopeType, scopeId?, effectiveFrom}` | `LeavePolicyAssignmentDto` | EXCLUDE tie rule → 409 | IK | C | leaveTypeId, scope | R/IM | U+T | W | — | — |
| LLD-R1-API-023 | GET | /api/v1/leave/balances | Balances: self, one employee, or scope (HR-05, LV-02) | JWT/AK | self; `leave.balance.read` (scope) | tid | LV | `?employeeId&leaveTypeId&asOf` | `LeaveBalanceDto[] {leaveTypeId, available, pending, accruedInCycle, consumedInCycle}` (DecimalString) | — | — | C (scope lists) | employee, type | — | U+T | — | — | — |
| LLD-R1-API-024 | GET | /api/v1/leave/ledger | Ledger entries (HR-05) | JWT | self; `leave.ledger.read` | tid | LV | `?employeeId&leaveTypeId&from&to&cursor` | `Page<LeaveLedgerEntryDto>` | range ≤ 3 y | — | C (`posted_on`, id) | kind | — | U+T | — | — | — |
| LLD-R1-API-025 | POST | /api/v1/leave/adjustments | Correction as compensating entry (HR-05) | JWT | `leave.adjustment.write` (step-up); SoD: not on own account | tid | LV | `{employeeId, leaveTypeId, quantity: DecimalString (±), effectiveDate, reason}` | `LeaveLedgerEntryDto` | reason required; period state | IK | — | — | — | U+T | W | EVT-012 | — |
| LLD-R1-API-026 | POST | /api/v1/leave/requests/quote | Preview quantity and balance impact | JWT | self / on behalf | tid | LV | `{employeeId?, leaveTypeId, startDate, startPart, endDate, endPart}` | `{quantity, availableAfter, warnings[], breakdown[{date, kind}]}` | as LR-01 (no write) | — (pure) | — | — | — | U+T | — | — | `leave.quote.ms` |
| LLD-R1-API-027 | GET, POST | /api/v1/leave/requests | List / apply (LV-02) | JWT/AK | self; `leave.request.read` (scope); create on behalf `leave.request.write_on_behalf` | tid | LV | `{employeeId?, leaveTypeId, startDate, startPart, endDate, endPart, reason?, attachmentObjectId?, customFields?}` | 201 `LeaveRequestDto` | LR-01 | IK | C | status, employeeId, type, from/to; sort startDate | R | U+T | W | EVT-009 | `leave.submit.ms` |
| LLD-R1-API-028 | GET, PATCH | /api/v1/leave/requests/{id} | Detail / edit while RETURNED | JWT | requester, approver of the instance, `leave.request.read` | tid | LV | merge-patch (dates, parts, reason, attachment, customFields) | `LeaveRequestDto` (+ timeline from R0 DB-052) | RETURNED only for PATCH | IK | — | — | R/IM | U+T | W | — | — |
| LLD-R1-API-029 | POST | /api/v1/leave/requests/{id}/resubmission, /withdrawal | Resubmit / withdraw | JWT | requester | tid | LV | `{}` | `LeaveRequestDto` | LR-05 / LR-06 | IK | — | — | IM | U+T | W | EVT-009 / EVT-011 | — |
| LLD-R1-API-030 | POST | /api/v1/leave/requests/{id}/cancellation | Cancel approved leave (HR-06) | JWT | requester | tid | LV | `{reason?}` | `LeaveRequestDto` | LR-07 / LR-08 | IK | — | — | IM | U+T | W | EVT-011 / EVT-009 | — |
| LLD-R1-API-031 | POST | /api/v1/leave/requests/{id}/rollback | HR rollback with refund (HR-06) | JWT | `leave.request.rollback` (step-up) | tid | LV | `{reason}` | `LeaveRequestDto` | LR-10 | IK | — | — | IM | U+T | W | EVT-011 | — |
| LLD-R1-API-032 | POST | /api/v1/leave/requests/{id}/decision | Approve / reject / return (MG-02) | JWT/DL | current assignee or active delegate of the open task; SoD requester ≠ approver | tid | LV | `{decision: APPROVE\|REJECT\|RETURN, comment?}` | `LeaveRequestDto` | APPROVE/REJECT delegate to R0 task decision (R0 API-041 semantics); RETURN = LR-04 | IK | — | — | IM | U+T | W | EVT-010 (after workflow event) | `leave.decision.ms` |
| LLD-R1-API-033 | GET | /api/v1/leave/team-calendar | Team leave calendar (MG-05) | JWT | `leave.calendar.read` (REPORTS / scope); employees see own team when `leave.team_calendar.visibility=TEAM` | tid | LV | `?from&to (≤ 62 days)&orgUnitId?&includePending` | `{days[], entries[{employeeId, displayName, leaveTypeCode, start, end, parts, status}]}` (no reason) | range | — | — | — | — | U+T | — | — | `leave.calendar.ms` |
| LLD-R1-API-034 | GET, POST | /api/v1/leave/accrual-runs | List runs / trigger or preview a run (LV-01) | JWT | `leave.accrual.run` | tid | LV | `{runKind, periodStart, dryRun}` | 202 `AccrualRunDto` / preview counts | one run per (kind, period) | IK | C | kind | — | BULK | W | EVT-012 (per entry) | `leave.accrual.posted` |

### Attendance (LLD-R1-DOM-003)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-035 | POST | /api/v1/attendance/punches | Web / PWA punch (AT-01) | JWT | self (`attendance.punch.create` in SELF) | tid | AT | `{clientEventId: Uuid, clientTs: IsoDateTime, direction: IN\|OUT}` | 201 `PunchDto {id, serverReceivedAt, skewFlag, result: ACCEPTED}`; duplicate → 200 `result: DUPLICATE` | employee ACTIVE; `client_event_id` registry; period state | natural (`clientEventId`) | — | — | — | U+T (6/min/user `[ASSUMPTION]`) | W (light: `attendance.punch.create`) | EVT-014 | `attendance.punch.count{result}` |
| LLD-R1-API-036 | GET | /api/v1/attendance/punches | Punch list | JWT | self; `attendance.punch.read` (scope) | tid | AT | `?employeeId&from&to (≤ 62 days)&cursor` | `Page<PunchDto>` (no geo/device in R1) | range | — | C | date | — | U+T | SR when reading others' punches (Class A) | — | — |
| LLD-R1-API-037 | GET | /api/v1/attendance/monthly | Monthly view from `attendance_days` (AT-01) | JWT | self; `attendance.monthly.read` (REPORTS / scope) | tid | AT | `?employeeId \| teamOf=me &month=YYYY-MM` | `{days[{date, status, firstIn, lastOut, workedMinutes}], totals}` | month format | — | C (team) | — | — | U+T | — | — | `attendance.monthly.ms` |
| LLD-R1-API-038 | GET, POST, PATCH | /api/v1/holiday-calendars[/{id}] | Calendars (AT-02) | JWT | read: authenticated; write `attendance.calendar.write` | tid | AT | `{legalEntityId, code, name, year, restrictedQuota, optionalQuota?}` | `HolidayCalendarDto` | code/year/revision unique | IK | C | year, code, status | R/IM | U+T | W | — | — |
| LLD-R1-API-039 | PUT, POST, POST | /api/v1/holiday-calendars/{id}/holidays; /publish; /revisions | Replace draft holidays / publish / start revision | JWT | `attendance.calendar.write`; publish `attendance.calendar.publish` | tid | AT | `{holidays[{date, nameI18n, kind}]}` | `HolidayCalendarDto` (+ impact list on publish of a revision) | DRAFT only; dates within year | nat / IK | — | — | IM | U+T | W | EVT-015 | — |
| LLD-R1-API-040 | GET, PUT | /api/v1/holiday-calendar-assignments | Location ↔ calendar per year | JWT | `attendance.calendar.write` | tid | AT | `{assignments[{locationId, calendarCode, year}]}` | list | location exists; calendar code/year exists | nat | — | year | R/IM | U+T | W | — | — |
| LLD-R1-API-041 | GET; POST, DELETE | /api/v1/me/holidays; /api/v1/me/optional-holidays/{holidayId} | My effective calendar; pick / drop optional or restricted holiday | JWT | self | tid | AT | `?year` / `{}` | `{calendar, holidays[], selections[], quotaUsed}` | quota under employee lock; date in future | IK / nat | — | year | — | U+T | W | — | — |

### Inbox, requests, dashboard (LLD-R1-DOM-004)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-042 | GET | /api/v1/inbox | Action inbox [BP] §6.3 (ES-11, ES-06) | JWT | self; queue items with R0 `workflow.queue.read` | tid | — | `?kind&state=OPEN&queue=HR&cursor&limit≤50` | `Page<InboxItemDto {id, kind, refType, refId, summary{key, params}, requester{displayName(masked by policy)}, dueAt, actions[], priority}>` | — | — | C (`due_at`, id) | kind; sort due_at asc | — | U+T | — | — | `inbox.list.ms` (SLO 300 ms p95 @ 40 items) |
| LLD-R1-API-043 | POST | /api/v1/inbox/bulk-action | Bulk action [BP] §6.3, A3.2 | JWT | per item: owner handler authorization | tid | — | `{items[≤50]{itemId, action, comment?}}` | 200 `{results[{itemId, result: OK\|FAILED, problem?}]}` | items OPEN and assigned to caller (or delegate); action ∈ item.actions | IK (per-item derived keys) | — | — | — | BULK | W per item | per handler | `inbox.bulk.items{result}` |
| LLD-R1-API-044 | GET | /api/v1/inbox/counts | Badge counts | JWT | self | tid | — | — | `{open, overdue, byKind{}}` (cached 10 s `t:{tid}:inbox:cnt:{user}`) | — | — | — | — | — | U+T | — | — | — |
| LLD-R1-API-045 | GET, POST, DELETE | /api/v1/me/out-of-office[/{id}] | OOO windows with optional delegate (ES-11) | JWT | self | tid | — | `{startsAt, endsAt, delegateUserId?, note?}` | `OutOfOfficeDto` | window ≤ 90 days `[ASSUMPTION]` (R0 delegation limit); delegate ACTIVE | IK / nat | — | active | R | U+T | W | — | — |
| LLD-R1-API-046 | GET | /api/v1/deep-links/{token} | Resolve one-time link (no session) | DL | token valid | cred (ADR-005) | — | — | `{item summary, action, stepUpRequired, expiresAt}`; `Referrer-Policy: no-referrer`, `Cache-Control: no-store` | token unused, unexpired, item OPEN | — | — | — | — | AUTH tier per IP | — | — | `deeplink.resolve{result}` |
| LLD-R1-API-047 | POST | /api/v1/deep-links/{token}/execute | Execute the bound action once | DL (+ JWT with `amr∋mfa` when step-up) | token's user; owner handler re-checks authorization | cred | — | `{comment?}` | `{result, item}` | single-use UPDATE (§5.2.13) | the token itself | — | — | — | AUTH | W (`source_channel=WEB`, `via=DEEP_LINK`) | per handler | `deeplink.execute{result}` |
| LLD-R1-API-048 | GET | /api/v1/me/requests | My requests across types (ES-04) | JWT | self | tid | — | `?refType&status&cursor` | `Page<RequestIndexDto>` | — | — | C (`updated_at` desc, id) | type, status | — | U+T | — | — | — |
| LLD-R1-API-049 | GET | /api/v1/me/dashboard | ESS dashboard (ES-01) | JWT | self | tid | — | — | `{sections[{key, status: OK\|UNAVAILABLE, data}]}` | each section ≤ 300 ms | — | — | — | — | U+T | — | — | `ess.dashboard.ms` |

### Tickets (LLD-R1-DOM-005)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-050 | GET, POST, PATCH, PUT | /api/v1/ticket-queues[/{id}][/members] | Queues and members | JWT | `tickets.queue.manage` | tid | CH | `{code, name, numberPrefix, leadUserId?}` / `{members[{userId, role}]}` | `TicketQueueDto` | prefix unique | IK / nat | — | status | R/IM | U+T | W | — | — |
| LLD-R1-API-051 | GET, POST, PATCH | /api/v1/request-categories[/{id}] | Categories (TK-02) | JWT | `tickets.category.write` | tid | CH | `{code, nameI18n, queueId, confidential, catalogAudience, approvalWorkflowKey?, sla, reopenWindowDays, autoCloseDays, templateCode?}` | `RequestCategoryDto` | workflow key exists & published when set | IK | C | status, queue | R/IM | U+T | W | — | — |
| LLD-R1-API-052 | POST; PUT; POST | /api/v1/request-categories/{id}/form-versions; /api/v1/request-form-versions/{id}; /{id}/publish | Versioned forms | JWT | `tickets.category.write` | tid | CH | `RequestFormSchemaV1` | `RequestFormVersionDto` | ≤ 40 fields; DRAFT edits only | IK / nat | — | — | R/IM | U+T | W | — | — |
| LLD-R1-API-053 | GET | /api/v1/catalog | Request catalog for me (ES-05) | JWT | self | tid | CH | `?q` | `CatalogCategoryDto[] {id, nameI18n, formVersionId, formSchema}` (audience-filtered) | — | — | — | name | — | U+T | — | — | — |
| LLD-R1-API-054 | GET, POST | /api/v1/tickets | List / create (TK-01, ES-05) | JWT/AK | create: self (catalog audience) or `tickets.ticket.create_on_behalf`; list: own + agent queues + `tickets.ticket.read` (scope); confidential filter (ADR-002) | tid | CH | `{categoryId, formVersionId, subject, description?, answers{}, attachmentObjectIds[], priority?, onBehalfOfPersonId?, customFields?}` | 201 `TicketDto` | TK-T01 | IK | C | status, queue, assignee=me, requester=me, priority; sort created_at, resolution_due_at | R | U+T | W | EVT-016 | `tickets.create.count` |
| LLD-R1-API-055 | GET | /api/v1/tickets/{id} | Detail | JWT/AK | requester, case member (confidential), queue agent, `tickets.ticket.read` (non-confidential) | tid | CH | — | `TicketDto` (decrypted subject/description/answers) | — | — | — | — | R | U+T | SR when confidential (`tickets.case.read`) | — | — |
| LLD-R1-API-056 | POST | /api/v1/tickets/{id}/transitions, /assignment, /priority | Status change / assign / priority | JWT | agent `tickets.ticket.work` in queue (or member); requester for cancel / reopen | tid | CH | `{target, note?}` / `{assigneeUserId?, queueId?}` / `{priority}` | `TicketDto` | TK-T03/T04 | IK | — | — | IM | U+T | W | EVT-017 / EVT-018 | — |
| LLD-R1-API-057 | GET, POST | /api/v1/tickets/{id}/comments | Comments (ES-04) | JWT | as API-055; INTERNAL visible to agents/members only | tid | CH | `{body, visibility, attachmentObjectIds[]}` | `Page<TicketCommentDto>` / 201 | TK-T05; body ≤ 10 000 | IK | C (`created_at` asc) | — | — | U+T | W | EVT-019 | — |
| LLD-R1-API-058 | GET | /api/v1/tickets/{id}/events | Timeline (ES-04) | JWT | as API-055 | tid | CH | `?cursor` | `Page<TicketEventDto>` | — | — | C | — | — | U+T | — | — | — |
| LLD-R1-API-059 | GET, PUT | /api/v1/tickets/{id}/case-members | Confidential membership (HR-24) | JWT | `tickets.case.manage` **and** member (or queue lead) | tid | CH | `{members[{userId, role}]}` | `CaseMemberDto[]` | requester kept; confidential only | nat | — | — | R/IM | U+T | W (member list) | — | — |

### Policy, documents, announcements (DOM-006/007/008)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-060 | GET, POST, PATCH | /api/v1/policies[/{id}] | Policies (CL-01) | JWT | read: authenticated (published only); write `policy.policy.write` | tid | CH | `{code, titleI18n, category, ownerOrgUnitId?}` | `PolicyDto` | code unique | IK | C | category, status | R/IM | U+T | W | — | — |
| LLD-R1-API-061 | POST; PUT | /api/v1/policies/{id}/versions; /api/v1/policy-versions/{id} | Create / edit draft version | JWT | `policy.policy.write` | tid | CH | `{documentObjectId, summaryI18n?, requiresAcknowledgment, ackDueDays?, audience, effectiveFrom}` | `PolicyVersionDto` | object PROMOTED, purpose `policy.document`; DRAFT only | IK / nat | — | — | R/IM | U+T | W | — | — |
| LLD-R1-API-062 | POST | /api/v1/policy-versions/{id}/submission, /publication, /retirement | Submit for approval / publish / retire (CL-01) | JWT | write / `policy.policy.publish` (step-up) | tid | CH | `{}` | `PolicyVersionDto` | §5.2.8 | IK | — | — | IM | U+T | W | EVT-020 | — |
| LLD-R1-API-063 | POST | /api/v1/policy-versions/{id}/acknowledgments | Acknowledge (self) | JWT/DL | self with a PENDING request | tid | CH | `{documentSha256}` (client echoes the hash it displayed) | 201 `AcknowledgmentDto` | hash matches version | natural (version, person) | — | — | — | U+T | W | EVT-021 | — |
| LLD-R1-API-064 | GET | /api/v1/policy-versions/{id}/acknowledgment-report | HR view (HR-12, CL-02) | JWT | `policy.ack.read` (scope) | tid | CH | `?status&orgUnitId&cursor` | `{counts{}, items Page<AckStatusDto>}`; CSV via API-078 | — | — | C | status, unit | — | U+T | — | — | — |
| LLD-R1-API-065 | GET; POST | /api/v1/me/policies; /api/v1/policy-ack-requests/{id}/waiver | My policies; HR waive | JWT | self; `policy.ack.waive` | tid | CH | `{reason}` | `MyPolicyDto[]` / `AckRequestDto` | — | IK | C | status | — | U+T | W | — | — |
| LLD-R1-API-066 | GET, POST; POST; PUT; POST | /api/v1/document-templates[/{id}]; /{id}/versions; /api/v1/document-template-versions/{id}; /{id}/publish | Letter templates (HR-11) | JWT | `hr_documents.template.write` | tid | CH | `{code, kind, name}` / `{locale, bodyHtml, mergeFields[]}` | `DocumentTemplateVersionDto` | sanitizer; merge fields ⊂ allowed set for kind | IK / nat | C | kind | R/IM | U+T | W | — | — |
| LLD-R1-API-067 | POST | /api/v1/document-template-versions/{id}/preview | Render preview with sample or a chosen employee | JWT | `hr_documents.template.write` (+ employee read scope when employee chosen) | tid | CH | `{employeeId?}` | `{html}` (no PDF, no storage) | — | — | — | — | — | BULK | SR when real employee data rendered | — | — |
| LLD-R1-API-068 | GET, POST | /api/v1/letters | List / generate letter | JWT | `hr_documents.letter.generate` (scope) | tid | CH | `{employeeId, templateCode, locale}` | 202 `LetterDto {status: REQUESTED}` | template published for locale | IK | C | employee, status | R | U+T | W | EVT-023 (when ready) | `letters.render.ms` |
| LLD-R1-API-069 | GET, POST, POST | /api/v1/letters/{id}[/issue][/discard] | Detail / issue to employee / discard | JWT | generate / `hr_documents.letter.issue` | tid | CH | `{}` | `LetterDto` (download via R0 API-051) | READY for issue | IK | — | — | R/IM | U+T | W | EVT-023 | — |
| LLD-R1-API-070 | GET, POST, DELETE | /api/v1/me/documents[/{id}]; /api/v1/employees/{id}/documents | My documents / HR view (ES-03) | JWT | self; HR `hr_documents.document.read` / `.write` (scope) | tid | CH | `{objectId, category, title, visibility?}` | `EmployeeDocumentDto` | object PROMOTED, purpose `hr_documents.employee_document`, owner = caller (self) | IK / nat | C | category | R/IM | U+T | W; SR (HR reading A) | — | — |
| LLD-R1-API-071 | GET, POST, PATCH, POST | /api/v1/announcements[/{id}][/publication\|/withdrawal] | Manage announcements (ES-08) | JWT | `comms.announcement.write`; publish `comms.announcement.publish` | tid | CH | `{titleI18n, bodyI18n, audience, channels, pinned, publishAt?, expiresAt?}` | `AnnouncementDto` | sanitizer; audience refs exist | IK | C | status | R/IM | U+T | W | EVT-024 | — |
| LLD-R1-API-072 | GET | /api/v1/me/announcements | Feed | JWT | self | tid | CH | `?cursor` | `Page<AnnouncementFeedItemDto>` | — | — | C | pinned, publish_at desc | — | U+T | — | — | — |

### Data I/O, integrations, preferences (DOM-010/011, R0 ext.)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-073 | GET, POST | /api/v1/imports | List / create import job (PA-19) | JWT | `data_io.import.run` + the kind's owner permission (e.g. `core_hr.employee.write`) | tid | per kind | `{kind, sourceObjectId, templateCode, dryRun}` | 202 `ImportJobDto` | kind has an R1 handler; object purpose `data_io.import_file` PROMOTED | IK | C | kind, status | R | BULK | W | — | `import.rows{status}` |
| LLD-R1-API-074 | GET | /api/v1/imports/{id}[/rows] | Job detail / row report | JWT | as 073 | tid | — | `?status&cursor` | `ImportJobDto` / `Page<ImportRowResultDto>` (codes + columns, never values) | — | — | C (`row_no`) | status | R | U+T | — | — | — |
| LLD-R1-API-075 | POST | /api/v1/imports/{id}/application; /api/v1/imports/{id}/batches/{batchId}/rollback | Apply validated job / roll back a batch [BP] §6.6 | JWT | as 073 (step-up for rollback) | tid | — | `{}` | 202 `ImportJobDto` | VALIDATED, not dry run / batch APPLIED | IK (+ batch key) | — | — | IM | BULK | W | EVT-025 | — |
| LLD-R1-API-076 | GET | /api/v1/import-templates | Available templates | JWT | `data_io.import.run` | tid | — | `?kind` | `ImportTemplateDto[]` (+ downloadable CSV header) | — | — | — | kind | — | U+T | — | — | — |
| LLD-R1-API-077 | GET | /api/v1/reports/{reportKey} | Paged report (HR-13) | JWT | `data_io.report.read` + report-specific read permission (scope) | tid | CH / LV | typed params per report | `Page<ReportRow>` (field policy) | params schema | — | C | per report | — | U+T | SR if unmasked A/B columns | — | `report.ms{key}` |
| LLD-R1-API-078 | POST, GET | /api/v1/exports[/{id}] | Async CSV export | JWT | `data_io.export.run` + report permission; capability `DATA_EXPORT` | tid | CH / LV | `{reportKey, params}` | 202 `ExportJobDto`; GET → status + download via R0 API-051 | params | IK | C | status | R | BULK | W + SR at download | EVT-026 | `export.rows` |
| LLD-R1-API-079 | GET, POST, POST, DELETE | /api/v1/integrations/api-keys[/{id}/rotation][/{id}] | API keys (PA-10) | JWT | `integrations.api_key.manage` (step-up) | tid | — | `{name, permissions[], scopeType, scopeId?, expiresAt}` | `{id, prefix, secret (once)}` / `ApiKeyDto` | permissions ⊂ caller's; excluded families (§5.4.11); expiry ≤ 1 y | IK / nat | C | status | R | U+T | W | — | — |
| LLD-R1-API-080 | GET, POST, PATCH, DELETE, POST | /api/v1/integrations/webhooks[/{id}][/test][/secret-rotation] | Webhook subscriptions (PA-10) | JWT | `integrations.webhook.manage` | tid | — | `{url, eventTypes[], status?}` | `WebhookSubscriptionDto` (+ signing secret once on create/rotate) | URL rules + DNS public-address check at save and at send (ADR-003) | IK / nat | C | status | R/IM | U+T | W | — | — |
| LLD-R1-API-081 | GET, POST | /api/v1/integrations/webhooks/{id}/deliveries[/{deliveryId}/redelivery] | Delivery log / redeliver | JWT | `integrations.webhook.manage` | tid | — | `{}` | `Page<WebhookDeliveryDto>` | redeliver only FAILED | IK | C | status | — | U+T | W | — | — |
| LLD-R1-API-082 | GET | /api/v1/integrations/event-types | Public event catalog | JWT | `integrations.webhook.manage` | tid | — | — | `WebhookEventTypeDto[]` (schema) | — | — | — | — | — | U+T | — | — | — |
| LLD-R1-API-083 | GET, PUT | /api/v1/me/notification-preferences | Preferences (PA-08) | JWT | self | tid | — | `{preferences[{category, channel, enabled}]}` | `NotificationPreferenceDto[]` | categories WORKFLOW/GENERAL/SYSTEM only | nat | — | — | R/IM | U+T | W | — | — |

### Billing — tenant-facing and public (LLD-R1-DOM-009)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-084 | GET | /api/v1/billing/plans | Published plans available to this tenant | JWT | `billing.invoice.read` or TENANT_ADMIN | tid | — | — | `PlanDto[] {code, versionId, period, unitPrice: MoneyString, includedModules, quotaLimits}` | — | — | — | — | — | U+T | — | — | — |
| LLD-R1-API-085 | GET, PUT | /api/v1/billing/account | Billing identity (BL-02) | JWT | `billing.account.manage` | tid (→ control) | — | `{billingName, gstin?, stateCode, billingEmail, billingAddress, billingOwnerName?, poReference?}` | `BillingAccountDto` (contacts masked to owner) | GSTIN regex + state prefix match | nat | — | — | R/IM | U+T | platform + tenant W | — | — |
| LLD-R1-API-086 | POST | /api/v1/billing/checkout | Start subscription (BL-01) | JWT | `billing.subscription.manage` (step-up) | tid | — | `{planVersionId, rail: RAIL1\|RAIL3, quantityEstimate?}` | Rail 1: `{subscriptionId, gatewayCheckout{…}}`; Rail 3: `{subscriptionId, invoiceId}` | SB-01 | IK | — | — | — | U+T (5/h/tenant `[ASSUMPTION]`) | both | EVT-028 | `billing.checkout{rail,result}` |
| LLD-R1-API-087 | GET, POST | /api/v1/billing/subscription[/changes] | Current subscription / plan change or cancel at period end | JWT | `billing.subscription.manage` (step-up for changes) | tid | — | `{action: UPGRADE\|DOWNGRADE\|SWITCH_PERIOD\|CANCEL_AT_PERIOD_END\|UNDO_CANCEL, planVersionId?}` | `SubscriptionDto` | SB-03/04/09 | IK | — | — | R/IM | U+T | both | EVT-028 | — |
| LLD-R1-API-088 | GET | /api/v1/billing/invoices[/{id}][/pdf] | Invoices and PDF | JWT | `billing.invoice.read` | tid | — | `?status&cursor` | `Page<InvoiceDto>` / PDF stream (`no-store`) | — | — | C (`issue_date` desc) | status | — | U+T | — | — | — |
| LLD-R1-API-089 | GET | /api/v1/billing/usage | Billable snapshots for the current period (BL-11) | JWT | `billing.invoice.read` | tid | — | `?period` | `{snapshots[{date, billable}], periodMax, cap, plan}` | — | — | — | — | — | U+T | — | — | — |
| LLD-R1-API-090 | POST | /api/v1/public/signups | Self-signup (PA-17) | PUB | — | none | — | `{legalName, entityType, entityRef, domain?, adminEmail, locale, challengeToken}` | 202 `{signupId, status}` (uniform response whether or not the entity is already claimed — no enumeration) | rate limits per IP/domain/instrument; entity format | IK | — | — | — | AUTH tier + signup limits | platform W | — | `signup.submitted` |
| LLD-R1-API-091 | POST | /api/v1/public/signups/{id}/email-verification | Verify email token | PUB | token | none | — | `{token}` | `{status}` | token hash match, ≤ 24 h | natural | — | — | — | AUTH | platform W | — | — |
| LLD-R1-API-092 | POST | /api/v1/public/signups/{id}/evidence | Upload entity proof (optional) | PUB (signup token) | token | none | — | multipart ≤ 5 MiB, PDF/JPEG/PNG | `{status}` | magic bytes; ClamAV via doc-worker before review | IK | — | — | — | AUTH | platform W | — | — |
| (reuse) R0 LLD-R0-API-055 | POST | /api/v1/webhooks/razorpay | Gateway webhooks (BL-12) | SIG | provider signature | map / gateway ref | — | provider payload | 200 after signature check | signature first; event id dedupe (`control.gateway_events`) | event id | — | — | — | WH | platform W | → JOB-028 | `webhook.received{provider,result}` |

### Platform console (PJWT, control plane only — no tenant data)

| ID | Method | Route | Purpose | AuthN | AuthZ | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-API-093 | GET | /api/v1/platform/tenants/{id}/usage | Entitlements, quotas, usage, billable count (PA-14) | PJWT | operator roles | none | — | — | `TenantUsageDto` (counts only) | — | — | — | — | — | operator | — | — | — |
| LLD-R1-API-094 | GET, POST, POST, POST | /api/v1/platform/billing/plans[/{code}/versions][/plan-versions/{id}/publication] | Plan catalog (PA-15) | PJWT | `SUPER_ADMIN`; publish by a second `SUPER_ADMIN` (DB CHECK) | none | — | `PlanVersionCreate` | `PlanVersionDto` | SAC and tax config present for PAID | IK | C | plan, status | R/IM | operator | platform W | — | — |
| LLD-R1-API-095 | GET | /api/v1/platform/billing/subscriptions, /api/v1/platform/tenants/{id}/billing | Subscriptions; tenant billing view | PJWT | operator roles | none | — | `?status&cursor` | `Page<SubscriptionDto>` / `{account, subscription, invoices, payments, dunning, snapshots}` | — | — | C | status | — | operator | — | — | — |
| LLD-R1-API-096 | POST, POST, POST | /api/v1/platform/billing/invoices[/{id}/issue][/{id}/discard] | Manual Rail 3 invoice (annual prepay, services) (BL-04) | PJWT | `SUPER_ADMIN` | none | — | `{tenantId, lines[], dueDate, poReference?}` | `InvoiceDto` | tax config; DRAFT edits only | IK | — | — | IM | operator | platform W | EVT-029 | — |
| LLD-R1-API-097 | POST | /api/v1/platform/billing/payments | Record bank transfer / cheque and allocate (BL-04) | PJWT | `SUPER_ADMIN` | none | — | `{tenantId, source, bankReference, amount: MoneyString, receivedOn, allocations[{invoiceId, amount}]}` | `PaymentDto` | Σ allocations ≤ amount; remainder → UNAPPLIED_CREDIT; duplicate bank reference → 409 | IK | — | — | — | operator | platform W | EVT-031 | — |
| LLD-R1-API-098 | POST | /api/v1/platform/billing/dunning-cases/{id}/grace-extensions | Request grace extension → R0 approval request `GRACE_EXTENSION` (BL-09) | PJWT | `SUPER_ADMIN`; decided via R0 API-060 by another `SUPER_ADMIN` | none | — | `{reason, days ≤ 7}` | 202 `ApprovalRequestDto` | `extensions_used < 2` | IK | — | — | — | operator | platform W | — | — |
| LLD-R1-API-099 | GET, POST | /api/v1/platform/billing/reconciliation[/items/{id}/resolution] | Reconciliation items (BL-12) | PJWT | read operators; resolve `SUPER_ADMIN` | none | — | `{status: RESOLVED\|ACCEPTED, note}` | `Page<ReconciliationItemDto>` | — | IK | C | runDate, status | — | operator | platform W | — | — |
| LLD-R1-API-100 | GET, POST | /api/v1/platform/signups[/{id}/verification-decision] | Manual entity review (PA-17, OPEN-R1-05 interim adapter) | PJWT | `SUPER_ADMIN` | none | — | `{decision: VERIFIED\|REJECTED, reason}` | `SignupRequestDto` (email masked) | ENTITY_PENDING_REVIEW | IK | C | status | — | operator | platform W | EVT-033 (on completion) | — |
| LLD-R1-API-101 | GET | /api/v1/platform/health[/tenants/{id}] | Tenant health (PA-11) | PJWT | operator roles | none | — | `?health=WARN\|CRITICAL&cursor` | `Page<TenantHealthDto>` | — | — | C | health | — | operator | — | — | — |
| LLD-R1-API-102 | GET, POST, POST | /api/v1/platform/billing/settings/{supplier-entities\|tax-rates}[/{id}/approval] | Supplier entity and GST rates (values from OPEN-R1-04) | PJWT | `SUPER_ADMIN`; rate approval by a second `SUPER_ADMIN` | none | — | `SupplierEntityCreate` / `TaxRateCreate` | DTO | no overlap (EXCLUDE) | IK | — | — | IM | operator | platform W | — | — |

Common response headers as R0. Frozen R0 routes reused unchanged by R1: API-030/031 (config), API-041 (task decisions, also behind API-032/API-043), API-043 (Web Push subscriptions for the PWA), API-047..052 (files), API-053 (delegations), API-055 (webhooks, provider `razorpay`), API-059/060 (approvals for grace extensions).

## 7.2 API Contracts

**New shared primitives** (`packages/contracts/common.ts`, additive):

```ts
export const DecimalString = z.string().regex(/^-?\d{1,6}(\.\d{1,4})?$/).brand<'DecimalString'>();   // leave quantities, NUMERIC(10,4) [BP] §1.3
export const DayPart = z.enum(['FULL', 'FIRST_HALF', 'SECOND_HALF']);
export const AudienceRuleV1 = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ legalEntityIds: z.array(Uuid7).max(50).optional(), locationIds: z.array(Uuid7).max(200).optional(),
             orgUnitIds: z.array(Uuid7).max(200).optional(),
             employmentTypes: z.array(z.enum(['PERMANENT','FIXED_TERM','INTERN','APPRENTICE','CONSULTANT'])).optional() })
    .refine(r => Object.values(r).some(v => v && v.length > 0), 'empty audience') ]);
```

**Leave request** (API-027):

```ts
export const SubmitLeaveRequest = z.object({
  employeeId: Uuid7.optional(),                       // omitted = self; present requires leave.request.write_on_behalf
  leaveTypeId: Uuid7,
  startDate: IsoDate, startPart: DayPart.default('FULL'),
  endDate: IsoDate,   endPart: DayPart.default('FULL'),
  reason: z.string().max(1000).optional(),            // stored encrypted (Class A)
  attachmentObjectId: Uuid7.optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
}).strict().refine(r => r.endDate >= r.startDate, { path: ['endDate'], message: 'endDate before startDate' })
  .refine(r => !(r.startDate === r.endDate && r.startPart === 'SECOND_HALF' && r.endPart === 'FIRST_HALF'), { message: 'empty half-day range' });
export const LeaveRequestDto = z.object({
  id: Uuid7, employeeId: Uuid7, leaveTypeId: Uuid7, policyVersionId: Uuid7,
  startDate: IsoDate, startPart: DayPart, endDate: IsoDate, endPart: DayPart,
  quantity: DecimalString,
  status: z.enum(['PENDING_APPROVAL','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLATION_PENDING','CANCELLED','ROLLED_BACK']),
  submissionNo: z.number().int(), workflowInstanceId: Uuid7.nullable(),
  reason: z.union([z.string(), z.object({ masked: z.literal(true) })]).nullable(),   // field policy
  customFields: z.record(z.string(), z.unknown()), version: z.number().int(),
});
```

Example:

```json
POST /api/v1/leave/requests
Idempotency-Key: 01JA0Q7M2C6Q3X0N8V2W4Z5Y1T
{ "leaveTypeId": "0193a1c2-…", "startDate": "2026-12-14", "startPart": "FULL", "endDate": "2026-12-15", "endPart": "FIRST_HALF" }

201 Created
ETag: W/"1"
{ "id": "0193a1d0-…", "quantity": "1.5000", "status": "PENDING_APPROVAL", "submissionNo": 1, … }
```

**Bulk action** (API-043) — per-item results [BP] §6.3:

```ts
export const BulkActionRequest = z.object({
  items: z.array(z.object({ itemId: Uuid7, action: z.enum(['APPROVE','REJECT','RETURN','ACKNOWLEDGE']), comment: z.string().max(2000).optional() }))
          .min(1).max(50),
}).strict();
export const BulkActionResponse = z.object({
  results: z.array(z.object({ itemId: Uuid7, result: z.enum(['OK','FAILED']), problem: ProblemSummary.optional() })),
});
```

```json
200 OK
{ "results": [ { "itemId": "…a1", "result": "OK" },
               { "itemId": "…a2", "result": "FAILED", "problem": { "code": "CONFLICT_STATE", "title": "Action not allowed in current state", "detail": "Request was withdrawn by the employee" } } ] }
```

HTTP status is 200 even when some items fail (multi-status semantics in the body); 4xx only for request-level errors (validation, auth, idempotency).

**Punch** (API-035):

```ts
export const PunchRequest = z.object({ clientEventId: z.string().uuid(), clientTs: IsoDateTime, direction: z.enum(['IN','OUT']) }).strict();
export const PunchResult = z.object({ id: Uuid7, serverReceivedAt: IsoDateTime, skewFlag: z.boolean(),
  result: z.enum(['ACCEPTED','DUPLICATE','QUARANTINED','REJECTED']), reason: z.string().optional() });   // [BP] §6.2 sync vocabulary
```

**Checkout** (API-086) OpenAPI fragment:

```yaml
/api/v1/billing/checkout:
  post:
    security: [{ bearer: [] }]
    parameters:
      - { name: Idempotency-Key, in: header, required: true, schema: { type: string, minLength: 8, maxLength: 128 } }
    requestBody:
      content:
        application/json:
          schema:
            type: object
            required: [planVersionId, rail]
            additionalProperties: false
            properties:
              planVersionId: { type: string, format: uuid }
              rail: { type: string, enum: [RAIL1, RAIL3] }
    responses:
      '201': { description: Subscription created, content: { application/json: { schema: { $ref: '#/components/schemas/CheckoutResultDto' } } } }
      '409': { $ref: '#/components/responses/Problem' }      # existing live subscription
      '422': { $ref: '#/components/responses/Problem' }      # billing account incomplete, tax configuration missing, rail not allowed
      '503': { $ref: '#/components/responses/Problem' }      # INTEGRATION_PROVIDER_UNAVAILABLE
```

**Outbound webhook delivery** (external contract, ADR-003):

```http
POST {subscriber url}
Content-Type: application/json
EMS-Webhook-Id: 0193b0…            (= webhook_deliveries.id, stable across retries)
EMS-Webhook-Timestamp: 1796203200
EMS-Signature: v1=5d41402abc4b2a76b9719d911017c592…   HMAC-SHA256(secret, timestamp + "." + rawBody), hex

{ "id": "0193afe2-…", "type": "leave.request.decided", "version": 1, "occurredAt": "2026-12-14T10:15:00+05:30",
  "tenantId": "0193…", "data": { "requestId": "0193a1d0-…", "employeeId": "0193…", "decision": "APPROVED" } }
```

Subscribers must reject timestamps older than 5 minutes (documented); payloads carry IDs and Class C facts only.

**Field policy** (R0 §7.2) applies to every R1 DTO; Class A/B fields declared in R1 DTOs: `reason` (leave, A), `subject/description/answers` (tickets, A), document titles (A), `comment` (probation, B), identifiers from `person_pii` (per field). **Expansion** stays unsupported (`[LLD-DECISION]`, R0). **Merge Patch** as R0 (`null` clears optional fields; unknown fields → 422).

## 7.3 API Versioning

R0 §7.3 rules apply. R1 routes are additive under `/api/v1`; no R0 route changes (TEST-080 runs `oasdiff` against the frozen `contracts/openapi/r0.json` and fails on any R0 path change). The R1 snapshot `contracts/openapi/r1.json` becomes the breaking-change baseline at R1 freeze. Outbound webhook payloads carry `version`; a breaking payload change publishes a new version and both are delivered for ≥ 6 months to subscriptions that opted into the new version (R0 deprecation window). Generated clients: `web` (incl. PWA) per release; the public webhook schema is published from `packages/contracts/webhooks`.

## 7.4 RFC 9457 Error Taxonomy — R1 additions

Envelope and all R0 codes unchanged (R0 §7.4; codes are immutable). New codes (additive):

| Code | HTTP | Title (message) | Retryable | Log level | Audit | Client behaviour |
|---|---|---|---|---|---|---|
| AUTH_DEEP_LINK_INVALID | 401 | This link is invalid or has expired | no | info | — | open the app and act from the inbox |
| DOMAIN_LEAVE_INSUFFICIENT_BALANCE | 422 | Not enough leave balance | no | info | — | show available balance |
| DOMAIN_LEAVE_OVERLAP | 422 | Overlaps an existing leave request | no | info | — | show the overlapping request |
| DOMAIN_LEAVE_NOT_ELIGIBLE | 422 | Not eligible for this leave type | no | info | — | — |
| DOMAIN_LEAVE_RULE_VIOLATION | 422 | Leave rule violated: {rule} (notice, min/max per request, attachment) | no | info | — | fix request |
| DOMAIN_LEAVE_CANCEL_WINDOW | 422 | This leave can no longer be cancelled | no | info | — | contact HR |
| DOMAIN_PERIOD_ROUTING_UNAVAILABLE | 409 | The affected payroll period is closed | no | error (alert: must not occur in R1) | W | contact HR |
| DOMAIN_REPORTING_CYCLE | 422 | Reporting line would create a cycle | no | info | — | — |
| DOMAIN_REPORTING_DEPTH | 422 | Reporting chain too deep | no | warn | — | — |
| DOMAIN_EMPLOYEE_HAS_ACTIVITY | 409 | Employee has recorded activity and cannot be voided | no | info | — | record an exit instead |
| DOMAIN_TASK_PRECONDITION | 422 | Task requirement not met: {requirement} | no | info | — | complete the linked item |
| DOMAIN_CALENDAR_NOT_DRAFT | 409 | Only draft calendars can be edited | no | info | — | start a revision |
| DOMAIN_HOLIDAY_QUOTA_EXCEEDED | 422 | Holiday selection quota reached | no | info | — | — |
| DOMAIN_IMPORT_KIND_NOT_AVAILABLE | 422 | Import kind not available in this release | no | info | — | — |
| DOMAIN_IMPORT_NOT_VALIDATED | 409 | Import must be validated before it is applied | no | info | — | — |
| DOMAIN_ROLLBACK_BLOCKED | 409 | Batch rollback blocked by dependent records (`errors[]` per row) | no | info | W | review rows |
| DOMAIN_VERSION_IMMUTABLE | 409 | Published versions cannot be edited | no | info | — | create a new version |
| DOMAIN_TICKET_NOT_MEMBER | 404 | Not found (confidential case; returned as NOT_FOUND to non-members) — internal code, client sees `NOT_FOUND_RESOURCE` | no | info | SR attempt logged | — |
| DOMAIN_BILLING_ACCOUNT_INCOMPLETE | 422 | Billing details are incomplete | no | info | — | complete billing account |
| DOMAIN_BILLING_TAX_CONFIG_MISSING | 422 | Billing is not yet available (tax configuration missing) | no | error (operator alert) | — | try later |
| DOMAIN_BILLING_RAIL_NOT_ALLOWED | 422 | This payment method is not available for this amount | no | info | — | choose invoice payment |
| DOMAIN_BILLING_PLAN_CHANGE_INVALID | 422 | Plan change not allowed: {reason} | no | info | — | — |
| CONFLICT_SUBSCRIPTION_EXISTS | 409 | A subscription is already active | no | info | — | manage the existing subscription |
| CONFLICT_BANK_REFERENCE_DUPLICATE | 409 | Payment with this bank reference already recorded | no | warn | platform W | check existing payment |
| VALIDATION_WEBHOOK_URL_REJECTED | 422 | Webhook URL not allowed (https, public address, port 443) | no | warn | W | fix URL |
| INTEGRATION_GATEWAY_REJECTED | 422 | Payment provider declined the request ({providerCode}) | no | warn | both | retry with another method |
| RATE_LIMIT_SIGNUP | 429 | Too many sign-up attempts | yes (`Retry-After`) | warn | platform W | wait |

`DOMAIN_TICKET_NOT_MEMBER` is internal only: the wire response is the R0 `NOT_FOUND_RESOURCE` (no existence disclosure), and the denial is audited as a sensitive-read attempt. R0 `QUOTA_EXCEEDED` (403) is the free-tier cap response (REQ-R1-072). R0 `STORAGE_*`, `IDEMPOTENCY_*`, `CONFLICT_VERSION_MISMATCH` apply unchanged.

---

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R1-P2

```text
CHECKPOINT

Checkpoint ID: CKPT-R1-P1
Current Release: R1 (DESIGN IN PROGRESS — NOT APPROVED, NOT FROZEN)
Completed Sections: 1, 2, 3, 4, 5, 6, 7
Pending Sections: 8–20
Pre-allocated IDs: allocated in Part 1 — REQ-R1-052..118 (next REQ-R1-119); TRC-R1-001..051; LLD-R1-DOM-001..011;
  LLD-R1-DB-000..082; LLD-R1-API-001..102; LLD-R1-EVT-001..033 (specified in §9); LLD-R1-JOB-001..029 (specified in §9);
  LLD-R1-TEST-001..080 (specified in §15); LLD-R1-ADR-001..005 (titles; full text §16.1; status PROPOSED);
  OPEN-R1-07 (billable treatment of exited employees without payroll), OPEN-R1-08 (competitor import formats);
  RK-17 (R1 invoice correction before credit notes) — registered in §16.4
Frozen Decisions: none for R1 (R1 is not frozen). Consumed unchanged: FC-R0-v1.0 (R0 APPROVED 2026-12-01)
Open Decisions: CONFIG-HIERARCHY (PROVISIONAL); OPEN-R1-01..08; OPEN-R0-01, -02 (vendor), -03, -06, -07; OPEN-R2a-01, -02;
  LLD-R1-ADR-001..005 PROPOSED (Architecture Owner approval before R1 freeze)
Conflicts: none new. Design-note corrections recorded in-text: module count 11 (Turn 2 said 10); AD-04 not an ADR; AD-06 narrowed
Next Exact Section: 8. Concurrency, Transactions & Locking
```

---

# 8. Concurrency, Transactions & Locking

## 8.1 Global rules

R0 §8.1 applies unchanged to every R1 transaction: READ COMMITTED by default; TenantTx ≤ 5 s (LLD-R0-ADR-001); `lock_timeout` 3 s; no external I/O inside any transaction (runtime guard `SYSTEM_IO_IN_TRANSACTION`); transaction-scoped advisory locks only; R0 lock order (advisory locks ascending → aggregate root → children in PK order → append-only inserts last); deadlock / serialization retry ×3 with jitter; optimistic concurrency with `version` and `If-Match`. R1 additions:

- **Control-plane transactions** (billing, signup) follow the same 5 s limit and lock rules on the `control_rw` pool; a transaction never touches both `control` and `app` (R0 rule). Cross-plane work is two transactions linked by an idempotent key (§8.4).
- **Exclusion-constraint conflicts** (SQLSTATE `23P01`) map to domain errors, never to 500: leave overlap → `DOMAIN_LEAVE_OVERLAP`; employment / policy-version / assignment / OOO overlap → `CONFLICT_DUPLICATE` with `errors[].path`.
- **Unique-violation on a key registry** (`23505` on `leave_ledger_keys`, `attendance_punch_keys`, `gateway_events`, `free_tier_claims`, `receivables_ledger.entry_key`) is never an error: the registry is written with `ON CONFLICT DO NOTHING RETURNING`, and "no row" means "already done" (idempotent replay, LLD-R1-ADR-005).
- **Long work** (accrual, attendance-day derivation, imports, exports, billable snapshot, announcement fan-out) uses the R0 pattern: keyset batches, one short TenantTx per batch, resumable cursor stored in a run/job row.

## 8.2 Advisory lock key catalog

All keys are `hashtextextended(<string>, 0)` (bigint), taken with `pg_advisory_xact_lock` unless "try" is stated; when several are needed in one transaction they are acquired in ascending bigint order (computed in the application before the first lock).

| Key string | Purpose | Taken by |
|---|---|---|
| `{tenant}:emp:{employeeId}` | serialises everything that changes one employee's leave timeline (overlap check, quotas of optional holidays) | leave submit/resubmit/cancel/rollback, optional-holiday selection, accrual batch (per employee) |
| `{tenant}:leave:{employeeId}:{leaveTypeId}` | one leave account (balance check + ledger post) | every `LeaveLedger.post` caller |
| `{tenant}:reporting` | reporting-line cycle check | employment changes that set/alter `manager_employee_id` |
| `{tenant}:empno:{seriesKey}` | not used — the series row lock (`FOR UPDATE`) is sufficient | — |
| `{tenant}:inbox:{refType}:{refId}` | projector upsert for one source item (prevents two projector events racing on the same task) | JOB-019 |
| `{tenant}:attday:{employeeId}:{date}` (try) | day derivation; a busy lock means another deriver is computing the same day → skip, the newer event re-triggers | JOB-004 |
| `{tenant}:import:{jobId}` (try) | one active apply/rollback per import job | JOB-010, JOB-011 |
| `ctl:billing:{tenantId}` | serialises subscription, invoice issue and payment allocation for one tenant (control plane) | billing service, JOB-006, JOB-007, JOB-028 |
| `ctl:freetier:{entityType}:{entityRef}` | not needed — `free_tier_claims` PK is the guarantee | — |

Lock-order rule for leave (deadlock freedom, used by every leave transaction): `emp` lock → `leave` lock(s) in ascending key order → `leave_requests` row → `leave_balances` row(s) → `leave_ledger_keys` inserts → `leave_ledger_entries` inserts → outbox → audit staging.

## 8.3 High-contention aggregates

| Aggregate | Optimistic | ETag | Pessimistic locking | Transaction | Isolation | Lock ordering | Idempotency | Deadlock / retry |
|---|---|---|---|---|---|---|---|---|
| **Leave account** (balance + ledger) | `leave_balances.version` bumped on every post | — (not exposed) | `emp` + `leave` advisory locks; balance row `FOR UPDATE` | one TenantTx per command (submit/approve/…); accrual: one TenantTx per batch of ≤ 200 employees `[ASSUMPTION]` | RC | §8.2 leave rule | `entry_key` registry (DB-016); request commands also `Idempotency-Key` | `40P01`/`55P03` → retry ×3; workers: BullMQ retry |
| **Leave request** | `leave_requests.version` CAS | `W/"{version}"` | row `FOR UPDATE` after the account locks | same TenantTx as the ledger post | RC | as above | `Idempotency-Key`; workflow-outcome consumer via inbox `(consumer, event_id)` | race: requester withdraws while approver approves → whichever commits first wins; the loser sees `CONFLICT_STATE` (409); approval arriving after WITHDRAWN is ignored by the outcome consumer (status predicate) |
| **Leave overlap** | — | — | EXCLUDE on half-day slots (DB) + `emp` lock (service pre-check) | submit/resubmit | RC | — | — | `23P01` → `DOMAIN_LEAVE_OVERLAP` |
| **Employee hire / activation** | — | — | `employee_number_series` row `FOR UPDATE` (AUTO mode); `quota_usage` conditional UPDATE (R0) | TenantTx: person → employee → first record → quota → onboarding open → outbox | RC | series row → quota row last (R0 rule) | `Idempotency-Key`; import `(batch,row)` | quota 0 rows → `QUOTA_EXCEEDED` |
| **Employment change** | employee `version` CAS (If-Match) | yes | employee row `FOR UPDATE`; `reporting` advisory lock when the manager changes | TenantTx: advisory → employee → close record → insert record → outbox | RC | advisory → employee → records (PK) | `Idempotency-Key` | `23P01` (overlap) → 409 |
| **Approvals** (workflow tasks; leave decision wrapper; bulk action) | task `version` CAS (R0 WF-03) | yes (task) | R0 instance row lock | one TenantTx per item; bulk = N independent TenantTx | RC | R0 order; leave outcome handled by consumer in its own TenantTx | per-item key `{bulkKey}:{itemId}`; R0 decision idempotency | per item; failures reported, never retried by the server |
| **Deep-link consumption** | — | — | single conditional `UPDATE … WHERE used_at IS NULL AND voided_at IS NULL AND expires_at > now()` | TenantTx: token update → owner action (same tx when the action is DB-only; otherwise token consumed and action enqueued) | RC | token row first | the token is the idempotency key; a second click returns `AUTH_DEEP_LINK_INVALID` | — |
| **Attendance punch** | — (append-only) | — | none: registry PK conflict detects duplicates | TenantTx: period check → registry insert → punch insert → outbox | RC | registry → punch | `(tenant, client_event_id)` | duplicate → 200 DUPLICATE |
| **Attendance day** | — (projection) | — | `attday` try-lock; upsert by PK | one TenantTx per (employee, ≤ 31 days) | RC | — | recomputation is idempotent (same inputs → same row) | busy → skip (newer trigger recomputes) |
| **Inbox item** | `version` | — | `inbox` advisory lock per source item | projector TenantTx | RC | advisory → row | inbox `(consumer, event_id)`; unique `(ref, assignee)` among OPEN | late/out-of-order events: `created` after `completed` for the same task is ignored when a closed row with a later `source_event_id` timestamp exists |
| **Ticket create** | — | — | `ticket_counters` row `FOR UPDATE` | TenantTx: counter → ticket → members → event → outbox | RC | counter → ticket | `Idempotency-Key` | — |
| **Ticket transition / assignment** | `tickets.version` CAS | yes | — | TenantTx | RC | ticket → events → members | `Idempotency-Key` | 412 on stale |
| **Policy acknowledgment** | — | — | unique `(version, person)` | TenantTx: ack insert → request update → outbox | RC | ack → request | natural key | duplicate → 200 with existing ack |
| **Import batch** | job `version` | yes (job) | `import` try-lock per job | one TenantTx per batch (handler writes inside) | RC | advisory → batch row → handler rows → row results | `batch_key` unique; handler keys (ledger `import:{batchId}:{row}`) | batch failure → batch FAILED, job continues (PARTIALLY_APPLIED) |
| **Subscription** (control) | `subscriptions.version` CAS; gateway events ordered by `gateway_state_at`/`gateway_seq` | yes (tenant API) | `ctl:billing:{tenant}` advisory | control tx | RC | advisory → subscription → mandate → invoices (id asc) → ledger → control outbox | `Idempotency-Key` (control: `redis-control` record, R0 rule); gateway `event_id` | stale event → `IGNORED_STALE` |
| **Invoice issue** (control) | invoice `version` | — | `ctl:billing` + `invoice_number_series` row `FOR UPDATE` | control tx: invoice → series → number → ledger INVOICE → outbox | RC | advisory → invoice → series | invoice id; number assigned once (`number IS NULL` predicate) | gap-free numbering: the series row lock serialises issue per supplier/FY; a rolled-back tx does not consume a number |
| **Payment allocation** (control) | — (append-only) | — | `ctl:billing` + invoice rows `FOR UPDATE` in id order | control tx: payment → allocations → invoice `paid_amount`/status → ledger rows → dunning resolve → outbox | RC | as listed | gateway payment ref unique / bank reference unique per tenant | Σ allocation > outstanding → 422 |
| **Billable snapshot** (control) | — | — | PK upsert; `locked_by_invoice_id IS NULL` predicate on update | control tx | RC | — | `(tenant, date)` | re-run before invoicing overwrites; after locking → no-op |
| **Free-tier claim** (control) | — | — | PK `(entity_type, entity_ref)` | control tx with signup APPROVED transition | RC | claim → signup row | PK | conflict → signup REJECTED (`DUPLICATE_FREE_TIER`), response to the applicant stays uniform |
| Payroll | N/A — R2a | | | | | | | |
| Assets | N/A — R2a | | | | | | | |
| Mobile sync | N/A — R3 (R1 web/PWA punches are online only) | | | | | | | |

## 8.4 External I/O and cross-plane patterns

No critical DB lock is held during external I/O (master prompt rule). Every external call follows **intent → call → persist**:

| Operation | Intent (tx 1) | External call (no tx) | Persist (tx 2) | Crash between steps |
|---|---|---|---|---|
| Rail 1 checkout (SB-01) | control tx: subscription PENDING_ACTIVATION, mandate CREATED, idempotency record | `IBillingGateway.createSubscription` with idempotency key = subscription id | control tx: store `gateway_subscription_ref`, `version` CAS | retry with the same key returns the same gateway object; JOB-008 reconciles orphans |
| Rail 1 charge / retry | control tx: dunning stage + `next_action_at` | `createInvoiceCharge` / `retryCharge` (key = invoice id + attempt) | outcome arrives as a verified webhook (JOB-028) | webhook or reconciliation completes the state |
| Invoice PDF (JOB-027) | — (invoice already ISSUED) | render in doc-worker, put object (key = invoice id, write-once) | control tx: `pdf_object_key` | re-render overwrites nothing (same key, `If-None-Match: *`) |
| Billable snapshot (JOB-005) | read-only TenantTx: `CoreHrFacade.countBillable(date)` | — | control tx: upsert `billable_snapshots` keyed by the envelope tenant | rerun is idempotent |
| Letter render (JOB-013) | TenantTx: letter RENDERING, `render_attempts+1`; read merge data | render PDF, compute SHA-256, encrypt; `StorageFacade.storeGenerated` = R0 SO-01 initiate (purpose `hr_documents.letter`, `created_by` = `requested_by_user_id`, owner ref = letter) → encrypted upload to quarantine → SO-02 complete (R0 EVT-019) | R0 scan job → SO-03 PROMOTED (R0 EVT-020) → hr-documents consumer: letter READY + EVT-023; R0 EVT-022 → letter FAILED (R1-P3-PATCH-04) | render attempts ≤ 8 then FAILED; `storeGenerated` is idempotent per owner ref (an existing non-terminal object for the letter is reused); scan retries follow R0 |
| Export / import error report (JOB-012, JOB-009) | TenantTx: job RUNNING | stream CSV, SHA-256, encrypt; `storeGenerated` (purpose `data_io.export_file`, `created_by` = job `requested_by`) → quarantine → SO-02 | R0 scan → SO-03 PROMOTED → data-io consumer: export READY / import `errors_report_object_id` set; EVT-022 → FAILED (R1-P3-PATCH-04) | idempotent per owner ref; size above purpose `max_bytes` → FAILED |
| Webhook delivery (JOB-018) | TenantTx: claim delivery `PENDING/RETRY_WAIT → SENDING` | HTTPS POST via egress proxy | TenantTx: SUCCEEDED / RETRY_WAIT / FAILED, subscription failure counter | SENDING older than 2× timeout is reclaimable (at-least-once delivery, `EMS-Webhook-Id` lets subscribers dedupe) |
| Deep-link notification | TenantTx: inbox item exists; deep-link row with `credential_mapping_id` pre-generated (UUIDv7) | control tx (separate pool): insert `credential_mappings` row with that id | — (notification request references the token) | orphan control row without tenant row → JOB-017 revokes it; tenant row without control row → link never resolves (`AUTH_DEEP_LINK_INVALID`) |
| API key create | control tx: credential mapping (kind `API_KEY`) | — | TenantTx: `api_keys` row with the same id | JOB-017-style reconciliation revokes control rows without a tenant row after 1 h |
| Signup provisioning | control tx: signup APPROVED + free-tier claim | R0 provisioning saga (its own steps) | control tx: signup COMPLETED + tenant id | saga resumable (R0 JOB-016) |

---

# 9. Events, Outbox & BullMQ

## 9.1 Event Catalog

R0 conventions apply (R0 §9.1): payload = IDs and Class C facts only; tenant = envelope `tenantId`; correlation = originating request id; causation = triggering event id; idempotency = consumer inbox `(consumer_name, event_id)`; retry `std` = R0 policy (5 s × 2, ±20 %, 8 attempts); replay = safe re-delivery of the same event id. Control-plane billing events use the R0 control outbox (R0 DB-020, relay JOB-003). Quantities are `DecimalString`, money `MoneyString`.

| ID | Event | Producer | Consumers | Payload (v1) | Version | Tenant | Correlation | Causation | Idempotency | Ordering | Retry | DLQ | Replay |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-EVT-001 | `core_hr.employee.hired.v1` | core-hr | onboarding opener (core-hr), directory projector (JOB-022), policy ack-on-hire (JOB-015), webhook fan-out (JOB-029) | `{employeeId, personId, legalEntityId, joiningDate, employmentType, status}` | 1 | tid | request / import | — | inbox | per employee (`aggregate_id = employeeId`) | std | platform.dlq | yes |
| LLD-R1-EVT-002 | `core_hr.employment.changed.v1` | core-hr | directory projector, attendance (location/time zone), authz cache (REPORTS), webhook fan-out | `{employeeId, recordId, effectiveFrom, kind: CHANGE\|CORRECTION\|ACTIVATED\|EXIT_CANCELLED\|PROFILE, changedFields[]}` | 1 | tid | request | — | inbox | per employee | std | platform.dlq | yes |
| LLD-R1-EVT-003 | `core_hr.employee.exited.v1` | core-hr | directory projector, identity deactivation scheduler, onboarding canceller, quota release, webhook fan-out | `{employeeId, personId, lastWorkingDate, reason: EXITED\|VOIDED}` | 1 | tid | request / scheduler | — | inbox | per employee | std | platform.dlq | yes |
| LLD-R1-EVT-004 | `core_hr.reporting_line.changed.v1` | core-hr | authz cache (JOB-024 R0 `t:{tid}:authzver` bump + `rl` keys), workflow open-task re-resolution (R0 JOB-023 logic) | `{employeeId, oldManagerEmployeeId?, newManagerEmployeeId?, effectiveFrom}` | 1 | tid | request | — | inbox | per employee | std | platform.dlq | yes |
| LLD-R1-EVT-005 | `core_hr.task.assigned.v1` | core-hr | inbox projector (JOB-019), notification | `{taskId, kind: ONBOARDING\|PROBATION_REVIEW, assigneeUserId?, assigneeQueue?, dueAt, summaryKey, subjectEmployeeId}` | 1 | tid | request / scheduler | EVT-001 | inbox | per task | std | platform.dlq | yes |
| LLD-R1-EVT-006 | `core_hr.onboarding_case.completed.v1` | core-hr | notification (HR), request index | `{caseId, employeeId}` | 1 | tid | request | — | inbox | per case | std | platform.dlq | yes |
| LLD-R1-EVT-007 | `core_hr.probation.decided.v1` | core-hr | hr-documents letter requester (confirmation/extension), notification | `{reviewId, employeeId, reviewerUserId, outcome: CONFIRMED\|EXTENDED, newEndDate?}` | 1 | tid | request | R0 EVT-018 | inbox | per employee | std | platform.dlq | yes |
| LLD-R1-EVT-008 | `core_hr.data_change.decided.v1` | core-hr | request index, notification | `{requestId, fieldKey, outcome: APPLIED\|REJECTED\|WITHDRAWN}` | 1 | tid | request | R0 EVT-018 | inbox | per request | std | platform.dlq | yes |
| LLD-R1-EVT-009 | `leave.request.submitted.v1` | leave | request index (JOB-020), webhook fan-out | `{requestId, employeeId, leaveTypeId, startDate, startPart, endDate, endPart, quantity, kind: REQUEST\|CANCELLATION, submissionNo}` | 1 | tid | request | — | inbox | per request | std | platform.dlq | yes |
| LLD-R1-EVT-010 | `leave.request.decided.v1` | leave | request index, attendance day deriver (JOB-004), notification, webhook fan-out | `{requestId, employeeId, decision: APPROVED\|REJECTED\|RETURNED, decidedBy, auto: boolean}` | 1 | tid | request / timer | R0 EVT-018 | inbox | per request | std | platform.dlq | yes |
| LLD-R1-EVT-011 | `leave.request.cancelled.v1` | leave | request index, attendance day deriver, notification, webhook fan-out | `{requestId, employeeId, kind: WITHDRAWN\|CANCELLED\|ROLLED_BACK, startDate, endDate}` | 1 | tid | request | — | inbox | per request | std | platform.dlq | yes |
| LLD-R1-EVT-012 | `leave.ledger.posted.v1` | leave | (R2a payroll input snapshot); in R1: none besides audit-free analytics hooks — published for forward compatibility | `{entryId, employeeId, personId, leaveTypeId, entryKind, quantity, effectiveDate, periodState}` | 1 | tid | request / job | — | inbox | per (employee, type) | std | platform.dlq | yes |
| LLD-R1-EVT-013 | `leave.policy.published.v1` | leave | balance recalculation hints (none in R1), notification (HR) | `{policyId, versionId, effectiveFrom}` | 1 | tid | request | — | inbox | per policy | std | platform.dlq | yes |
| LLD-R1-EVT-014 | `attendance.punch.recorded.v1` | attendance | attendance day deriver (JOB-004) | `{punchId, employeeId, personId, shiftDate, direction, sourceChannel, skewFlag, quarantined}` | 1 | tid | request / import | — | inbox | per employee | std | platform.dlq | yes |
| LLD-R1-EVT-015 | `attendance.holiday_calendar.published.v1` | attendance | attendance day deriver (affected locations, future + current month), leave impact-list builder | `{calendarId, code, year, revisionNo}` | 1 | tid | request | — | inbox | per calendar code | std | platform.dlq | yes |
| LLD-R1-EVT-016 | `tickets.ticket.created.v1` | tickets | request index, inbox projector (assigned agent), notification, webhook fan-out (non-confidential only) | `{ticketId, number, requesterPersonId, queueId, confidential, categoryId?}` — `categoryId` omitted when `confidential` | 1 | tid | request | — | inbox | per ticket | std | platform.dlq | yes |
| LLD-R1-EVT-017 | `tickets.ticket.status_changed.v1` | tickets | request index, inbox projector, notification, webhook fan-out (non-confidential) | `{ticketId, from, to, confidential}` | 1 | tid | request / sweep | — | inbox | per ticket | std | platform.dlq | yes |
| LLD-R1-EVT-018 | `tickets.ticket.assigned.v1` | tickets | inbox projector, notification | `{ticketId, assigneeUserId?, queueId, confidential}` | 1 | tid | request | — | inbox | per ticket | std | platform.dlq | yes |
| LLD-R1-EVT-019 | `tickets.ticket.commented.v1` | tickets | notification (other party), request index (updated_at) | `{ticketId, commentId, visibility, authorUserId, confidential}` | 1 | tid | request | — | inbox | per ticket | std | platform.dlq | yes |
| LLD-R1-EVT-020 | `policy.version.published.v1` | policy | ack-request generator (JOB-015), notification | `{policyId, versionId, requiresAcknowledgment, effectiveFrom, ackDueDays?}` | 1 | tid | request | R0 EVT-018 | inbox | per policy | std | platform.dlq | yes |
| LLD-R1-EVT-021 | `policy.acknowledgment.recorded.v1` | policy | inbox projector (close item), onboarding task checker | `{versionId, personId, ackRequestId}` | 1 | tid | request | — | inbox | per (version, person) | std | platform.dlq | yes |
| LLD-R1-EVT-022 | `policy.ack_request.created.v1` | policy | inbox projector (ACKNOWLEDGMENT item), notification | `{ackRequestId, versionId, personId, userAccountId?, dueOn}` | 1 | tid | job | EVT-020 / EVT-001 | inbox | per (version, person) | std | platform.dlq | yes |
| LLD-R1-EVT-023 | `hr_documents.letter.generated.v1` | hr-documents | onboarding task checker, notification (HR on READY; employee on ISSUED) | `{letterId, employeeId, kind, status: READY\|FAILED\|ISSUED}` | 1 | tid | job / request | EVT-007 | inbox | per letter | std | platform.dlq | yes |
| LLD-R1-EVT-024 | `comms.announcement.published.v1` | comms | announcement fan-out (JOB-014), webhook fan-out | `{announcementId, channels[], audienceSha256}` | 1 | tid | request / scheduler | — | inbox | per announcement | std | platform.dlq | yes |
| LLD-R1-EVT-025 | `data_io.import.completed.v1` | data-io | notification (requester), webhook fan-out | `{jobId, kind, status, counts{valid, error, applied}}` | 1 | tid | job | — | inbox | per job | std | imports.dlq | yes |
| LLD-R1-EVT-026 | `data_io.export.ready.v1` | data-io | notification (requester) | `{jobId, reportKey, rowCount}` | 1 | tid | job | — | inbox | per job | std | exports.dlq | yes |
| LLD-R1-EVT-027 | `integrations.webhook.disabled.v1` | integrations | notification (tenant admins) | `{subscriptionId, reason, consecutiveFailures}` | 1 | tid | job | — | inbox | per subscription | std | notifications.dlq | yes |
| LLD-R1-EVT-028 | `billing.subscription.changed.v1` | billing (control outbox) | entitlement applier (billing → R0 config facade, EVT-003), billing-owner email via control-plane `EmailPort` + tenant-admin copy via the tenant notification consumer (R1-P3-PATCH-03), control-plane transition requester | `{tenantId, subscriptionId, status, planVersionId, rail}` | 1 | subject tenant | request / gateway | gateway event id | inbox | per tenant | std | billing.dlq | yes |
| LLD-R1-EVT-029 | `billing.invoice.issued.v1` | billing (control outbox) | PDF render (JOB-027), billing-owner email via control-plane `EmailPort` + tenant-admin copy via the tenant notification consumer (critical category BILLING, R1-P3-PATCH-03) | `{tenantId, invoiceId, number, total, dueDate, rail}` | 1 | subject | job / request | — | inbox | per tenant | std | billing.dlq | yes |
| LLD-R1-EVT-030 | `billing.invoice.overdue.v1` | billing (control outbox) | dunning (JOB-007), billing-owner email (control-plane `EmailPort`) + tenant-admin copy (R1-P3-PATCH-03) | `{tenantId, invoiceId, daysOverdue}` | 1 | subject | sweep | — | inbox | per tenant | std | billing.dlq | yes |
| LLD-R1-EVT-031 | `billing.payment.received.v1` | billing (control outbox) | dunning resolver, billing-owner email (control-plane `EmailPort`) + tenant-admin copy (R1-P3-PATCH-03), control-plane transition requester (TL-04/TL-06) | `{tenantId, paymentId, amount, allocations[{invoiceId, amount}]}` | 1 | subject | gateway / operator | gateway event id | inbox | per tenant | std | billing.dlq | yes |
| LLD-R1-EVT-032 | `billing.billable_snapshot.recorded.v1` | billing (control outbox) | usage console cache, quota alert (free-tier cap at 80/100 % via R0 EVT-004 path) | `{tenantId, date, billableCount, ruleVersion}` | 1 | subject | scheduler | — | inbox | per tenant | std | billing.dlq | yes |
| LLD-R1-EVT-033 | `billing.signup.completed.v1` | billing (control outbox) | notification (welcome via R0 EVT-002 path), analytics counter | `{signupId, tenantId}` | 1 | subject | request | R0 EVT-002 | inbox | per signup | std | billing.dlq | yes |

**R0 events consumed by R1** (schemas unchanged; consumer registration is additive routing data, as R0 §19 "Events" anticipated):

| R0 event | R1 consumers |
|---|---|
| EVT-001 `control.tenant.status_changed` | billing (subscription/dunning reconciliation; RESTRICTED ↔ ACTIVE bookkeeping) |
| EVT-006 `identity.user.activated` | core-hr (link `employees.user_account_id` by person) |
| EVT-007 `identity.user.deactivated` | inbox (close OPEN items of the user — re-resolution itself stays with R0 JOB-023), out-of-office revoke |
| EVT-010 `org.unit.changed`, EVT-011 `org.location.changed` | directory projector (names in `search_tsv`); EVT-011 also attendance (time-zone change affects future derivation only) |
| EVT-015/016/017 `workflow.task.*` | inbox projector (JOB-019) |
| EVT-018 `workflow.instance.completed` | leave, core-hr (probation, data change), tickets (approval), policy (version approval) outcome handlers; inbox projector |
| EVT-020 / EVT-022 `storage.document.verified/rejected` | owning modules for their purposes (ticket attachments, employee documents, proofs, import files, policy documents, signup evidence) |
| EVT-021 `config.custom_field.published` | JOB-021 (rebuild/backfill `custom_field_values` for the entity) |

New queue class: **none**. R1 uses the frozen R0 classes `platform`, `notifications`, `documents`, `exports`, `imports`, `billing` (+ `.dlq`).

## 9.2 Outbox → Relay → BullMQ → Inbox

**Outbox / inbox DDL:** unchanged R0 tables `app.outbox_events` (R0 DB-025), `app.inbox_events` (R0 DB-026), `control.outbox_events` (R0 DB-020). R1 adds no column and no index to them. **Relay / dispatcher:** R0 JOB-001..003 unchanged (claim → commit → publish → ack, per-aggregate order, signed envelope). **Envelope:** R0 `JobEnvelope v1` unchanged — API-key-originated work uses `actorType: 'SYSTEM'`, `actorId: 'apikey:{id}'`; deep-link work uses `actorType: 'USER'`.

**Worker catalog (R1)** — concurrency values are `[ASSUMPTION]` starting points tuned by the OPEN-R1-06 load profile:

| Job ID | Name | Queue | Producer | Consumer deployable | Timeout | Concurrency (per process / per tenant) | Priority | Retry | DLQ | Idempotency | Replay |
|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R1-JOB-001 | `leave.accrual.tenant` (monthly day 1 01:00 IST; on demand API-034) | platform | scheduler / API | worker | 60 s per batch of ≤ 200 employees, resumable | 4 / 1 | low | std | platform.dlq | run row `(tenant, kind, period)` + ledger `entry_key` | safe |
| LLD-R1-JOB-002 | `leave.cycle.close` (cycle start per policy; expiry lapses) | platform | scheduler | worker | 60 s per batch | 4 / 1 | low | std | platform.dlq | run row + `lapse:`/`expire:` keys | safe |
| LLD-R1-JOB-003 | `leave.balance.verify` (nightly 03:30 IST) | platform | scheduler | worker (replica read, primary fix) | 120 s per tenant | 2 / 1 | low | std | platform.dlq | read-only compare; rebuild rewrites projection from ledger | safe |
| LLD-R1-JOB-004 | `attendance.day.derive` (EVT-010/011/014/015 consumer; nightly sweep for yesterday 00:30 local) | platform | consumers / scheduler | worker | 10 s per (employee, ≤ 31 days) | 20 / 4 | normal | std | platform.dlq | upsert by PK; try-lock | safe |
| LLD-R1-JOB-005 | `billing.billable_snapshot.tenant` (23:59 IST daily) | billing | scheduler (one envelope per ACTIVE/TRIAL/PAST_DUE/RESTRICTED tenant) | worker (TenantTx read + `control_rw` write) | 30 s | 10 / 1 | high (must finish before 00:30) | std; catch-up run for missed dates next day | billing.dlq | `(tenant, date)` upsert | safe until locked |
| LLD-R1-JOB-006 | `billing.renewal` (period end; issues invoices, schedules Rail 1 charges) | billing | scheduler hourly | worker (`control_rw`) | 30 s per subscription | 4 / 1 | normal | std | billing.dlq | `(subscription, period_start)`; invoice id | safe |
| LLD-R1-JOB-007 | `billing.dunning.sweep` (every 15 min `[ASSUMPTION]`) | billing | scheduler | worker | 30 s | 2 / 1 | normal | std | billing.dlq | `dunning_cases.version` + stage predicate | safe |
| LLD-R1-JOB-008 | `billing.gateway.reconcile` (daily 03:00 IST `[ASSUMPTION]`) | billing | scheduler | worker | 300 s | 1 | low | std | billing.dlq | items keyed `(run_date, kind, gateway_ref)` | safe |
| LLD-R1-JOB-009 | `data_io.import.validate` | imports | API-073 | worker (fair-share dispatcher JOB-024) | 120 s per 5 000 rows chunk | 4 / 1 (cap `platform.concurrency.imports`) | low | std | imports.dlq | row results upsert by `(job,row)` | safe |
| LLD-R1-JOB-010 | `data_io.import.apply_batch` | imports | API-075 | worker | 5 s TenantTx per batch, 30 s job | 4 / 1 | low | std | imports.dlq | `batch_key` | safe |
| LLD-R1-JOB-011 | `data_io.import.rollback_batch` | imports | API-075 | worker | as 010 | 4 / 1 | low | std | imports.dlq | batch status predicate + compensating keys | safe |
| LLD-R1-JOB-012 | `data_io.export.run` | exports | API-078 | worker (replica) | 120 s per 50 000 rows chunk | 4 / 1 (cap `platform.concurrency.exports`) | low | std | exports.dlq | job status predicate; object via `storeGenerated` (R0 lifecycle, `created_by` = `requested_by`); READY on R0 EVT-020 (R1-P3-PATCH-04) | safe |
| LLD-R1-JOB-013 | `hr_documents.letter.render` | documents | API-068, EVT-007 consumer | doc-worker | 60 s | 4 per pod / 2 per tenant | normal | std (≤ 8 = `render_attempts`) | documents.dlq | letter status predicate; object via `storeGenerated` (R0 lifecycle); READY on R0 EVT-020 (R1-P3-PATCH-04) | safe |
| LLD-R1-JOB-014 | `comms.announcement.fanout` | notifications | EVT-024 consumer, scheduler for SCHEDULED | worker | 30 s per 500 recipients | 10 / 2 | low | std | notifications.dlq | notification `dedupe_key = ann:{id}:{user}` (R0 unique) | safe |
| LLD-R1-JOB-015 | `policy.ack_requests.generate` | platform | EVT-020, EVT-001 consumers | worker | 30 s per 500 persons | 4 / 1 | normal | std | platform.dlq | unique `(version, person)` | safe |
| LLD-R1-JOB-016 | `core_hr.daily_sweep` (00:05 local per legal entity time zone: PRE_JOIN activation, exit effective, probation reminders, onboarding due reminders, ticket SLA breach + auto-close, signup expiry is JOB-025) | platform | scheduler | worker | 60 s per tenant chunk | 4 / 1 | normal | std | platform.dlq | status predicates; reminder dedupe keys | safe |
| LLD-R1-JOB-017 | `inbox.deeplink.cleanup` (hourly) + orphan credential reconciliation | platform | scheduler | worker (tenant + control) | 30 s | 2 / 1 | low | std | platform.dlq | predicates; control revoke idempotent | safe |
| LLD-R1-JOB-018 | `integrations.webhook.deliver` | notifications | JOB-029, API-081 redeliver | worker (egress proxy) | 15 s (10 s HTTP + overhead) | 20 / 4 per tenant, 1 in-flight per subscription `[LLD-DECISION]` | normal | R0 std; honours `Retry-After` ≤ 1 h on 429/503 | notifications.dlq | delivery row claim; `EMS-Webhook-Id` | at-least-once |
| LLD-R1-JOB-019 | `inbox.project` (consumer of R0 EVT-015..018, EVT-007; R1 EVT-005, 016..018, 021, 022) | platform | relay | worker | 5 s | 40 / 8 | high (inbox freshness) | std | platform.dlq | inbox + `inbox` advisory lock + unique OPEN row | safe |
| LLD-R1-JOB-020 | `inbox.request_index.project` | platform | relay | worker | 5 s | 20 / 4 | normal | std | platform.dlq | upsert by `(ref_type, ref_id)`, ignores older `updated_at` | safe |
| LLD-R1-JOB-021 | `config.custom_field_values.rebuild` | platform | R0 EVT-021 | worker | 60 s per 1 000 entities | 2 / 1 | low | std | platform.dlq | upsert by PK | safe |
| LLD-R1-JOB-022 | `core_hr.directory.project` (+ nightly reconcile) | platform | EVT-001..003, R0 EVT-010/011 | worker | 10 s per employee batch | 10 / 2 | normal | std | platform.dlq | upsert by PK; `source_event_id` | safe |
| LLD-R1-JOB-023 | `control.health.snapshot` (every 5 min) | platform | scheduler | worker (`platform_ro` + BullMQ metrics) | 30 s | 1 | low | none (next tick) | — | `(tenant, captured_at)` | n/a |
| LLD-R1-JOB-024 | `eventing.fairshare.dispatch` (every 1 s) | platform | scheduler | worker (Redis only) | 2 s | 1 (leader) | high | none (next tick) | — | moves job ids, BullMQ de-dupes by job id | n/a |
| LLD-R1-JOB-025 | `billing.signup.expire` (hourly) | billing | scheduler | worker (`control_rw`) | 30 s | 1 | low | std | billing.dlq | status predicate | safe |
| LLD-R1-JOB-026 | `db.partition.check` extension (R0 JOB-022 logic for `leave_ledger_entries`, `attendance_punches`) | platform | scheduler daily | worker | 10 s | 1 | low | none | — | read-only | n/a |
| LLD-R1-JOB-027 | `billing.invoice.render_pdf` | documents | EVT-029 consumer | doc-worker | 60 s | 2 per pod | normal | std | documents.dlq | object key = invoice id, write-once | safe |
| LLD-R1-JOB-028 | `billing.gateway_event.process` | billing | API-055 (`razorpay`) after insert | worker (`control_rw`) | 10 s | 10 / 1 per tenant (ordered by `received_at`) | high (SLO: billing webhook processing p95 ≤ 30 s [BP] §11.5) | std | billing.dlq | `gateway_events` status predicate; ordering markers | safe |
| LLD-R1-JOB-029 | `integrations.webhook.fanout` | notifications | consumer of events listed in `ref.webhook_event_types` | worker | 5 s | 20 / 4 | low | std | notifications.dlq | unique `(subscription, event_id)` | safe |

Retry, backoff, timeout semantics and DLQ alerting are R0 (§9.2 retry policy; DLQ items older than 1 h = 0, alert at first [BP] §11.5). DLQ replay uses R0 API-068 (fresh envelope). Priorities map to BullMQ priorities 1 (high), 5 (normal), 10 (low).

**Fair-share dispatch (PA-30, JOB-024)** `[LLD-DECISION]`:

```text
enqueue (EnqueueService, frozen signature) for class ∈ {imports, exports}:
  RPUSH q:fair:{class}:{tenantId} <jobSpec>; SADD q:fair:{class}:tenants {tenantId}
dispatcher tick (leader, every 1 s), per class:
  for tenant in round-robin order of SMEMBERS q:fair:{class}:tenants (cursor persisted in q:fair:{class}:rr):
     if GET q:sem:{class}:{tenantId} < cap(tenant plan tier)          -- config platform.concurrency.{class}
        jobSpec = LPOP q:fair:{class}:{tenantId}; queue.add(…, {jobId: jobSpec.jobId}); INCR q:sem:{class}:{tenantId}
        if list empty: SREM tenant
worker completion / failure (final): DECR q:sem:{class}:{tenantId} (floor 0); semaphore keys carry TTL = 2× max job timeout
  to self-heal after crashes.
Redis-queue loss: jobs in q:fair lists are lost with Redis; import/export job rows stay QUEUED/VALIDATING in PostgreSQL and
  JOB-024's 60 s sweep re-enqueues rows older than 5 min without an active BullMQ job (DB row is authoritative).
```

Per-tenant caps on `notifications` (announcement fan-out, webhooks) use the R0 BullMQ group-key mechanism `t:{tenantId}` (R0 §9.2).

**Operation classification (R1)**

| Class | Operations |
|---|---|
| MUST be synchronous | leave submit/decide/cancel/rollback with ledger post and balance projection; punch insert with dedupe; employee hire/change/exit; quota check; ticket create/transition; acknowledgment record; deep-link consumption; bulk-action items (each synchronous, the batch is sequential-parallel within the request); billing checkout intent, invoice issue (numbering), payment allocation; signup free-tier claim; `custom_field_values` projection (same TenantTx) |
| MAY be asynchronous | inbox and request-index projection (seconds), directory projection, attendance-day derivation, accrual and cycle close, letters and invoice PDFs, announcement fan-out, ack-request generation, notifications, webhook delivery, imports/exports, billable snapshots, gateway event processing (≤ 30 s p95), reconciliation, health snapshots |
| MUST NOT be duplicated | ledger postings (`entry_key`), punches (`client_event_id`), inbox rows (unique OPEN per ref/assignee), deep-link actions (single-use), invoice numbers (series lock), payment recording (gateway ref / bank ref), allocations (unique payment+invoice), gateway events (`event_id`), free-tier claims (PK), import batches (`batch_key`), billable snapshot per date (PK), ack per person/version (unique), webhook delivery rows (unique subscription+event) |

---

# 10. Cache

R0 caches (R0 §10) are reused unchanged (tenant status, entitlement bitmap, permission sets with `t:{tid}:authzver`, config, DEK/HMAC in-process caches, JWKS, rate limits). R1 additions:

| Cache Key | Payload | Encryption | TTL | Invalidation | Consistency | Stampede Protection | Negative Cache | Fallback |
|---|---|---|---|---|---|---|---|---|
| `t:{tid}:rl:{subjectPersonId}:{asOf}` (redis-cache) | manager chain ids (≤ 15) | no — ids only (Class C) | 60 s | EVT-004 consumer deletes keys for the employee and bumps `t:{tid}:authzver` | ≤ 60 s for unrelated reads; immediate for authz (version bump) | single-flight per key | no | DB walk (§5.4.1) |
| process LRU `rlpos:{tid}:{personId}` | `employeeId`, current manager, org unit, location (as of today) | in-memory only | 30 s | `t:{tid}:authzver` bump | ≤ 30 s | single-flight | no | DB |
| `t:{tid}:inbox:cnt:{userId}` (redis-cache) | `{open, overdue, byKind}` | no | 10 s | projector DEL on every change for the assignee | ≤ 10 s | single-flight | no | COUNT query (indexed, partial) |
| `t:{tid}:leavepol:{leaveTypeId}:{scopeKey}:{date}` (process LRU) | resolved policy version id + rules | in-memory only | 300 s | EVT-013 (publish), assignment change (local event + `t:{tid}:cfgver` style counter `t:{tid}:leavepolver`) | versioned key ⇒ no stale after bump seen | single-flight | yes, 60 s ("no policy") | DB |
| `t:{tid}:hol:{locationId}:{year}` (redis-cache) | holiday dates + kinds for the effective calendar | no (Class C) | 3 600 s | EVT-015 consumer DEL for assigned locations; assignment change DEL | ≤ TTL only for missed events; versioned by `revision_no` in the value | single-flight | yes, 300 s (no calendar assigned) | DB |
| `t:{tid}:weekoff:{locationId}` | weekly-off config | no | via R0 config cache (`t:{tid}:cfg:attendance:v{n}`) | R0 EVT-013 | R0 | R0 | R0 | R0 |
| `t:{tid}:catalog:{audienceHash}` (redis-cache) | published categories + form schemas visible to an audience bucket | no (Class C) | 300 s | category / form publish bumps `t:{tid}:catalogver` (versioned key) | versioned | single-flight | no | DB |
| `t:{tid}:dash:{userId}` | **not cached** — dashboard composes cached sources; no per-user aggregate cache `[LLD-DECISION]` (avoids stale balances) | — | — | — | — | — | — | — |
| `ctl:plan:{versionId}` (process LRU) | plan version (prices, modules) | no (Class C) | 600 s | immutable once PUBLISHED (key by version id) | exact | single-flight | no | DB (`platform_ro`) |
| `ctl:billing:railLimits` (process LRU) | gateway Rail 1 limit | no | 3 600 s | manual flush on gateway config change | ≤ 1 h; a stale higher limit is caught by the gateway rejecting the charge → Rail 3 fallback | single-flight | no | gateway call (outside tx) |
| `rl:signup:{dim}:{hash}:{window}` (redis-control) | sliding-window counters (IP, domain, instrument, email) | hashes only | window | n/a | approximate | — | — | **fail closed** (signup refused with 503) if redis-control is down — abuse control must not fail open [BP] §2.5 |
| `rl:punch:{tid}:{userId}` (redis-cache) | per-user punch rate counter | no | 60 s | n/a | approximate | — | — | fail open (punch dedupe and audit still protect) |
| `q:fair:{class}:{tid}`, `q:sem:{class}:{tid}` (redis-queue) | fair-share lists / semaphores (§9.2) | job specs carry IDs only | semaphore TTL 2× job timeout | dispatcher | DB rows authoritative | leader-only dispatcher | — | sweep re-enqueues from DB |
| `t:{tid}:dl:{tokenSha256}` | **not cached** — deep-link resolution always hits DB (single-use correctness) | — | — | — | — | — | — | — |

Rules (R0 rules restated for R1): every tenant key starts with `t:{tenantId}:`; no Class A/B value in Redis — names, reasons, ticket text, document titles and identifiers are never cached (inbox and directory responses decrypt per request through the in-process DEK cache); caches are never authoritative for balances, quotas, ledger postings, deep-link use or billing state; on Redis failure every R1 cache falls back to PostgreSQL except signup rate limiting (fail closed) and the inbox counter (served by the COUNT query).

---

# 11. Workflows, Notifications, Files, Search & Integrations

## 11.1 Workflow

R1 uses the R0 runtime unchanged (graph schema, publish validation, CEL/JSONLogic without `eval`, approver resolution with fallback delegate → manager's manager → HR queue, timers, simulator, version pinning). R1 provides the implementations R0 left as ports: `ApproverResolverPort.manager` and `ReportingLinePort` (core-hr, §5.4.1), `AvailabilityPort` (approved leave + out-of-office).

**System workflow definitions shipped by R1** (owner-module definitions, `tenant_authored = false`, so no `NOCODE_WORKFLOWS` entitlement is needed to publish them; tenants may edit copies only with that entitlement):

| Definition key | Subject | Graph (default) | Generated / editable | Outcome handler (R0 EVT-018 consumer) |
|---|---|---|---|---|
| `leave.request_{policyCode}` (one definition per leave policy) | `leave_request` | 1..3 `approval` nodes rule `MANAGER` (levels from policy), `slaHours` and `onTimeout` from policy (HR-07) → `end` | created with the policy; a new version is published at each policy-version publication (`leave_policy_versions.workflow_version_id`); a request pins the version published when it is submitted (R0 pinning) — in-flight requests keep their version (R1-P3-PATCH-01) | leave LR-02 / LR-03 |
| `leave.cancel_{policyCode}` (one definition per leave policy) | `leave_request` | 1 `approval` (`MANAGER`) → `end` | created per policy when `cancelRequiresApproval`; versioned with the policy (R1-P3-PATCH-01) | leave LR-09 |
| `core_hr.probation_review` | `probation_review` | `approval` (`ROLE_IN_SCOPE` HR_ADMIN, scope `SUBJECT_LEGAL_ENTITY`) → `end` | system default, tenant-editable copy with NOCODE | core-hr PB-03/04 |
| `core_hr.data_change_approval` | `data_change_request` | `approval` (`ROLE_IN_SCOPE` HR_ADMIN) with `requiresStepUp = true` → `end` | system default | core-hr DC-02/03 |
| `policy.version_approval` | `policy_version` | `approval` (`ROLE_IN_SCOPE` TENANT_ADMIN or HR_ADMIN) → `end` | system default | policy (APPROVED / back to DRAFT) |
| `tickets.request_approval` | `ticket` | `approval` (`MANAGER` levels 1) → `end`; categories may reference another published definition key | system default; per-category custom graphs require NOCODE | tickets TK-T02 |

**Pipeline** (every R1 command that changes state):

| Step | Implementation |
|---|---|
| Trigger | HTTP command, inbox bulk item, deep link, R0 workflow event, scheduler sweep, import handler |
| Validation | Zod (DTO) → domain invariants (policy rules, eligibility, overlap, form schema) |
| AuthZ | `AuthorizationFacade.check` with scope; SELF/REPORTS via `ReportingLinePort`; confidential-case membership for tickets; SoD guards below |
| State transition | aggregate method enforcing the transition tables of §5.2 |
| Persistence | one TenantTx (≤ 5 s) incl. ledger post / projection writes that MUST be synchronous (§9.2) |
| Event | `OutboxFacade.append` in the same TenantTx |
| Notification | `NotificationFacade.request` in the same TenantTx (dispatch async) |
| Audit | `AuditFacade.record` in the same TenantTx; sensitive reads via `recordSensitiveRead` |

**SoD rules (runtime guards, `[LLD-DECISION]`):** requester ≠ approver for every R1 approval (R0 WF-03 rule, applies to leave, tickets, data changes, probation); no self-adjustment of own leave ledger (`leave.adjustment.write` denied when `employeeId` = caller's employee); no self-rollback; a data change request cannot be approved by the person it changes; plan-version and GST-rate publication need a second Super-Admin (DB CHECKs); receivable adjustments are two-person (DB-082).

**Delegation:** R0 `delegations` (explicit) + R1 out-of-office windows (creates an R0 delegation through `WorkflowFacade.createDelegation` when a delegate is named; otherwise the R0 fallback chain applies because `AvailabilityPort` reports the approver unavailable). Delegation never grants permissions outside the delegated tasks (R0).

**Retry / compensation / idempotency:** outcome handlers are inbox-deduplicated; a handler failure retries (std) and never leaves the request half-updated (one TenantTx). Compensation is domain-level and explicit — leave REVERSAL, import rollback batches, receivable ADJUSTMENT — never silent deletion. The RETURN action cancels the workflow instance (R0 WF-06) and releases the reservation in the same TenantTx.

## 11.2 Notifications

R0 engine unchanged (channels EMAIL, PUSH_WEB, IN_APP; Mustache templates EN/HI; dedupe `(tenant, dedupe_key, channel)`; retry ≤ 8; capability-aware suppression). R1 template keys (seeded in `ref.notification_templates`, tenant-overridable):

| Template key | Category | Critical | Channels (default) | Recipient | Dedupe key | Deep link |
|---|---|---|---|---|---|---|
| `leave.request.pending_approval` | WORKFLOW | no | IN_APP, EMAIL, PUSH_WEB | approver | `lv:{requestId}:{submissionNo}:{taskId}` | yes (APPROVE / REJECT) |
| `leave.request.decided` | WORKFLOW | no | IN_APP, EMAIL, PUSH_WEB | requester | `lv:{requestId}:{decision}:{submissionNo}` | no |
| `leave.request.cancelled` | WORKFLOW | no | IN_APP, EMAIL | approver, requester (rollback) | `lv:{requestId}:cancel` | no |
| `leave.request.escalated` | WORKFLOW | no | IN_APP, EMAIL | new assignee | `lv:{requestId}:esc:{taskId}` | yes |
| `inbox.daily_digest` `[LLD-DECISION]` | WORKFLOW | no | EMAIL | users with ≥ 1 open item | `digest:{userId}:{date}` | no |
| `onboarding.task.assigned` | WORKFLOW | no | IN_APP, EMAIL | task assignee | `ob:{taskId}` | no |
| `onboarding.task.due_soon` | WORKFLOW | no | IN_APP | task assignee | `ob:{taskId}:due` | no |
| `probation.review.due` | WORKFLOW | no | IN_APP, EMAIL | manager | `pb:{reviewId}:{reminderDays}` | no |
| `data_change.decided` | WORKFLOW | no | IN_APP, EMAIL | requester | `dc:{requestId}` | no |
| `ticket.created` / `ticket.status_changed` / `ticket.commented` / `ticket.assigned` | WORKFLOW | no | IN_APP, EMAIL | requester / agent (confidential: members only; email body omits subject) | `tk:{ticketId}:{eventId}` | no |
| `policy.ack.requested` / `policy.ack.reminder` | WORKFLOW | no | IN_APP, EMAIL | employee | `pa:{ackRequestId}[:rem:{n}]` | yes (ACKNOWLEDGE) |
| `letter.issued` | WORKFLOW | no | IN_APP, EMAIL | employee | `lt:{letterId}` | no |
| `announcement.published` | GENERAL | no | per announcement channels | audience | `ann:{announcementId}:{userId}` | no |
| `import.completed` / `export.ready` | SYSTEM | no | IN_APP, EMAIL | requester | `io:{jobId}` | no |
| `webhook.disabled` | SYSTEM | no | IN_APP, EMAIL | tenant admins | `wh:{subscriptionId}:{disabledAt}` | no |
| `billing.invoice.issued` / `billing.payment.received` / `billing.payment.failed` / `billing.dunning.reminder` / `billing.past_due` / `billing.restricted` | BILLING | **yes** | EMAIL, IN_APP | billing owner + tenant admins | `bl:{invoiceId}:{kind}[:{stage}]` | no |
| `signup.verify_email` / `signup.decision` | SYSTEM (platform) | yes | EMAIL | applicant (pre-tenant; sent by the control plane through `EmailPort` directly, not via tenant `notifications`) | `su:{signupId}:{kind}` | verification link (signup token, not a deep-link credential) |

Localization: template locale = recipient's `persons.locale`, fallback tenant `locale.default_locale`, fallback `en` [BP] §6.7. Preferences (PA-08): consulted for non-critical categories WORKFLOW / GENERAL / SYSTEM per channel; BILLING, SECURITY and OFFBOARDING are critical and ignore preferences (R0 rule). Rate limit: announcement fan-out ≤ 500 recipients per job and the per-tenant `notifications` cap (§9.2); a single user receives at most one email per (template key, ref) per dedupe key. Variables passed to templates follow R0: encrypted `variables_enc` (Class A allowed, e.g. requester name); push payloads carry only a title key and the item id (no names, no reasons). Failure: R0 states (FAILED after 8 attempts, DLQ only for systemic failures). Audit: notification log (R0) + audit of deep-link issuance (`inbox.deep_link.issue`, ids only).

## 11.3 Files

R0 pipeline unchanged for every user upload: initiate → (presigned PUT for PUBLIC / streamed encrypted PUT for A/B) → complete → QUARANTINED → ClamAV scan + SHA-256 + magic-byte check → PROMOTED or REJECTED (R0 §5.2.4, §11.3). R1 upload purposes (seeded in `ref.upload_purposes`; sizes are `[ASSUMPTION]` engineering limits):

| Purpose | Class | Max size | Allowed types (magic bytes) | Owner / permission | Retention record type | Processing after PROMOTED |
|---|---|---|---|---|---|---|
| `core_hr.data_change_proof` | A | 10 MiB | PDF, JPEG, PNG | self | `identity_kyc` | linked to the request; visible to approvers (`data.class_a.read`) |
| `hr_documents.employee_document` | A | 20 MiB | PDF, JPEG, PNG, DOCX | self / HR | `personal_documents` | `employee_documents` row |
| `hr_documents.letter` | A | 10 MiB `[ASSUMPTION]` engineering limit | PDF | doc-worker on behalf of `requested_by_user_id` | `personal_documents` | produced server-side and stored through `StorageFacade.storeGenerated`, which runs the unchanged R0 lifecycle (SO-01 → SO-02 → ClamAV + SHA-256 + magic-byte scan → SO-03 PROMOTED); no scan exemption (R1-P3-PATCH-04) |
| `tickets.attachment` | A | 20 MiB | PDF, JPEG, PNG, DOCX, XLSX, TXT | requester / agent | `operational_tickets` | linked to ticket or comment; confidential tickets inherit member-only access |
| `policy.document` | B | 20 MiB | PDF | HR | `policy_documents` (new seed) | SHA-256 copied to `policy_versions.document_sha256` |
| `data_io.import_file` | A | 50 MiB | CSV (text, UTF-8 / UTF-16 BOM detection), XLSX | importer | `import_records` | streamed by JOB-009; never loaded fully into memory |
| `data_io.export_file` | A | 100 MiB `[ASSUMPTION]` engineering limit (larger exports fail and must be narrowed) | CSV | worker on behalf of the job's `requested_by` | `import_records` (72 h download TTL) | exports and import error reports; stored through `storeGenerated` (R0 lifecycle as above, R1-P3-PATCH-04); deleted at expiry (R0 SO-06 path) |
| `leave.attachment` | A | 10 MiB | PDF, JPEG, PNG | requester | `derived_attendance_leave` | linked to the leave request (e.g. medical certificate) |

Rules: object keys are server-generated (R0 layout `{tenant}/{yyyy}/{mm}/{objectId}`), never client-supplied; downloads of A/B objects are streamed with `Cache-Control: private, no-store` (R0); PUBLIC purposes are not used in R1. Owning modules authorise downloads through `StorageFacade.authorize` → module authorizer (`LeaveAttachmentAuthorizer`, `TicketAttachmentAuthorizer` with case membership, `HrDocumentsAuthorizer`). Deletion: owner-driven soft delete (R0 SO-06), blocked by `legal_hold`; retention execution is PA-24 (R2b). OCR / extraction: N/A in R1 (R3+); `DocumentUploadedEvent` still fires for every upload ([BP] §6.4 Phase 1 consumers only).

**CSV import hardening (`[LLD-DECISION]`):** parser with strict RFC 4180 mode, max columns 200, max row bytes 64 KiB; formula-injection neutralisation on **exports** (cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`) and rejection of such cells in identifier columns on import.

**Platform (control-plane) objects** — not tenant storage objects: invoice PDFs (`ems-{env}-billing`, Class C, key `{tenantId}/{fiscalYear}/{invoiceId}.pdf`, write-once, retained per `billing` record type) and signup evidence (`ems-{env}-signup`, Class C, scanned by ClamAV in doc-worker before review, deleted 30 days after the signup is terminal `[ASSUMPTION]`).

## 11.4 Search

| Search | Source | Index | Tenant filtering | ABAC trimming | Ranking | Pagination | Stale behaviour | Rebuild |
|---|---|---|---|---|---|---|---|---|
| Employee directory (HR-01, free tier) | `directory_entries` (projection of employees, records, persons, org) | GIN `(tenant_id, name_token_bidx)` (btree_gin), GIN `(tenant_id, search_tsv)`, GIN `(tenant_id, attributes jsonb_path_ops)` [BP] §3.3 | RLS + tenant-leading GIN | rows: status ACTIVE (or PRE_JOIN/EXITED with `core_hr.employee.read`); columns: field policy (work email masked unless policy allows directory display — config `core_hr.directory.show_work_email`, L0 `true` `[ASSUMPTION]`) | exact token match > prefix match > tsvector rank (`ts_rank_cd`) > name order after decrypt (≤ 50 rows) | cursor over `(rank_bucket, employee_id)` — names are encrypted, so ordering by name happens only within the returned page `[LLD-DECISION]` | projection lag = event latency (seconds); a renamed person shows the old tokens until JOB-022 runs | JOB-022 nightly reconcile compares `refreshed_at` with source `updated_at` and rebuilds drifted rows; full rebuild per tenant on HMAC key rotation (R0 JOB-018 trigger) |
| Tickets list (agent / requester) | `tickets` | b-tree indexes §6.2.8 | RLS | repository predicate (queue membership, scope, confidential membership) | filter + sort only (no free text: subjects are encrypted) | keyset | none (OLTP) | n/a |
| Request catalog | `request_categories` + published forms | in-memory filter of the cached catalog | RLS | catalog audience rule | name (locale) | none (small set) | ≤ 300 s (versioned cache) | n/a |
| Inbox, my requests | projections | partial b-tree | RLS | assignee / requester = caller | due date / updated | keyset | seconds | rebuild by replaying R0 EVT-015..018 per tenant (operator job) |
| Audit, reports | R0 / data-io | b-tree, replica | RLS | report scopes | report-defined | keyset | replica lag | n/a |

Scaling trigger: directory search p95 > 400 ms → evaluate a dedicated search engine via ADR [BP] §11.7; no OpenSearch in R1. Trigram indexes are not used (names are encrypted; `pg_trgm` would require plaintext).

## 11.5 Integrations / Webhooks

**Provider ports and adapters (R1):**

| Port | Adapter (R1) | Credentials | Notes |
|---|---|---|---|
| `IBillingGateway` [BP] §4.5 | `RazorpayGateway` | API key/secret and webhook secret in the managed secret store (OPEN-R0-03 vendor), per environment; Razorpay test mode outside prod | Rail 1 (Subscriptions/mandates) and payment listing; Rail 2 methods added in R2a; `StripeGateway` R3 |
| `EntityVerificationPort` | `ManualReviewVerifier` (Super-Admin review queue) | none | vendor adapter after OPEN-R1-05 |
| `EmailPort`, `WebPushPort` | R0 adapters | R0 | vendor OPEN-R0-03 |
| `ESignPort` (optional, ESIGN module) | none until OPEN-R0-03 e-sign vendor | — | letters fall back to manual issue |
| `EgressClient` (new kernel port) | egress-proxy-backed HTTP client | — | the only way any module may call a tenant-supplied URL (lint rule bans other HTTP clients for such URLs) |

**Inbound webhooks (Razorpay, BL-12)** — R0 API-055 route with provider `razorpay`:

```text
1. Read raw body (max 1 MiB) — no JSON parsing before verification.
2. Verify signature FIRST [BP] §4.8: HMAC-SHA256(webhook secret, raw body) compared in constant time with the provider
   signature header (header name and scheme per the Razorpay adapter documentation — [ASSUMPTION] verified in SLC-R1-12).
   Two secrets accepted during rotation (current, previous ≤ 48 h).
3. Parse; extract provider event id. No provider timestamp tolerance check is possible when the provider sends none;
   replay protection = unique (provider, event_id) in control.gateway_events (+ R0 redis seen-marker) [BP] §4.8.
4. Resolve tenant: gateway subscription / customer / payment refs → control.subscriptions / billing_accounts;
   unknown → stored with tenant NULL, status IGNORED_UNKNOWN, alert if repeated.
5. Insert gateway_events (allowlisted fields only — no card or bank account numbers) → respond 200 within the request.
6. JOB-028 processes asynchronously: ordering check (event created_at / sequence vs stored gateway_state_at),
   state transition in a control tx, control outbox events. Target: billing webhook processing p95 ≤ 30 s [BP] §11.5.
Capability: billing/security webhooks are processed in every tenant state, including RESTRICTED (R0 §6.5 note), so payment
can restore ACTIVE.
```

**Outbound webhooks (PA-10, LLD-R1-ADR-003):**

| Control | Design |
|---|---|
| SSRF-safe egress | URL rules at save (https, port 443, no userinfo, no IP literals in private/loopback/link-local/CGNAT/multicast ranges, no `.internal`/`.local` hosts); at send the egress client resolves DNS once, rejects any private/reserved address (IPv4 and IPv6, incl. IPv4-mapped), connects to the resolved IP with SNI = host (DNS-rebinding safe), through the egress proxy that only permits public destinations on 443; cloud metadata addresses blocked at proxy and network ACL |
| HMAC | `EMS-Signature: v1=hex(HMAC-SHA256(secret, timestamp + "." + body))`; secrets 256-bit, in the secret store, rotation via API-080 with overlapping validity (both signatures sent as `v1=…,v1=…` for 24 h `[LLD-DECISION]`) |
| Timestamp tolerance | subscribers are told to reject timestamps older than 5 minutes (documented contract); EMS includes `EMS-Webhook-Timestamp` |
| Replay protection (subscriber side) | stable `EMS-Webhook-Id` per delivery across retries |
| Retry / backoff / DLQ | R0 policy (8 attempts, exponential with jitter); `Retry-After` honoured up to 1 h; after 8 → delivery FAILED; 8 consecutive failed deliveries over ≥ 24 h → subscription DISABLED + EVT-027 |
| Rate limits | per subscription 1 in-flight request; per tenant `notifications` cap |
| Payload | IDs + Class C facts only; confidential tickets never emitted; no Class A/B values (TEST-078) |
| OAuth / token vault | N/A in R1 (no outbound OAuth integrations); single-flight token refresh N/A |
| Idempotent sync state | delivery rows are the sync state; redelivery creates a new attempt on the same row |

**API keys (inbound API access, PA-10):** reuse LLD-R0-ADR-005 (credential mapping `API_KEY`); per-key rate limit = tenant tier [BP] §11.2; `last_used_at` updated at most once per minute (write amplification guard); keys never accepted on platform, identity, authz, billing or integrations routes (§5.4.11).

---

# 12. Domain-Specific Deep Dives

## 12.1 Frontend & Mobile

R0 frontend architecture is reused (R0 §12.1: Vite + React 19, TanStack Query, Zustand for UI state only, React Hook Form + Zod from `packages/contracts`, tokens in memory only, permission-aware rendering with server-side enforcement, WCAG 2.2 AA, EN/HI key coverage, CSP with Trusted Types) [BP] §5.1. R1 extends the same `apps/web` with employee, manager, HR and billing surfaces and makes it an installable PWA (ES-12).

| Aspect | R1 design |
|---|---|
| Structure | feature folders `features/{me,inbox,leave,attendance,directory,org-chart,team,requests,tickets,policies,documents,announcements,onboarding,probation,data-changes,imports,exports,reports,integrations,billing}` + `console/{billing,signups,health,usage}`; shell layouts `EssLayout` (employee/manager, mobile-first) and `AdminLayout` (HR/tenant admin) |
| Routes (ESS) | `/` dashboard (ES-01) · `/inbox` (+ `?kind`) · `/leave` (balances, apply, history) · `/leave/:id` · `/attendance` (punch + month) · `/holidays` · `/directory` · `/org-chart` · `/requests` (my requests, ES-04) · `/catalog`, `/catalog/:categoryId/new` (ES-05) · `/tickets/:id` · `/policies` · `/documents` · `/profile` (ES-02) · `/settings/notifications` (PA-08) · `/settings/out-of-office` · `/l/:token` (deep link landing, unauthenticated shell) |
| Routes (manager) | `/team` (MG-01) · `/team/calendar` (MG-05) · `/team/onboarding` (MG-07) · `/team/probation` · approvals live in `/inbox` (MG-02, MG-03) |
| Routes (HR / admin) | `/admin/employees`, `/admin/employees/:id` (history, changes, exit, documents, letters) · `/admin/onboarding/{templates,cases}` · `/admin/leave/{types,policies,assignments,adjustments,accrual-runs}` · `/admin/holiday-calendars` · `/admin/tickets/{queues,categories}` · `/admin/helpdesk` (agent queue view) · `/admin/policies` · `/admin/letters/{templates,generated}` · `/admin/announcements` · `/admin/data-io/{imports,exports}` · `/admin/reports/:key` · `/admin/integrations/{api-keys,webhooks}` · `/admin/billing/{plan,invoices,account,usage}` |
| Routes (public / console) | `/signup`, `/signup/verify` (public) · console `/console/billing/{plans,tax,suppliers,invoices,payments,reconciliation}`, `/console/signups`, `/console/health`, `/console/tenants/:id/usage` (PA-11, PA-14, PA-15) |
| Server state | TanStack Query keys `[tenantId, resource, params]`; inbox query `refetchInterval` 30 s while visible + refetch on push message / window focus `[LLD-DECISION]`; balances invalidated on leave mutations; no server data in Zustand |
| Optimistic updates | allowed only for non-ledger UI: inbox items are hidden immediately after a bulk action **per item result** (restored when the result is FAILED); leave, punches, tickets, billing are never optimistic — the UI waits for the server response [BP] §5.1, Law 4 |
| Forms | RHF + Zod (same schemas as API); leave form calls the quote API (API-026) on date change (debounced 300 ms) to show quantity and balance impact; dynamic request forms rendered from `RequestFormSchemaV1` with the same validator as the server |
| Money and quantities | `MoneyString` / `DecimalString` rendered with `Intl.NumberFormat` per `locale.number_format` (Indian grouping by default `[ASSUMPTION]`); never parsed into JS `number` for arithmetic (display only; lint rule `no-money-number` covers `DecimalString` too) |
| Session | R0 model; deep-link landing runs without a session and asks for login only when `stepUpRequired` |
| Capability banner | R0 banner; free-tier cap banner from `QUOTA_EXCEEDED`/usage API (80 %/100 %) |
| Accessibility | WCAG 2.2 AA (axe in CI); bulk-select lists are keyboard operable; calendar views have a list alternative; punch button announces the result via `aria-live` |
| i18n | all new strings as keys in `en` and `hi`; dates in tenant format; letters/templates authored per locale [BP] §6.7 |
| Loading / empty / error | R0 `QueryBoundary`; dashboard sections render independently (`UNAVAILABLE` sections show a retry) |
| Performance | route-level splitting; ESS bundle separated from admin bundle; inbox list virtualised beyond 50 rows; targets follow §14 SLOs (server) — no client benchmark invented |
| Security | CSP `default-src 'self'`; announcement and letter HTML rendered from server-sanitised content inside a sandboxed iframe (`sandbox=""`, no scripts) `[LLD-DECISION]`; `Referrer-Policy: no-referrer` on `/l/:token`; the token is removed from the URL (history.replaceState) after resolution |

**PWA (ES-12)** `[LLD-DECISION]` (Blueprint names the PWA but not its tooling): Web App Manifest (name, icons, `display: standalone`, `start_url: /`), service worker generated with Workbox via the Vite PWA plugin: precaches the app shell and static assets only; **no API responses are cached** (all `/api/*` requests network-only; authenticated responses carry `Cache-Control: no-store`); an offline page explains that actions need connectivity — offline punching is AT-12 (R2a) / native mobile R3. Web Push: subscription via R0 API-043; push payload = `{titleKey, itemRef}` only; clicking opens `/inbox` or the item. Update flow: new service worker waits, "refresh to update" prompt; kill-switch: the shell calls `/api/v1/me` on start and on focus, so RESTRICTED/LOCKED states apply to the PWA path (re-verified at R1 exit, CONF-R0-10).

### Mobile

`N/A — R1`. Native mobile (React Native, encrypted SQLite queue, offline punch sync, device attestation, clock-skew handling) is R3; the punch table already carries the Blueprint columns for it (§6.2.3).

## 12.2 Payroll & Financial Precision

Payroll: `N/A — R2a` (no payroll tables, runs, rule sets, statutory values, arrears, loans, FnF or payslips in R1). R1 provides only the R2a inputs: leave ledger (`NUMERIC(10,4)`, `effective_date`, `is_paid` type flag), `attendance_days`, `attendance_punches.effective_period`, and `ArrearsRoutingPort`.

**Billing money (R1)** [BP] §1.3, §4:

| Item | Design |
|---|---|
| Representation | `NUMERIC(15,4)` line values, `NUMERIC(20,4)` totals; decimal.js (precision 20) in services; `MoneyString` on the wire, in events and in job payloads. Bigint minor units are **not** used (CONF-R0-02 supersedes the master-prompt bullet) |
| Currency | `INR` only (ISO 4217); non-INR is BL-10 (R3) |
| Line amount | `amount = quantity × unit_price` (quantity = period max billable count from snapshots [BP] §4.2, or 1 for one-time lines), computed at 4 dp, ROUND_HALF_UP |
| Proration (upgrade, [BP] §4.3) | `credit_old = old_unit_price × qty × remaining_days / period_days`; `charge_new = new_unit_price × qty × remaining_days / period_days`; prorated line = `charge_new − credit_old` (≥ 0 because upgrades only) — Decimal at 20 digits, then ROUND_HALF_UP to 4 dp; `remaining_days` counts calendar days from the change date to period end, `period_days` = days in the current period (calendar basis, `[LLD-DECISION]`) |
| Minimum commitment | when a plan has `min_monthly_commitment` and Σ subscription lines < minimum → `MIN_COMMITMENT` line for the difference [BP] §4.1 |
| GST | per line: intra-state (place of supply = supplier state) → CGST and SGST at the configured rates; inter-state → IGST [BP] §4.7; rates from `control.billing_tax_rates` effective on the issue date (OPEN-R1-04 values, none seeded); tax per line rounded to 2 dp ROUND_HALF_UP for the payable/display amount and stored with `rounding_rule = 'GST-LINE-HALFUP-2'` `[ASSUMPTION — to be confirmed by the tax advisor under OPEN-R1-04]`; invoice totals = Σ rounded line values |
| Serialization | `MoneyString` regex (R0 `common.ts`); PDFs format with `en-IN` grouping |
| Ledger | `control.receivables_ledger` append-only; balance per tenant = Σ entries; every invoice, payment, allocation and adjustment writes exactly one entry with a unique `entry_key` (`inv:{invoiceId}`, `pay:{paymentId}`, `alloc:{paymentId}:{invoiceId}`, `adj:{requestId}`, `credit:{paymentId}`) |
| Reconciliation | JOB-008 daily: gateway subscriptions and payments vs internal rows; result items (DB-081), never auto-corrected; receivables vs invoices/payments consistency check (Σ ledger per invoice = total − paid) in the same job |
| Approvals | price publication two-person (DB CHECK); GST rate entry two-person; receivable adjustment two-person (DB-082); grace extension two-person (R0 approval request) |
| Locks / concurrency | §8.3 (billing advisory lock per tenant; invoice series row lock) |
| Rule versions | `billable_rule_version = 'BILLABLE-1'` on snapshots and invoices [BP] §4.2; tax rate ids stamped on invoices (`tax_rate_ids`) |
| Statutory values | none invented: GST rates, SAC codes, supplier GSTIN, e-invoice threshold (R2a) are configuration from OPEN-R1-04 |

**Leave quantity precision:** `NUMERIC(10,4)` / `DecimalString`; accrual proration with decimal.js precision 20, ROUND_HALF_UP to 4 dp at posting; display rounding (e.g. to 0.5 day) is presentation only, never posted [BP] §1.3.

## 12.3 AI / LLM / RAG

`N/A — R1`. No AI feature is in R1 scope (AI-* features are R3/R5; Gate 11 applies from those releases). R1 constraint for later releases: inbox summaries, ticket text and letters are never sent to an LLM by R1 code; the `ai` queue class is unused.

---

# 13. Security, Authorization, Classification & Audit

## 13.1 RBAC/ABAC

Model unchanged (R0 §5.4.3): `Action × Role × Scope × Class × Step-Up`; scopes `TENANT`, `LEGAL_ENTITY`, `ORG_UNIT`, `LOCATION`, `COST_CENTRE`, `SELF`, `REPORTS` — **no new scope value** (frozen). R1 fills `REPORTS` through `ReportingLinePort`. **No new system role** is added (R0 system-role list frozen): R1 permissions are granted to the existing roles below; tenants create custom roles (e.g. "Helpdesk agent", "Billing manager") from the catalog (R0 custom-role mechanism). New permission keys are additive `ref.permissions` rows (`since_release = 'R1'`).

R1 permission catalog (scopes: T, E, U, L, S = SELF, R = REPORTS):

| Permission | Class max | Step-up | Scopes | TENANT_ADMIN | HR_ADMIN | HR_VIEWER | MANAGER | EMPLOYEE | AUDITOR | WORKFLOW_DESIGNER |
|---|---|---|---|---|---|---|---|---|---|---|
| core_hr.employee.read | C | no | T,E,U,L,R | ✓ | ✓ | ✓ | ✓ (R) | — | ✓ | — |
| core_hr.employee.write | C | no | T,E,U,L | ✓ | ✓ | — | — | — | — | — |
| core_hr.employee.exit | C | yes | T,E,U,L | ✓ | ✓ | — | — | — | — | — |
| core_hr.pii.reveal | B | yes | T,E,U,L,S | — | ✓ | — | — | ✓ (S) | — | — |
| core_hr.directory.read | C | no | T | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| core_hr.org_chart.read | C | no | T,E,U | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| core_hr.team.read | C | no | R,U | ✓ (U) | ✓ (U) | — | ✓ (R) | — | — | — |
| core_hr.onboarding.read / .write | C | no | T,E,U,L,R | ✓ / ✓ | ✓ / ✓ | ✓ / — | ✓ (R) / — | — | — | — |
| core_hr.probation.read / .write | B | no | T,E,U,R | ✓ / ✓ | ✓ / ✓ | — | ✓ (R) / ✓ (R, recommendation only) | — | — | — |
| core_hr.data_change.read | B | no | T,E,U | ✓ | ✓ | — | — | — | — | — |
| leave.type.write / leave.policy.write | C | no | T | ✓ | ✓ | — | — | — | — | — |
| leave.policy.read | C | no | T | ✓ | ✓ | ✓ | ✓ | ✓ (own applicable policy) | ✓ | — |
| leave.policy.publish | C | yes | T | ✓ | ✓ | — | — | — | — | — |
| leave.balance.read / leave.ledger.read | B | no | T,E,U,L,R,S | ✓ | ✓ | ✓ | ✓ (R) | ✓ (S) | ✓ | — |
| leave.adjustment.write | B | yes | T,E,U,L | — | ✓ | — | — | — | — | — |
| leave.request.read | B | no | T,E,U,L,R,S | ✓ | ✓ | ✓ | ✓ (R) | ✓ (S) | ✓ | — |
| leave.request.write_on_behalf | B | no | T,E,U,L | — | ✓ | — | — | — | — | — |
| leave.request.rollback | B | yes | T,E,U,L | — | ✓ | — | — | — | — | — |
| leave.calendar.read | C | no | T,E,U,R | ✓ | ✓ | ✓ | ✓ (R) | — | — | — |
| leave.accrual.run | C | no | T | ✓ | ✓ | — | — | — | — | — |
| attendance.punch.create | A | no | S | — | — | — | — | ✓ (S) | — | — |
| attendance.punch.read | A | no | T,E,U,L,R,S | — | ✓ | — | ✓ (R) | ✓ (S) | ✓ | — |
| attendance.monthly.read | B | no | T,E,U,L,R,S | ✓ | ✓ | ✓ | ✓ (R) | ✓ (S) | ✓ | — |
| attendance.calendar.write / .publish | C | no / yes | T,E | ✓ | ✓ | — | — | — | — | — |
| tickets.queue.manage / tickets.category.write | C | no | T | ✓ | ✓ | — | — | — | — | ✓ (category only) |
| tickets.ticket.read | A | no | T,E,U,L | ✓ | ✓ | ✓ | — | — | ✓ | — |
| tickets.ticket.work | A | no | T,E,U,L | — | ✓ | — | — | — | — | — |
| tickets.ticket.create_on_behalf | A | no | T,E,U,L | — | ✓ | — | — | — | — | — |
| tickets.case.manage | A | yes | T,E,U | — | ✓ | — | — | — | — | — |
| policy.policy.write / .publish | C | no / yes | T | ✓ | ✓ | — | — | — | — | — |
| policy.ack.read / policy.ack.waive | C | no | T,E,U,L | ✓ / — | ✓ / ✓ | ✓ / — | — | — | ✓ / — | — |
| hr_documents.template.write | C | no | T | ✓ | ✓ | — | — | — | — | — |
| hr_documents.letter.generate / .issue | A | no | T,E,U,L | — | ✓ | — | — | — | — | — |
| hr_documents.document.read / .write | A | no | T,E,U,L | — | ✓ | — | — | — | — | — |
| comms.announcement.write / .publish | C | no | T,E,L | ✓ | ✓ | — | — | — | — | — |
| data_io.import.run | A | no | T | ✓ | ✓ | — | — | — | — | — |
| data_io.export.run / data_io.report.read | B | no | T,E,U,L | ✓ | ✓ | ✓ | — | — | ✓ | — |
| integrations.api_key.manage | C | yes | T | ✓ | — | — | — | — | — | — |
| integrations.webhook.manage | C | no | T | ✓ | — | — | — | — | — | — |
| billing.account.manage / billing.subscription.manage | C | no / yes | T | ✓ | — | — | — | — | — | — |
| billing.invoice.read | C | no | T | ✓ | — | — | — | — | ✓ | — |

Implicit self-service (every ACTIVE user, scope SELF): own profile, own leave requests (create/withdraw/cancel), own punches (`attendance.punch.create` is listed because it is entitlement-gated), own requests, tickets via catalog, acknowledgments, own documents, out-of-office, notification preferences, own inbox.

**Field access:** R0 field policy; R1 class-A/B DTO fields listed in §7.2. Identifiers (PAN, bank, Aadhaar, address) are masked everywhere and unmasked only through API-006 with `core_hr.pii.reveal` + `data.class_{a,b}.read` + step-up + purpose (sensitive-read audit).

**SoD:** runtime guards in §11.1; `ref.sod_rules` seeds unchanged (no new pairs `[LLD-DECISION]` — R1 conflicts are self-action rules, not permission pairs).

**Entitlement mapping (provisional, OPEN-R1-02):** CORE_HR → `core_hr.*`, `tickets.*`, `policy.*`, `hr_documents.*`, `comms.*`, `data_io.report.read` for core reports; LEAVE → `leave.*`; ATTENDANCE → `attendance.*`; no module code → inbox, integrations, imports/exports framework, billing, notification preferences. The FREE plan includes CORE_HR, LEAVE, ATTENDANCE (provisional) [BP] §4.1.

**Delegation:** approval tasks only (R0). **API keys:** permissions ⊆ creator's, re-checked per request, excluded families (§5.4.11). **Break-glass:** none (PA-16, R2b); platform operators still have no tenant-data access — billing console reads control-plane tables only.

## 13.2 Data Classification

| Element | Class | Storage | Encryption/KMS | Rotation | Access | Retention | Deletion | Logging | Analytics | Cache | AI | External Transfer |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PAN, UAN, bank account/IFSC, date of birth (`person_pii`) | B | PostgreSQL | ESDK KEK-B; blind index HMAC-B (PAN, UAN, bank account); last4 | KMS annual; HMAC versioned | `data.class_b.read` + reveal (step-up) | `payroll` B 8 y seed (identifiers needed for statutory records) | KEK-B shred at PURGED (R2b) | never (masking logger) | no | no | no | no (R2a payroll files later) |
| Aadhaar, passport (`person_pii`) | A | PostgreSQL | ESDK KEK-A; Aadhaar last4 only [BP] §1.9 | as above | `data.class_a.read` + reveal | `identity_kyc` A seed | KEK-A shred at offboarding + 30 d (R2b) | never | no | no | no | no |
| Personal email, phone, address, emergency contact | A | PostgreSQL | ESDK KEK-A | as above | `data.class_a.read` or self | `profile_contact` A seed | KEK-A shred | never | no | no | no | email/push providers get rendered notifications only |
| Employee master, employment records, org placement, job title | C | PostgreSQL | storage-level only | — | `core_hr.employee.read` (scope) | employment duration + dependent B retention | with tenant (R2b) | ids only | replica / reports | directory attributes, reports | no | outbound webhooks (ids + C facts) |
| Display name (directory tokens) | A (tokens are HMAC-A) | PostgreSQL | HMAC-A blind indexes | with HMAC key versions | system | with projection | rebuilt / shredded with KEK-A | never | no | no | no | no |
| Leave request reason, leave attachments | A | PostgreSQL / object | KEK-A | — | requester, approver chain, HR (`data.class_a.read`) | `derived_attendance_leave` | R2b | never | no | no | no | no |
| Leave ledger, balances, requests (dates, quantities) | B | PostgreSQL (partitioned ledger) | storage-level; values not field-encrypted (IDs + quantities) | — | leave permissions | `derived_attendance_leave` B 8 y seed | R2b | ids only | replica reports (balances) | no | no | webhooks: request ids + decision only |
| Attendance punches | A | PostgreSQL (partitioned) | storage-level in R1 (no location/device captured); field encryption of `geo_point` decided in R2a (RK-15) | — | `attendance.punch.read` (sensitive-read audit for others' punches) | `attendance_punches` A 3 y seed | physical deletion at offboarding (R2b, RK-15) | never | no (days only) | no | no | no |
| Attendance days | B | PostgreSQL | storage-level | — | `attendance.monthly.read` | `derived_attendance_leave` B | R2b | ids only | reports | no | no | no |
| Ticket subject / description / answers / comments / attachments | A | PostgreSQL / object | KEK-A | — | requester, queue agents, case members (confidential) | `operational_tickets` A 3 y after closure seed | R2b | never | counts only | no | no | no (confidential never in webhooks) |
| Probation comment | B | PostgreSQL | KEK-B | — | HR, manager (R) | `workflow_history` B | R2b | never | no | no | no | no |
| Data change proposed values, proofs | per field (A/B) | PostgreSQL / object | field's class KEK | — | approvers with class permission | per field record type | cleared on reject/withdraw; R2b | never | no | no | no | no |
| Letters, employee documents (+ titles) | A | object / PostgreSQL | KEK-A | — | employee (issued/visible), HR | `personal_documents` A seed | R2b | never | no | no | no | e-sign vendor (optional, OPEN-R0-03) gets the letter when ESIGN is used |
| Policy documents, acknowledgments | B | object / PostgreSQL | KEK-B (object); ack IP KEK-B | — | employees in audience; HR reports | `policy_documents` / `workflow_history` B | R2b | ids only | ack reports | no | no | no |
| Announcements | C | PostgreSQL | — | — | audience | 2 y `[ASSUMPTION]` | R2b | ids only | no | no | no | email/push providers (rendered) |
| Inbox / request-index summaries | C | PostgreSQL | — | — | assignee / requester | 90 d after close | JOB cleanup | ids | no | counts only | no | no |
| Import files, row reports, export CSVs | A | object | KEK-A | — | importer / requester | `import_records` (export download 72 h) | expiry deletion | row numbers + codes only | no | no | no | no |
| API key / deep-link secrets | C (credential) | control (SHA-256 only) | hash of 256-bit secret | rotate (API keys) / single use (links) | system | until revoked/expired + audit | revoke | prefix only | no | no | no | shown once to the creator / sent in notification link |
| Webhook signing secrets | C (credential) | secret store | secret store encryption | on demand (API-080), ≤ 90 days recommended [BP] §5.5 | delivery worker | until subscription deleted | secret store delete | never | no | no | no | subscriber holds a copy |
| Billing account contacts and address | C | control | ESDK Class C platform key | KMS annual | tenant admin, Super-Admin | `billing` C 8 y | with billing retention | masked | no | no | no | Razorpay (customer object), PDF to tenant |
| Invoices, payments, receivables, snapshots | C | control + platform billing bucket | storage-level; PDFs Class C | — | tenant billing permissions, operators | `billing` C 8 y seed | after retention | ids + amounts (no contacts) | billing console | plan cache only | no | gateway (charges), tax filings (R2a) |
| Gateway events | C | control | storage-level; card/bank numbers never stored | — | operators | `billing` C 8 y | — | event ids | no | no | no | — |
| Signup data (legal name, entity ref, admin email, IP/domain/instrument hashes) | C | control | email ESDK Class C; others salted hashes | — | Super-Admin reviewers | 1 y after terminal `[ASSUMPTION]`; email cleared 30 d after COMPLETED | JOB-025 | hashes only | counts | rate counters (hashes) | no | entity verification vendor (OPEN-R1-05) when chosen |

## 13.3 Threat Model

`LLD-R1-SEC-NNN` (new family). Residual risk: L / M / H after controls.

| ID | Threat | Asset | Trust boundary | Attack path | Control | Detection | Response | Residual |
|---|---|---|---|---|---|---|---|---|
| LLD-R1-SEC-001 | Tenant escape via new tables / projections | all tenant data | api/worker ↔ DB | missing RLS on a new table or partition child; projector writing with wrong tenant | R0 template on all 56 tables + defaults; partition pipeline adds RLS; envelope tenant = event tenant check; Gate 1 incl. children | Gate 1 CI, `rls_violation_total`, TEST-075 | block release; incident | L |
| LLD-R1-SEC-002 | Privilege escalation through REPORTS scope | team data | authz | forged manager change; stale reports cache | manager change needs `core_hr.employee.write` in both scopes + audit; cache version bump on EVT-004; cycle/depth checks | audit `core_hr.employment.change` review; TEST-055/056 | revert record (CORRECTION) | L |
| LLD-R1-SEC-003 | Privilege escalation via API keys | tenant data | public API | key with permissions beyond creator; creator demoted | permissions ⊆ creator's, re-checked per request; excluded families; expiry ≤ 1 y; step-up to create | `last_used_at`, anomaly alert on volume | revoke key | L |
| LLD-R1-SEC-004 | Deep-link abuse (forwarded email, phishing, replay) | approvals | email/push ↔ api | attacker obtains link; replays; brute force | 256-bit secret, single use, 24 h, one item + one action, bound user, step-up for high-risk actions [BP] §6.3; uniform invalid response; AUTH-tier IP rate limit; links never logged | `deeplink.execute{result}` spikes | void outstanding tokens for the user | M (a forwarded non-high-risk link can be used once by the recipient — accepted by the Blueprint design) |
| LLD-R1-SEC-005 | CSRF | state changes | browser | cross-site POST | R0: bearer token in memory (not cookie) for APIs; refresh cookie SameSite=Strict + double submit; deep-link execute requires POST with the token in body/path, no cookie auth | — | — | L |
| LLD-R1-SEC-006 | Stored XSS via announcements, letters, policy summaries, ticket text, custom fields | user sessions | browser | malicious HTML/Markdown | server-side sanitiser (allowlist), Markdown subset, letters/announcements rendered in sandboxed iframes, React escaping elsewhere, CSP + Trusted Types | CSP violation reports | remove content, audit author | L |
| LLD-R1-SEC-007 | SSRF via webhook URLs | internal network, cloud metadata | worker → internet | private IP, DNS rebinding, redirects | ADR-003 egress controls (§11.5): resolve-and-pin, private ranges blocked, no redirects, egress proxy, network ACL | proxy deny logs | disable subscription | L |
| LLD-R1-SEC-008 | SQL injection via search / filters / report params | database | api | crafted query strings | Prisma parameterised queries; tsquery built with `plainto_tsquery`/`websearch_to_tsquery`; filters/sorts allowlisted per route; no dynamic SQL from input (raw SQL only with bound parameters) | SAST rule; Gate 1 | fix | L |
| LLD-R1-SEC-009 | Command / template injection in PDF rendering | doc-worker | doc-worker | Mustache helpers, HTML with scripts/remote resources | logic-less Mustache, no helpers; headless renderer with JavaScript disabled and network disabled (only embedded assets) `[LLD-DECISION]`; doc-worker sandbox, no secrets beyond its role | renderer errors | quarantine template | L |
| LLD-R1-SEC-010 | Malicious files (uploads, imports) | storage, admins' machines | upload pipeline | malware, polyglots, CSV formula injection, zip bombs (XLSX) | R0 ClamAV + magic bytes + size; XLSX parser with entry-count/size limits; formula neutralisation on export; imports processed server-side only | `storage.document.rejected` INFECTED alert | delete object, notify | L |
| LLD-R1-SEC-011 | Gateway webhook forgery / replay | billing state, tenant status | internet → api | forged "payment captured"; replayed events | signature first; unique event id; ordering markers; reconciliation; payment restores ACTIVE only after allocation | reconciliation items, signature failure metric | ignore + alert | L |
| LLD-R1-SEC-012 | Credential leakage (API keys, deep links, webhook secrets, gateway keys) | integrations, billing | logs, URLs, DB dumps | secrets in logs/URLs/DB | hashes only in DB; secrets in secret store; path redaction for `/l/*`; masking logger patterns for `ems_live_` keys; shown once | secret detection in CI; log scanning | rotate / revoke | L |
| LLD-R1-SEC-013 | Rate abuse (signup, punches, quote, directory scraping, exports) | availability, PII | public / api | automation | signup limits (fail closed) + challenge; per-user limits on punch/quote; directory page ≤ 50 and `q` ≥ 3 chars; export capability + quotas + fair share | rate-limit metrics | block IP / suspend key | M (directory scraping by an authenticated employee is bounded but possible — accepted, directory is visible to employees by design) |
| LLD-R1-SEC-014 | Exfiltration via exports / reports / API keys | bulk PII | api → client | HR viewer exports all data | exports require scope + report permission + `DATA_EXPORT` capability; Class A/B columns masked unless clearance; sensitive-read audit at download; 72 h TTL | export volume alert per user `[ASSUMPTION]` | revoke role, review audit | M |
| LLD-R1-SEC-015 | Confidential case leakage | HR helpdesk cases | tickets module | via list, inbox, notifications, webhooks, exports, events | membership predicate in the repository for every path; events without category; email bodies without subject; no webhooks; reports count only | TEST-058/059; audit of every confidential read | incident | L |
| LLD-R1-SEC-016 | Free-tier abuse (multiple tenants per entity) | revenue | public signup | many signups with variants of one entity | `free_tier_claims` PK on normalised entity ref; verification port; rate limits per IP/domain/instrument [BP] §2.5 | duplicate-claim metric | reject; flag tenants | M (until OPEN-R1-05 automates verification, manual review is the gate) |
| LLD-R1-SEC-017 | Billing fraud / tampering by operators | invoices, receivables | console | single operator edits amounts | issued invoices immutable (trigger); adjustments, price and tax publication two-person; platform audit chain | platform audit review | revert via adjustment | L (production two-person flows need OPEN-R0-07) |
| LLD-R1-SEC-018 | Leave ledger tampering | balances | DB | direct UPDATE/DELETE | REVOKE + trigger `EMS_LEDGER_IMMUTABLE` (alert); adjustments audited and SoD-guarded | ledger immutability alert; JOB-003 verification | investigate | L |
| LLD-R1-SEC-019 | Prompt injection | — | — | — | `N/A — R1` has no LLM path | — | — | — |

## 13.4 Audit

R0 audit model unchanged (`AuditFacade.record` in the caller's TenantTx → chained `audit_events`; platform audit for console actions; keyed `before_hash`/`after_hash`, never payloads; sensitive-read audit; WORM export) [BP] §1.4. R1 audit content:

| Field | R1 source |
|---|---|
| Actor | user id; `SYSTEM` (jobs, auto-approve); `apikey:{id}` (API keys, `actor_type = SYSTEM`); deep-link actions record the bound user with `reason = 'via:deep_link'`; platform operators in the platform chain |
| Tenant | `tenant_id` of the TenantTx (control-plane billing actions: platform audit with `tenant_id` target + a tenant audit row when the tenant has key material, R0 rule) |
| Action | `{module}.{resource}.{action}`, e.g. `core_hr.employee.hire`, `core_hr.employment.change`, `core_hr.pii.reveal`, `leave.request.submit|approve|reject|return|cancel|rollback`, `leave.ledger.adjust`, `leave.policy.publish`, `attendance.punch.create`, `attendance.calendar.publish`, `tickets.ticket.create|transition|assign`, `tickets.case.read|members_change`, `policy.version.publish`, `policy.ack.record|waive`, `hr_documents.letter.generate|issue`, `data_io.import.apply|rollback`, `data_io.export.download`, `integrations.api_key.create|revoke`, `integrations.webhook.change`, `inbox.deep_link.issue|execute`, `billing.subscription.change`, `billing.invoice.issue`, `billing.payment.record`, `billing.adjustment.decide`, `billing.signup.decide` |
| Entity / entity id | `resource_type` / `resource_id` |
| Before / after | keyed hashes (AUDIT-B) of the canonical state; values stay in the owning tables |
| Timestamp / correlation / source | `at`, `correlation_id`, `source_channel` (WEB, API, WORKER, WEBHOOK, CONSOLE) |
| IP / device | `client_ip_enc` (KEK-B), `user_agent_sha256` |
| Reason | mandatory for exits, rollbacks, adjustments, waivers, PII reveal (purpose), grace extensions, case membership changes |

Sensitive reads audited (`sensitive_read = true`, field names only): PII reveal (API-006), unmasked class A/B DTO fields, confidential ticket reads, other users' punches, HR reading employee documents, export downloads, report pages with unmasked columns. Immutability, hash chain, retention (`tenant_audit_chain` B 8 y seed), access (`audit.event.read`, step-up) and querying (R0 API-045) are R0. Redaction: audit rows contain no Class A/B values, so no redaction is needed. Erasure strategy: audit and ledgers reference ids only; personal identifiers live in `person_pii` / encrypted columns that are crypto-shredded (R2b) — the chain stays verifiable after erasure.

---

# 14. Observability, Performance, Resilience, DR & Deployment

## 14.1 Observability

R0 conventions apply (R0 §14.1): OTel traces/metrics/logs tagged `tenant_id`, `request_id`, `actor_id` (opaque); PII-masking logger with build-failing leak test; telemetry in India [BP] §11.4, §11.5. R1 adds masking patterns for API-key prefixes (`ems_live_…`), deep-link paths (`/l/*`, `/api/v1/deep-links/*` → redacted), GSTIN only where it identifies a person (proprietorships) — GSTIN is otherwise business data and is logged only as an id reference `[LLD-DECISION]`.

**SLIs / SLOs** — Blueprint values [BP] §11.5 relevant to R1, separated from assumptions:

| SLI | SLO | Source | R1 measurement |
|---|---|---|---|
| API availability (monthly) | ≥ 99.9 % | [BP] | R0 |
| Read latency p95 / write latency p95 | ≤ 300 ms / ≤ 500 ms | [BP] | per route, R1 routes included |
| Action inbox (40 items) p95 | ≤ 300 ms | [BP] §11.5, §8.3 R1 exit | `inbox.list.ms` on API-042 with ≥ 40 open items (TEST-079) |
| Notification queue lag p95 | ≤ 60 s | [BP] | R0 metric, R1 templates included |
| Kill-switch propagation p99 | ≤ 5 s | [BP] | R0 probe + PWA path probe (CONF-R0-10) |
| Billing webhook processing p95 | ≤ 30 s | [BP] | `received_at` → `processed_at` of `gateway_events` |
| DLQ items older than 1 h | 0 (alert at first) | [BP] | R0, incl. `billing.dlq`, `imports.dlq`, `exports.dlq` |
| Leave submit p95 | write SLO (≤ 500 ms) | [BP] (write latency) | `leave.submit.ms` |
| Punch p95 | write SLO | [BP] | `attendance.punch.ms` |
| Inbox projection freshness p95 (task created → inbox row) | ≤ 5 s | `[ASSUMPTION]` internal objective, not a Blueprint SLO | `inbox.projection.lag` |
| Billable snapshot completion | all tenants done by 00:30 IST | `[ASSUMPTION]` internal objective | JOB-005 completion metric |
| Directory search p95 | trigger at > 400 ms (capacity signal, not an SLO) | [BP] §11.7 | `directory.search.ms` |
| Report query p95 | trigger at > 5 s (move to warehouse) | [BP] §11.7 | `report.ms{key}` |

**Metrics (R1 additions):** `leave_ledger_posts_total{kind}`, `leave_balance_drift_total` (JOB-003; must be 0), `leave_accrual_run_seconds`, `attendance_punch_total{result}`, `attendance_day_derive_lag_seconds`, `inbox_projection_lag_seconds`, `inbox_bulk_items_total{result}`, `deeplink_resolve_total{result}`, `deeplink_execute_total{result}`, `tickets_sla_breached_total`, `import_rows_total{status}`, `export_rows_total`, `webhook_delivery_total{result}`, `webhook_subscriptions_disabled_total`, `billing_gateway_events_total{type,status}`, `billing_gateway_processing_seconds`, `billing_reconciliation_items_open`, `billing_invoices_issued_total`, `billing_snapshot_tenants_pending`, `billing_dunning_cases{stage}`, `signup_requests_total{status}`, `signup_rate_limited_total{dim}`, `fairshare_queue_depth{class}`, `fairshare_wait_seconds{class}`, `partition_runway_months{table}`.

**Dashboards (R1):** Leave (posts, drift, accrual runs, approval latency); Attendance (punches, derivation lag); Inbox (list latency vs SLO, projection lag, bulk results, deep links); Helpdesk (open by queue, SLA breaches); Data I/O (imports, exports, fair-share waits); Integrations (deliveries, disabled subscriptions, egress denials); Billing (gateway events, processing p95, reconciliation, invoices, dunning stages, snapshots); Signup (funnel, rate limits, review queue); Tenant health (PA-11, from DB-072).

**Alerts (R1 additions):** inbox p95 burn; billing webhook processing p95 > 30 s; `billing.dlq` first item; reconciliation items open > 0 for > 24 h; billable snapshot not complete by 00:30 IST; `leave_balance_drift_total > 0`; `EMS_LEDGER_IMMUTABLE` / `EMS_INVOICE_IMMUTABLE` raised; partition runway < 3 months for R1 partitioned tables or DEFAULT partition non-empty; `DOMAIN_PERIOD_ROUTING_UNAVAILABLE` raised (must never happen in R1); webhook egress denials spike; signup rejections spike; tax configuration missing when a renewal is due (`DOMAIN_BILLING_TAX_CONFIG_MISSING` in JOB-006).

**Tenant-safe diagnostics (PA-11):** health snapshots hold counts only; the console shows tenant id, slug and counts — never tenant business data (R0 platform rule).

## 14.2 Performance

| Area | Expectation / mechanism |
|---|---|
| Inbox list | one partial-index keyset query + one batched name decrypt + queue query (§5.4.4); query-count assertion ≤ 3 statements in TEST-079 |
| Leave submit | ≤ 8 statements in one TenantTx (locks, policy/balance read, insert request, registry + ledger insert, balance update, outbox, audit); policy and holiday data from cache |
| Balance views | read `leave_balances` (no ledger aggregation on the read path) |
| Team calendar | `leave_requests_calendar_idx` + employee-id set from `ReportingLinePort` (≤ 1 000 ids per call `[ASSUMPTION]`, else paged by org unit) |
| Directory | GIN with tenant-leading keys; page ≤ 50; decrypt ≤ 50 names via DEK cache |
| Attendance monthly view | `attendance_days` PK range (≤ 31 rows per employee) |
| Partition pruning | ledger and punch queries always carry a date range (`posted_on` / `shift_date`); APIs enforce range limits (ledger ≤ 3 y, punches ≤ 62 days) |
| Async boundaries | everything > 50 ms CPU runs in workers [BP] §1.7: accrual, derivation, imports, exports, PDFs, fan-out, reconciliation |
| Worker scaling | autoscale on CPU and queue depth [BP] §5.2; per-tenant caps and fair share for imports/exports (PA-30) |
| Benchmarks | none invented; load profile and capacity budget come from OPEN-R1-06 and are recorded in `tools/feature-matrix/capacity-budget.yml` [BP] §12.2 rule 7 |

## 14.3 Resilience Matrix

R0 matrix (R0 §14.3) applies to all R1 paths. R1-specific rows:

| Failure | Detect | Retry | Fail Fast | Fallback | DLQ | Manual Intervention | Recovery |
|---|---|---|---|---|---|---|---|
| PostgreSQL primary down during leave/punch | connection errors | client retry once | 503; nothing half-posted (single TenantTx) | — | jobs retry | if failover > RTO | Multi-AZ failover; idempotency keys make client retries safe |
| redis-cache down | errors | reconnect | — | inbox counts via COUNT query; holiday/policy caches bypass to DB | — | — | auto |
| redis-control down | errors | reconnect | **signup refused** (rate limits fail closed); control idempotency unavailable → billing console writes rejected (R0 rule) | tenant APIs unaffected except R0 status rules | — | restore | auto |
| redis-queue down | BullMQ errors | — | — | outbox keeps events; fair-share lists lost → JOB-024 DB sweep re-enqueues QUEUED imports/exports | — | — | relay drains backlog |
| Object storage down | adapter errors | SDK retry | uploads 503; letters/exports retry | — | documents/exports DLQ after 8 | provider incident | replay |
| Razorpay API down / slow | 5xx, timeouts (10 s) | std retry for charges; checkout returns 503 | `INTEGRATION_PROVIDER_UNAVAILABLE` | Rail 3 invoice offered to the tenant admin | billing.dlq | contact provider | reconciliation fills gaps |
| Razorpay webhooks delayed / lost | reconciliation diffs, missing expected events | provider redelivery | — | JOB-008 daily reconciliation creates items; operator resolves | — | resolve items | reconciliation |
| Egress proxy / subscriber down | connect errors, 5xx | R0 std, `Retry-After` | — | — | delivery FAILED; subscription DISABLED after threshold | tenant re-enables | redeliver API-081 |
| Email/push provider down | R0 | R0 | — | IN_APP still delivered; deep links simply not sent | R0 | R0 | R0 |
| Worker crash during accrual / import / snapshot | stalled jobs | BullMQ stalled recovery | — | run/batch rows resumable from cursor; idempotent keys prevent double posting | after 8 | — | auto |
| Duplicate events / double clicks | inbox, registries, idempotency keys | — | — | no-op replay | — | — | — |
| Partial failure in bulk action | per-item result | client may retry failed items only | — | other items unaffected | — | — | — |
| Timeout (TenantTx > 5 s) in accrual/import batch | Prisma timeout | batch retried with half size `[LLD-DECISION]` | — | — | after 8 | investigate | — |
| Network partition api ↔ control DB pool | errors | retry | billing APIs 503; tenant APIs continue | — | — | — | auto |
| Clock skew (client) | `skew_flag` | — | — | server time authoritative [BP] §6.2 | — | — | — |
| Doc-worker renderer failure | job errors | ≤ 8 attempts | — | letter FAILED, HR may retry | documents.dlq | fix template | re-request |
| Deployment rollback | canary SLO / errors | — | — | N-1 compatible (expand-only migrations, §6.4) | — | approve rollback | redeploy previous image; feature flags off |
| Partition missing (ledger/punch) | JOB-026 runway alert | — | — | DEFAULT partition accepts rows | — | create partitions, move rows from DEFAULT (runbook) | pipeline |

## 14.4 Disaster Recovery

RPO/RTO: **not set by this LLD.** Blueprint §11.3 targets remain PROPOSED (payroll/ledger 5 min / 1 h; general transactional 15 min / 4 h; control plane 5 min / 1 h; Class B objects near zero / 4 h; Class A + public 24 h / 8 h; reporting replica 1 h / 24 h) pending OPEN-R0-01. R1 classifies its data into those tiers: leave ledger → payroll/ledger tier; billing control tables → control-plane tier; employees, tickets, policies → general transactional; letters/documents → Class A objects; policy documents → Class B objects.

| Item | R1 design (on top of R0 §14.4) |
|---|---|
| Backups / PITR / cross-region | unchanged (R0): managed backups, PITR, snapshot copies to `ap-south-2`; PostGIS and btree_gin must be available at the same version in `ap-south-2` (ADR-004 assumption, verified in the DR drill) |
| Consistency after restore | (1) control plane first (R0); (2) **billing**: run JOB-008 reconciliation for the window since the restore point before any renewal or dunning job runs — gateway state is authoritative for payments that happened after the restore point (recorded as `MISSING_INTERNAL` items and posted by an operator); invoice number series validated against the last issued number in the restored data and in the gateway/PDF bucket (never reuse a number: series is advanced past the highest number seen) `[LLD-DECISION]`; (3) **leave**: JOB-003 verification rebuilds `leave_balances` from the ledger; (4) projections (`inbox_items`, `request_index`, `directory_entries`, `attendance_days`, `custom_field_values`) are rebuilt or re-derived from sources; (5) outbox rows unpublished since the restore point are re-published (consumers idempotent) |
| Partitions | restored with the database; the partition pipeline re-checks runway after restore |
| Verification | R0 drills (quarterly restore, twice-yearly regional failover [BP] §11.3) extended with: billing reconciliation clean, ledger drift = 0, invoice number continuity, PostGIS functional check |
| Runbooks (new) | RB-R1-01 billing post-restore reconciliation; RB-R1-02 leave balance rebuild; RB-R1-03 partition repair (move rows out of DEFAULT); RB-R1-04 gateway outage (switch tenants to Rail 3 invoices); RB-R1-05 webhook egress incident |

## 14.5 Environments / Deployment

| Item | R1 design (on top of R0 §14.5) |
|---|---|
| Deployables | unchanged: `api`, `worker` (queue groups `platform`, `notifications`, `imports`, `exports`, `billing` + scheduler leader), `doc-worker`, `web` (now also the PWA: manifest + service worker served with `Cache-Control: no-cache` for `sw.js`) |
| Mobile / ML worker | N/A (R3 / R5) |
| Environments | `local`: adds PostGIS-enabled PostgreSQL image, Razorpay mock server, egress proxy stub, MailHog-style email sink; `preview`: synthetic data, Razorpay **test mode** keys only; `dev`, `staging`: Razorpay test mode, fake supplier entity and fake tax rates clearly marked non-production (never real GST values outside prod); `prod`: live keys after OPEN-R1-04 configuration is approved |
| Secrets | managed secret store (OPEN-R0-03): Razorpay API key/secret, Razorpay webhook secret, outbound webhook signing secrets (per subscription), egress proxy credentials; rotation ≤ 90 days [BP] §5.5 with dual-secret overlap for webhook verification |
| Key rotation | R0 KMS/HMAC rotation; directory blind-index rebuild (JOB-022) on HMAC-A rotation |
| Feature flags (operational, with expiry) | `billing.checkout.enabled`, `billing.rail1.enabled`, `signup.public.enabled`, `integrations.webhooks.enabled`, `integrations.api_keys.enabled`, `inbox.deep_links.enabled`, `pwa.enabled`, `imports.kind.{employees,leave_balances,holiday_calendars}.enabled` — slice rollout and kill switches per feature; entitlements remain the commercial control |
| Canary / staged rollout | R0 canary; billing and signup are enabled per environment by flag after SLC-R1-12/13 exit; first paid tenants allow-listed (`billing.checkout.enabled` tenant override) before general availability `[LLD-DECISION]` |
| Automated rollback | R0 triggers plus: billing webhook processing p95 breach for 15 min, `leave_balance_drift_total > 0`, ledger immutability alert, `DOMAIN_PERIOD_ROUTING_UNAVAILABLE` |
| Migrations | 0101–0117 expand-only (§6.4); partition children created by migration and pipeline; `ext` extensions created before deploy of SLC-R1-07 code |
| Deploy freeze | R0 rule (CONF-R0-15); additionally no billing deploys during the 23:30–00:30 IST snapshot window `[LLD-DECISION]` |

---

> HISTORICAL CHECKPOINT CKPT-R1-P1 is retained above (end of Section 7) for traceability; superseded by CKPT-R1-P2.

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R1-P3

```text
CHECKPOINT

Checkpoint ID: CKPT-R1-P2
Current Release: R1 (DESIGN IN PROGRESS — NOT APPROVED, NOT FROZEN)
Completed Sections: 1–14
Pending Sections: 15–20
Pre-allocated IDs: unchanged from CKPT-R1-P1; specified in Part 2 — LLD-R1-EVT-001..033 (§9.1), LLD-R1-JOB-001..029 (§9.2);
  allocated in Part 2 — LLD-R1-SEC-001..019 (§13.3); runbooks RB-R1-01..05 (§14.4)
Part 2 additive items (recorded, not changes to Sections 1–7): upload purpose `leave.attachment` (§11.3) added to the R1
  ref.upload_purposes seed; additive R0 facade method `StorageFacade.storeGenerated` (server-generated letters/exports);
  kernel port `EgressClient`; config keys `core_hr.directory.show_work_email`; template key `inbox.daily_digest`
Frozen Decisions: none for R1 (R1 is not frozen). Consumed unchanged: FC-R0-v1.0 — no new scope, system role, queue class,
  actor type or capability value; R0 event schemas unchanged (consumer registrations additive)
Open Decisions: unchanged — CONFIG-HIERARCHY (PROVISIONAL); OPEN-R1-01..08; OPEN-R0-01, -02 (vendor), -03, -06, -07;
  OPEN-R2a-01, -02; LLD-R1-ADR-001..005 PROPOSED
Conflicts: none new
Next Exact Section: 15. Testing & CI/CD
```

---

# 15. Testing & CI/CD

## 15.1 Test Suite

Tooling is R0 (§15.1): Vitest (+ fast-check properties), Testcontainers (PostgreSQL 16 **with PostGIS and btree_gin**, PgBouncer, Redis ×3, MinIO, ClamAV, LocalStack KMS), Pact-style contract tests against OpenAPI / event JSON Schemas / webhook schemas, Playwright E2E, k6-style load tests, axe for accessibility. R1 adds a Razorpay mock (signed webhook generator + API stub) and an egress-proxy test double. Every test runs against at least two tenants.

| Test ID | Type | Covers | Pass criteria |
|---|---|---|---|
| LLD-R1-TEST-001 | API + unit | PA-08 preferences; `NotificationPreferencePort` | disabled non-critical channel → SUPPRESSED; critical BILLING/SECURITY ignore preferences |
| LLD-R1-TEST-002 | integration + security | API keys: create (secret once), SHA-256 only stored, permission ⊆ creator, re-check after creator demotion, expiry, revoke, excluded route families | demoted creator ⇒ key loses permission; excluded routes → 403; revoked → 401 |
| LLD-R1-TEST-003 | contract | outbound webhook payload + `EMS-Signature` scheme; schema per `ref.webhook_event_types` | signature verifies with documented algorithm; no Class A/B field in any schema |
| LLD-R1-TEST-004 | security + worker | SSRF: private/loopback/link-local/metadata/IPv6-mapped targets, DNS rebinding, redirects; retries; auto-disable after 8 failures/24 h | all blocked at save or send; DISABLED + EVT-027 emitted |
| LLD-R1-TEST-005 | integration | health snapshots (DB-072) and API-101 | counts only; no tenant business data in response |
| LLD-R1-TEST-006 | E2E | entitlement/quota console (PA-14) over R0 APIs + API-093 | change reflected in bitmap ≤ R0 SLA; usage numbers match DB |
| LLD-R1-TEST-007 | API | billing console + tenant billing APIs read only own tenant (`ctx.tenantId`) | tenant A cannot read B's invoices; no tenant-id parameter accepted |
| LLD-R1-TEST-008 | integration | signup flow → email verify → manual review → free-tier claim → provisioning → TL-01 | COMPLETED tenant, FREE subscription; uniform response for already-claimed entity |
| LLD-R1-TEST-009 | security | signup rate limits per IP/domain/instrument; redis-control down → signup refused | limits enforced; fail closed |
| LLD-R1-TEST-010 | integration | imports: dry run row report (no cell values), apply batches, re-apply no-op, rollback by batch (employees VOIDED / ROLLBACK_BLOCKED, balances compensating entries) | idempotent; report has codes + columns only |
| LLD-R1-TEST-011 | integration | exports on replica: scope trimming, masking, CSV formula neutralisation, TTL deletion, `DATA_EXPORT` capability; export object passes the R0 lifecycle (TEST-082) | masked unless clearance; `=cmd` prefixed `'` |
| LLD-R1-TEST-012 | integration | competitor template mapping (fixtures per OPEN-R1-08 decision; EMS-native template until then) | employees + balances migrate; exit criterion evidence |
| LLD-R1-TEST-013 | unit + E2E | i18n key coverage (en, hi), locale formats, fiscal-year cycle on legal entity, time zone per location for punch `shift_date` | CI key coverage 100 %; IST vs other tz boundaries correct |
| LLD-R1-TEST-014 | integration | fair-share dispatcher: two tenants flooding imports/exports; caps; Redis-queue loss recovery | round-robin service; cap never exceeded; DB sweep re-enqueues |
| LLD-R1-TEST-015 | integration | Rail 1 checkout with Razorpay mock; idempotent retry; mandate events; Rail 1 over-limit → Rail 3 | single subscription; fallback offered |
| LLD-R1-TEST-016 | unit (property) | plan change proration (decimal.js), upgrade immediate / downgrade at renewal | no float; Σ prorated lines exact; downgrade never mid-period |
| LLD-R1-TEST-017 | unit + integration | GST: intra-state CGST+SGST, inter-state IGST, rates by date, missing config fails closed, numbering per supplier/FY gap-free under concurrency | correct tax split; `DOMAIN_BILLING_TAX_CONFIG_MISSING` when unset; no duplicate/skipped numbers |
| LLD-R1-TEST-018 | integration | Rail 3 invoice, bank payment recording, partial and over-payment allocations, receivables ledger balance, duplicate bank reference | ledger Σ matches; 409 on duplicate |
| LLD-R1-TEST-019 | integration | dunning Rail 1 (T+1/T+3/T+5 → PAST_DUE → 7-day grace → RESTRICTED via TL-03/TL-05), Rail 3 date-driven stages | transitions at the right instants (clock-controlled) |
| LLD-R1-TEST-020 | integration | grace extension via R0 approval request (two-person, ≤ 2), payroll-in-flight deferral stub | third extension refused; deferral respected |
| LLD-R1-TEST-021 | integration | billable snapshot cross-plane: read TenantTx + control write keyed by envelope tenant; idempotent rerun; lock after invoice | `(tenant,date)` single row; locked rows unchanged |
| LLD-R1-TEST-022 | API | free-tier cap 25: hire/activation beyond cap → `QUOTA_EXCEEDED`; other writes allowed; nothing deleted | as stated [BP] §2.5 |
| LLD-R1-TEST-023 | security | Razorpay webhook: bad signature rejected before parsing; replay (same event id) no-op; stale event ignored; unknown tenant stored IGNORED_UNKNOWN | as stated |
| LLD-R1-TEST-024 | integration | daily reconciliation produces items for injected mismatches; never auto-corrects | items created; state unchanged |
| LLD-R1-TEST-025 | API | ESS dashboard partial results when one section times out | other sections OK; failed section `UNAVAILABLE` |
| LLD-R1-TEST-026 | API | profile self-update: permitted fields only; identifiers rejected (→ HR-22); field policy masking | 422 for identifiers; masking per class |
| LLD-R1-TEST-027 | integration | my documents: upload pipeline, owner authorisation, HR_ONLY visibility, soft delete | employee cannot see HR_ONLY; download audited for HR |
| LLD-R1-TEST-028 | integration | request index across leave/tickets/data changes; ordering; ticket comments timeline | items appear ≤ projection SLO; keyset stable |
| LLD-R1-TEST-029 | API | catalog audience filtering; create ticket from published form; form version pinned | invisible categories not listed; answers validated |
| LLD-R1-TEST-030 | integration | tasks and acknowledgments in inbox (onboarding tasks, ack requests) | items open/close with source |
| LLD-R1-TEST-031 | integration | announcements: audience evaluation, schedule, withdraw, fan-out dedupe, preferences, RESTRICTED suppression | each recipient once; suppression per capability |
| LLD-R1-TEST-032 | integration | inbox projector: create/complete/escalate/cancel, out-of-order and duplicate events | exactly one OPEN row per (ref, assignee); stale events ignored |
| LLD-R1-TEST-033 | API | bulk action 12 items with 1 withdrawn → 11 OK, 1 FAILED with reason; per-item idempotency on retry [BP] A3.2 | as stated; retry does not double-approve |
| LLD-R1-TEST-034 | integration | OOO window → `AvailabilityPort` unavailable → R0 fallback chain; with delegate → R0 delegation created/revoked | resolution trace shows OOO |
| LLD-R1-TEST-035 | security | deep links: single use, 24 h expiry, bound item/action/user, step-up for high-risk, uniform invalid response, no token in logs, orphan cleanup | second use → `AUTH_DEEP_LINK_INVALID`; log scan clean |
| LLD-R1-TEST-036 | E2E | PWA: install manifest, service worker caches shell only (no `/api/*`), push subscribe/receive, RESTRICTED banner via PWA path (CONF-R0-10 probe) | API responses never served from SW cache; kill-switch effective |
| LLD-R1-TEST-037 | API | team dashboard counts vs fixtures (REPORTS scope only) | non-reports excluded |
| LLD-R1-TEST-038 | E2E | leave approve / reject / return / delegate (MG-02) | ledger entries per §5.2.5; requester notified |
| LLD-R1-TEST-039 | integration | request approval via category workflow (MG-03) → NEW or REJECTED | state + inbox items consistent |
| LLD-R1-TEST-040 | API | team leave calendar range limits, no reason field, pending toggle | as stated |
| LLD-R1-TEST-041 | E2E | manager onboarding checklist progress (MG-07) | tasks visible to manager via REPORTS only |
| LLD-R1-TEST-042 | integration | hire / activate / exit / cancel exit / void; rehire new row; cross-entity = exit + rehire | invariants §5.4.1; unique active per person+entity |
| LLD-R1-TEST-043 | security + integration | directory search with blind-index tokens and prefixes; cross-tenant token never matches; no plaintext names stored; ABAC trimming | zero cross-tenant results; status filter honoured |
| LLD-R1-TEST-044 | integration | custom fields on employees/leave/tickets: validation, ≤ 50, `custom_field_values` synchronous projection, rebuild (JOB-021); filters read projection only | JSONB never filtered by user input |
| LLD-R1-TEST-045 | E2E | onboarding case from template on hire; DOCUMENT/POLICY_ACK/LETTER task preconditions; completion | case COMPLETED only when required tasks done |
| LLD-R1-TEST-046 | unit + integration | leave policy versions: Zod rules, EXCLUDE on periods, freeze after publish, assignment tie rule, **per-policy approval definition keys (R1-P3-PATCH-01)** with ≥ 2 policies published concurrently | multiple active policies each route through their own published graph |
| LLD-R1-TEST-047 | integration | balances/ledger views; HR adjustment with reason; SoD (no self-adjustment); JOB-003 drift detection and rebuild | drift alert on injected corruption; rebuild from ledger |
| LLD-R1-TEST-048 | integration | cancellation (before start / after start per policy), cancellation approval, HR rollback with REVERSAL | balances restored exactly (Law 4 example) |
| LLD-R1-TEST-049 | integration | timeout: ESCALATE vs AUTO_APPROVE per policy (R0 timers) | auto-approve only when policy allows |
| LLD-R1-TEST-050 | integration | effective-dated changes: future-dated, correction, overlap rejection, reporting cycle, depth limit | `DOMAIN_REPORTING_CYCLE` / `_DEPTH`; EXCLUDE holds |
| LLD-R1-TEST-051 | integration | letters: template sanitising, merge whitelist, render in doc-worker with JS/network disabled, Class A object, issue, failure retry ≤ 8; letter READY only after R0 scan (TEST-082) | object encrypted; no remote fetch possible |
| LLD-R1-TEST-052 | API | acknowledgment report counts by status/unit; waiver | counts match fixtures |
| LLD-R1-TEST-053 | integration | HR reports (headcount, joiners/leavers, leave balances) on replica with scope trimming; export CSV | rows only within scope |
| LLD-R1-TEST-054 | integration | probation: reminders at configured offsets, recommendation, approval → CONFIRMED/EXTENDED, letter request | statuses per §5.2.4 |
| LLD-R1-TEST-055 | integration | `ReportingLinePort` (managerOf, chain, direct reports as of date); R0 `REPORTS` scope evaluation | correct as of past/future dates |
| LLD-R1-TEST-056 | security | org chart masking for out-of-scope nodes; cache invalidation on EVT-004 | no names outside scope; authz version bump |
| LLD-R1-TEST-057 | integration + security | data change request: proof, approval with step-up, applied via `IdentityFacade.updatePersonPii` under the field's class, value never in audit/events/logs | Class A/B leak scan clean |
| LLD-R1-TEST-058 | security | confidential case: non-members get 404 on read/comment/list/export/report; inbox items for members only | zero leaks across all paths |
| LLD-R1-TEST-059 | security | confidential events/notifications/webhooks: no category/subject; webhooks excluded | as stated |
| LLD-R1-TEST-060 | database | ledger immutability: UPDATE/DELETE/TRUNCATE rejected (`EMS_LEDGER_IMMUTABLE`), REVOKE verified, registry idempotency | all rejected; alert raised |
| LLD-R1-TEST-061 | integration (property) | accrual: monthly, proration on join, caps, idempotent reruns, resumable cursor | Σ accruals exact (decimal); rerun posts nothing |
| LLD-R1-TEST-062 | integration | cycle close: carry-forward cap, lapse, expiry after N months | balances per rules |
| LLD-R1-TEST-063 | E2E | leave apply → approve end-to-end incl. quote, holidays, half days, sandwich rules [BP] A3.1 | quantity and ledger correct |
| LLD-R1-TEST-064 | concurrency | parallel submits for one account; parallel approve + withdraw; overlap EXCLUDE under race | no overdraw; one winner; `DOMAIN_LEAVE_OVERLAP` |
| LLD-R1-TEST-065 | integration | Law 5 hook: `PeriodStateFacade` stub returns `INPUT_FROZEN` → `ArrearsRoutingPort` invoked (R1 binding throws `DOMAIN_PERIOD_ROUTING_UNAVAILABLE`, alert) — no ledger post | branch exercised (RK-05) |
| LLD-R1-TEST-066 | integration | punch: dedupe by `client_event_id` (DUPLICATE 200), skew flag at 5 min [BP], `shift_date` per location tz, period check | duplicates never inserted twice |
| LLD-R1-TEST-067 | database | punches append-only + partition routing + DEFAULT partition alert + registry device uniqueness | as stated |
| LLD-R1-TEST-068 | integration | attendance-day derivation: idempotent recompute, leave/holiday/weekly-off precedence, late events | same inputs → same rows |
| LLD-R1-TEST-069 | integration | holiday calendars: draft-only edits (trigger), publish, revision with impact list, assignment per location/year, optional/restricted quotas under lock | quota never exceeded concurrently |
| LLD-R1-TEST-070 | E2E | ticket lifecycle incl. WAITING_ON_REQUESTER, reopen window, auto-close, SLA breach events | transitions per §5.2.7 |
| LLD-R1-TEST-071 | concurrency | ticket numbering under parallel creates; assignment CAS | unique gap-tolerant numbers; 412 on stale |
| LLD-R1-TEST-072 | API | categories and form versions: publish freeze, pinning, schema validation, ≤ 40 fields | published forms immutable |
| LLD-R1-TEST-073 | integration | policy versions: approval workflow, publish/retire, document hash | content frozen after DRAFT |
| LLD-R1-TEST-074 | integration | acknowledgment requests generated for audience and later hires; ack with hash; SUPERSEDED on new version | one request per (version, person) |
| LLD-R1-TEST-075 | isolation | tenant-isolation matrix (§15.2) over every new `app` table, partition child, projection, job and path | all DENY/zero rows |
| LLD-R1-TEST-076 | database | Gate 1 incl. `ext` exclusion by `pg_depend.deptype='e'`; no role `search_path` change; GIN indexes lead with tenant_id; control allowlist file covers DB-056..072, 079..082 | scanner green; diff of role settings empty |
| LLD-R1-TEST-077 | integration | PeriodStateFacade stub (shared fixture for TEST-065 and punch path) | arrears branch reached for leave and punch |
| LLD-R1-TEST-078 | security | leak test: no Class A/B values in events, job payloads, webhook payloads, Redis, logs, metrics, URLs (deep-link redaction) | build fails on any match |
| LLD-R1-TEST-079 | performance | inbox 40 pending items p95 ≤ 300 ms at the OPEN-R1-06 load profile; ≤ 3 SQL statements | SLO met [BP] §8.3 |
| LLD-R1-TEST-080 | contract | frozen-R0 diff: no ALTER/DROP on R0 objects in R1 migrations, `oasdiff` vs `contracts/openapi/r0.json`, R0 event schemas unchanged, R0 enums (scopes, roles, queues, actor types, capabilities) unchanged | zero R0 contract change |
| LLD-R1-TEST-081 | API + security | HR files a ticket on behalf of an employee without a login (`requester_user_id` NULL): ticket created with `requester_person_id`; no REQUESTER case member; no requester notification; audit actor = creating HR user; tenant isolation unchanged; confidential variant visible to members only | as stated (R1-P3-PATCH-02) |
| LLD-R1-TEST-082 | integration + security | server-produced objects (letters, exports, import error reports) pass the R0 lifecycle PENDING_UPLOAD → QUARANTINED → scan → PROMOTED; `created_by` = initiating user; SHA-256 verified; an infected test file in the render path is REJECTED and the letter/export goes FAILED; no code path inserts PROMOTED directly (static check on `storage_objects` writes) | no object reaches PROMOTED without R0 SO-03 (R1-P3-PATCH-04) |

Additional suites mapped to the categories the master prompt lists: **migration** — rehearsal of 0101–0117 on production-shaped data with timing and `lock_timeout` budget (part of TEST-076/080 pipeline); **failure/recovery** — drills per [BP] §11.9 extended with Razorpay outage and webhook egress outage (RB-R1-04/05), executed per release; **accessibility** — axe on every R1 route (R0 TEST-070 gate extended); **regression** — R0 suite runs unchanged on every R1 PR.

## 15.2 Tenant Isolation Matrix

| Scenario | Expected | Test |
|---|---|---|
| Tenant A user → A employee / leave / ticket / document | ALLOW (per permission) | TEST-075 |
| Tenant A user → B resource id (any R1 route) | 404 `NOT_FOUND_RESOURCE` | TEST-075 |
| Tenant A user → B leave request via inbox bulk action | per-item `NOT_FOUND_RESOURCE`; nothing changed in B | TEST-033, TEST-075 |
| Worker envelope A → reads/writes B rows (projectors, accrual, derivation, imports, exports, letters) | DENY (zero rows / RLS WITH CHECK failure) | TEST-075 |
| Webhook (Razorpay) for tenant A's subscription → B's billing rows | impossible: tenant resolved from verified gateway refs; control rows keyed by that tenant | TEST-023 |
| Outbound webhook A → B's subscriptions or events | DENY (fan-out runs in A's TenantTx) | TEST-004 |
| API key of A → B data | 401 / 404 (credential maps to A only) | TEST-002 |
| Deep link issued in A → used against B's item | invalid (token row lives in A; item lookup in A) | TEST-035 |
| Directory search in A with token hashes computed for B | zero results (per-tenant HMAC keys) | TEST-043 |
| Export A → B rows | DENY (replica RLS) | TEST-011 |
| Import file of A applied in B | impossible (object resolved inside A's TenantTx) | TEST-010 |
| Billable snapshot job for A writes B's control row | impossible (control write keyed by envelope tenant) | TEST-021 |
| Tenant billing API of A → B's invoices | 404 | TEST-007 |
| Confidential case in A → non-member of A | 404 (intra-tenant isolation) | TEST-058 |
| Partition child of ledger/punches queried without tenant GUC | zero rows (RLS on children; no direct grants) | TEST-075 |
| AI A → B | `N/A — R1` (no AI path) | — |

## 15.3 CI/CD Quality Gates

R0 gates (R0 §15.3) apply unchanged. R1 additions:

| Gate | R1 addition | Blocks merge | Blocks deploy |
|---|---|---|---|
| lint | `no-money-number` extended to `DecimalString`; ban on non-`EgressClient` HTTP calls to tenant-supplied URLs; ban on JSONB filtering by user input (custom fields) | yes | — |
| typecheck / unit / integration | R1 suites; Testcontainers image with PostGIS + btree_gin | yes | — |
| contracts | OpenAPI `r1.json` + R0 diff (TEST-080); event schemas EVT-001..033; webhook schemas; port contract tests (`IBillingGateway` vs Razorpay sandbox, `EntityVerificationPort`, `EgressClient`) | yes | — |
| migration | 0101–0117 apply + rollback rehearsal; data-dictionary coverage for every R1 column; `prisma db pull` diff with `ext` excluded | yes | yes |
| RLS (Gate 1) | 56 new tables + 2 default partitions + children; `ext` exclusion check (TEST-076) | yes | yes |
| isolation (Gate 13) | TEST-075 matrix | yes | yes |
| dependency / module boundaries | R1 edges (§4.4); leave → attendance facade-only, attendance ← leave events-only; core-hr never calls hr-documents facade | yes | — |
| security | SAST rules for raw SQL, template rendering, egress; leak test TEST-078; DAST on signup, deep links, webhooks | yes (critical/high) | yes |
| API compatibility | `oasdiff` against `r0.json` (no R0 change) and, after R1 freeze, against `r1.json` | yes | — |
| feature matrix | R1 = 51 features; capacity budget from OPEN-R1-06 | yes | — |
| performance | TEST-079 on staging before release | — | yes |
| accessibility / i18n | axe + key coverage (en, hi) for R1 routes | yes | — |
| build / deployment / smoke | R0 + R1 smoke: punch, leave submit/approve, inbox list, ticket create, Razorpay test-mode checkout, webhook test ping | — | yes |

### 100% Traceability Gate

`tools/traceability/check.ts` (R0) extended to R1: parses §3.1/§3.2 and `TRACEABILITY_MATRIX.md`; every REQ-R1-001..118 has a Feature ID, a TRC-R1 record, an LLD section, ≥ 1 test ID that exists in §15.1, and release R1; every TEST-R1 ID in §15.1 is referenced by a TRC record or listed as cross-cutting (TEST-075..080). Verified for this document in Section 18 (51/51 features, 118/118 REQ, 82/82 tests).

### Definition of Ready (R1 slice)

Blueprint reference and Feature IDs; owning module (§5.1); dependencies (§17 entry gate incl. any OPEN decision the slice needs); data ownership; API/event impact (§7/§9); security classification (§13.2); acceptance criteria = test IDs (§15.1); for billing/signup slices: OPEN-R1-01/04/05 status checked.

### Definition of Done (R1 slice)

Implementation merged behind its feature flag; unit/integration/contract/isolation tests green; RLS and leak tests green; audit actions emitted for every write and sensitive read; metrics/dashboards/alerts of §14.1 for the slice; data dictionary and retention record types filled; migrations rehearsed with rollback; runbook entries where listed; documentation (OpenAPI, event and webhook schemas) published; [BP] §12.5 P1 DoD criteria met.

---

# 16. ADRs, Conflicts, Open Decisions & Risks

## 16.1 ADR Register

Threshold check (master prompt §16.1) was applied at the pre-generation gate (2026-12-02): five candidates qualify; AD-04 (inbox) did not (LLD-decision under LLD-R0-ADR-005). All five are **PROPOSED — NOT APPROVED**; only the Architecture Owner can approve them.

### LLD-R1-ADR-001 — Billing in the control plane: `IBillingGateway`, Class C billing tables, cross-plane billable snapshot

| Field | Content |
|---|---|
| Status | PROPOSED (2026-12-02) |
| Blueprint IDs | BL-01, BL-02, BL-04, BL-09, BL-11, BL-12, PA-15, PA-17; [BP] §4.1–§4.8, §1.1, §2.5 |
| LLD sections | 4.1, 4.2, 5.2.10–5.2.12, 5.2.17, 5.4.9, 6.2.5, 8.3, 8.4, 11.5, 12.2 |
| Affected modules | billing (new), control-plane, config (entitlements), core-hr (count source), notification |
| Cross-release impact | BL-03/05/06 (R2a) extend the same tables and port; BL-07/08 (R2b) add metering; BL-10 (R3) adds `StripeGateway` |

1. **Decision:** billing data lives in the `control` schema (Class C) behind `IBillingGateway`; the only tenant-plane input (billable count) crosses planes through a per-tenant signed-envelope job doing a read-only TenantTx and then a separate control transaction keyed by the envelope's tenant id.
2. **Why required:** cross-plane data flow, money, an external contract (Razorpay), tenant isolation and hard-to-reverse table placement.
3. **Alternatives:** (a) billing tables in `app` with RLS per tenant; (b) control plane with direct cross-schema reads of `app.employees`; (c) a separate billing service/database.
4. **Selected option:** control plane + signed-envelope snapshot job (current design).
5. **Rationale:** billing state drives tenant lifecycle (R0 TL-03..06), which is control-plane owned; platform operators must see billing without tenant-data access [BP] §2.7; (a) would force operators into tenant data; (b) violates the R0 role model (no role reads both schemas); (c) adds a deployable and distributed transactions without need at R1 scale.
6. **Consequences:** two transactions for snapshots (idempotent upsert); tenant billing APIs use `BillingFacade` with `ctx.tenantId`; billing tables are added to the control allowlist.
7. **Risks:** reconciliation drift with the gateway (mitigated by JOB-008); snapshot job misses (catch-up run); OPEN-R1-01/04 values missing at launch (fail closed).
8. **Migration / reversal:** tables are new; moving billing to a separate service later is a data export of control tables plus a new adapter — the port and DTOs do not change.

### LLD-R1-ADR-002 — Universal ticket engine and confidential-case visibility

| Field | Content |
|---|---|
| Status | PROPOSED |
| Blueprint IDs | TK-01, TK-02, ES-04, ES-05, MG-03, HR-24; [BP] §14.9, §14.5 |
| LLD sections | 5.2.7, 5.4.5, 6.2.4 (DB-030..038), 7.1 (API-050..059), 13.1, 13.3 (SEC-015) |
| Affected modules | tickets, inbox, notification, integrations, data-io, workflow |
| Cross-release impact | R4 ITSM and facilities reuse the engine (`ticket_type` CHECK expansion, same tables) |

1. **Decision:** one ticket engine with categories + versioned forms + queues; confidential cases are visible only to principals in `ticket_case_members`, enforced by one repository predicate for every read path; no new authorization scope.
2. **Why required:** data model reused by later releases; security (confidential HR cases); touches several modules (inbox, notifications, webhooks, exports).
3. **Alternatives:** (a) a new R0 scope value `CASE` — changes the frozen scope enum (R0 conflict); (b) separate confidential-case table family; (c) row-level policy per user in PostgreSQL (second RLS predicate).
4. **Selected option:** resource-level membership table + repository predicate + event/notification/webhook suppression.
5. **Rationale:** no frozen-contract change; one engine for R1 and R4; (c) would mix per-user predicates into the tenant RLS template that Gate 1 checks verbatim.
6. **Consequences:** every ticket query must use the repository (no `analytics_ro` grant on `tickets`); reports on tickets are counts or go through the repository.
7. **Risks:** a future path bypassing the repository leaks content — mitigated by lint rule (no direct Prisma access to `tickets` outside the tickets module), TEST-058/059.
8. **Migration / reversal:** adding a scope later would need an R0 change (ADR + snapshot); the membership table remains valid either way.

### LLD-R1-ADR-003 — Outbound webhooks: egress, signing, delivery

| Field | Content |
|---|---|
| Status | PROPOSED (scope narrowed 2026-12-02: API keys reuse LLD-R0-ADR-005 unchanged) |
| Blueprint IDs | PA-10; [BP] §3.2 (secrets, egress), §14.1 |
| LLD sections | 5.2.20, 5.4.11, 6.2.4 (DB-052..054), 7.2, 9.2 (JOB-018, JOB-029), 11.5, 13.3 (SEC-007, SEC-012) |
| Affected modules | integrations, eventing, kernel (`EgressClient`), deployment (egress proxy) |
| Cross-release impact | external contract for integrators from R1 onward; R5 bots reuse `EgressClient` |

1. **Decision:** tenant-configured HTTPS webhooks delivered by workers through a kernel `EgressClient` (resolve-and-pin DNS, private ranges blocked, no redirects, egress proxy), HMAC-SHA256 signatures over `timestamp.body`, at-least-once delivery with stable delivery ids, R0 retry policy, auto-disable after repeated failure.
2. **Why required:** security (SSRF), an external contract that integrators code against, deployment (egress proxy).
3. **Alternatives:** (a) direct HTTP from workers with URL allowlists only (DNS rebinding risk); (b) a third-party webhook relay vendor (vendor not selected; data residency); (c) polling API only (fails PA-10).
4. **Selected option:** in-house delivery + egress proxy + `EgressClient`.
5. **Rationale:** smallest moving part set that closes SSRF including rebinding; keeps payloads in India infrastructure [BP] §11.4.
6. **Consequences:** new infrastructure component (egress proxy); signing secrets in the secret store (OPEN-R0-03 vendor); payload schemas published and versioned.
7. **Risks:** subscriber outages create retry load (per-subscription in-flight 1, tenant caps); signature-scheme change would be breaking (versioned `v1=`).
8. **Migration / reversal:** replacing delivery with a vendor later keeps the payload and signature contract; disabling the feature is a flag.

### LLD-R1-ADR-004 — PostGIS and btree_gin in a dedicated `ext` schema

| Field | Content |
|---|---|
| Status | PROPOSED |
| Blueprint IDs | AT-01 (column), AT-12/AT-14 (R2a use); [BP] §6.2 (`geo_point geography(Point, 4326)`), §6 ("Day 1" hooks), §11.6 |
| LLD sections | 4.1, 6.1, 6.2.1 (DB-000), 6.2.2 (GIN indexes), 6.2.3 (DB-023), 6.4, 14.4 |
| Affected modules | attendance (now), core-hr (directory GIN), deployment (managed DB, DR region) |
| Cross-release impact | R2a geofence/velocity; R3 mobile punches |

1. **Decision:** create schema `ext` owned by `migrator`, install `postgis` and `btree_gin` there, grant `USAGE` to `app_rw` and `analytics_ro`, use objects schema-qualified (`ext.geography`); no role `search_path` changes; exclude extension-owned objects from Gate 1 / data dictionary by `pg_depend.deptype = 'e'`.
2. **Why required:** touches the frozen R0 DB-000 object set and role settings boundary, deployment (extension availability in both regions), a hard-to-reverse column type used across releases.
3. **Alternatives:** (a) install into `public` (revoked by R0 P3-PATCH-01 — conflict); (b) add `ext` to role `search_path` (changes a frozen contract); (c) numeric latitude/longitude columns (deviates from the Blueprint type); (d) defer the column to R2a (contradicts the Day-1 hook intent); (e) for GIN, accept non-tenant-leading indexes with a CONF-R0-03 exception ADR.
4. **Selected option:** `ext` schema with schema-qualified use; btree_gin for tenant-leading GIN.
5. **Rationale:** the only option that keeps the Blueprint type and all frozen R0 role settings unchanged.
6. **Consequences:** Prisma maps `geo_point` as `Unsupported` (raw SQL access from R2a); CI scanners carry the exclusion predicate; DR restore must have the same extension versions.
7. **Risks / assumptions (spike before SLC-R1-07):** managed PostgreSQL offers both extensions in `ap-south-1` and `ap-south-2` at the same version and lets `migrator` (or bootstrap) create them; PostGIS functions work schema-qualified off `search_path`; `prisma db pull` diff stays stable.
8. **Migration / reversal:** before punches exist — drop extensions and schema (rollback file of 0101); after — disable features, never drop. If the spike fails, fall back to alternative (b) through R0 change control (ADR + new FC-R0 snapshot).

### LLD-R1-ADR-005 — Partitioning vs uniqueness: leave ledger and attendance punches

| Field | Content |
|---|---|
| Status | PROPOSED (resolves the R0 deferral CONF-R0-13 for the R1 table family) |
| Blueprint IDs | LV-01, AT-01; [BP] §11.6 (monthly partitions), §6.2 (uniqueness rules), §1.4 |
| LLD sections | 6.2.3 (DB-015, DB-016, DB-023, DB-024), 8.1–8.3, 14.3 |
| Affected modules | leave, attendance, data-io (opening balances, punch imports) |
| Cross-release impact | R2a payroll reads; R3 offline/biometric dedupe (`device_id, device_seq`) |

1. **Decision:** monthly RANGE partitions (`posted_on` for the ledger, `shift_date` for punches) plus a non-partitioned key registry per table written first in the same TenantTx with `ON CONFLICT DO NOTHING RETURNING`.
2. **Why required:** data model and scalability of two append-only ledgers; uniqueness keys required by the Blueprint do not contain the partition key.
3. **Alternatives:** (a) put the partition key into the unique keys (breaks `client_event_id` uniqueness across months — a re-sent punch could land in another month's partition); (b) no partitioning in R1 (contradicts [BP] §11.6 for large append-only tables); (c) advisory-lock-and-check uniqueness without a table (not crash-safe across transactions).
4. **Selected option:** partitions + registry.
5. **Rationale:** exact Blueprint uniqueness, idempotent replay semantics, partition pruning for reads.
6. **Consequences:** two inserts per fact; registries grow one narrow row per fact; partition pipeline extended (JOB-026).
7. **Risks:** registry growth (re-evaluate at 100 M rows); DEFAULT partition receiving rows when runway lapses (alert, runbook RB-R1-03).
8. **Migration / reversal:** registries can later be partitioned by hash of the key without changing the API; dropping partitioning would be a table rewrite (not planned).

## 16.2 Conflict Register

No new `[CONFLICT]` was found in R1 generation. R1-relevant entries of the existing register:

| ID | Conflict | Source refs | Features | Impact | Temporary decision | Permanent recommendation | Owner | Release impact |
|---|---|---|---|---|---|---|---|---|
| CONF-R1-01 | Free-tier "employee directory" vs HR-21 placement | [BP] §4.1 vs §14 | HR-01, HR-18, HR-21 | scope | directory = HR-01 + HR-18 read views; HR-21 stays R2a (ACCEPTED) | keep | Product Owner | none |
| CONF-R1-02 | Cmd+K palette described in §6.3 but PA-27 tagged R2a | [BP] §6.3 vs §14 | ES-11, PA-27 | scope | no palette in R1 (matrix wins, ACCEPTED) | keep | Product Owner | R2a |
| CONF-R0-13 | Partitioning vs uniqueness (deferred per table family) | R0 | LV-01, AT-01 | data model | resolved for R1 by LLD-R1-ADR-005 (PROPOSED) | approve ADR-005 | Architecture Owner | R2b `tenant_usage_ledger` still deferred |
| CONF-R0-10 | PWA kill-switch path re-verification at R1 exit | R0 | ES-12 | Gate 2 | PWA probe in TEST-036 and the R0 probe job | close at R1 exit | Engineering Owner | R1 exit |

## 16.3 Open Decisions

| ID | Decision | Why engineering cannot infer | Owner | Recommendation | Deadline | Affected features | Release impact | Downstream contracts |
|---|---|---|---|---|---|---|---|---|
| CONFIG-HIERARCHY | Approve or amend R0 §6.6 layer model and precedence | governance decision on a cross-release contract | Architecture Owner | approve as written (R1 consumes it unchanged) | before R1 freeze (and R0 S06) | PA-25, PA-08, HR-04, AT-02, all namespaces | R1 freeze | config namespaces §6.6 |
| OPEN-R1-01 | Plans, prices, payroll minimum, trial length, free/paid boundary | commercial | Product Owner | enter as plan versions via console (two-person) | before SLC-R1-12 exit / first paid subscription | BL-01, BL-02, BL-11, PA-14, PA-15 | R1 exit | `billing_plan_versions` rows |
| OPEN-R1-02 | Entitlement module codes for R1 features absent from §2.4 | commercial packaging | Product Owner | provisional map §13.1 (CORE_HR / LEAVE / ATTENDANCE) | before R1 freeze | all R1 features | R1 freeze | `@RequireFeature` codes, FREE plan modules |
| OPEN-R1-03 | Counsel-approved STANDARD residency DPA | legal | Counsel | — | before the first tenant document upload in production | ES-03, HR-11, TK-01 attachments, PA-19 | production use | none (no contract shape change) |
| OPEN-R1-04 | GST rates, SAC codes per plan, platform billing entity / GSTIN / state; GST state-code list review | tax / legal | Business owner + tax advisor | enter as configuration (DB-077, DB-079, DB-080), two-person | before the first paid invoice | BL-02, BL-04 | R1 exit | tax configuration tables, rounding rule `GST-LINE-HALFUP-2` (assumption) |
| OPEN-R1-05 | Legal-entity verification source | vendor / process | Abhishek Sharma | manual review adapter until chosen | before public self-signup launch | PA-17, BL-11 | free-tier launch | `EntityVerificationPort` |
| OPEN-R1-06 | R1 load profile and capacity budget | product / QA input | Product Owner + QA | — | before TEST-079 / R1 exit | ES-11 (300 ms), all | R1 exit | capacity-budget file |
| OPEN-R1-07 | Billable treatment of exited employees for tenants without payroll | commercial policy; [BP] §4.2 assumes payroll exists | Product Owner | confirm or replace the temporary "until end of exit month" rule | before the first paid invoice | BL-11 | R1 exit | `BillableExitPort`, `rule_version` |
| OPEN-R1-08 | Competitor export formats supported by the import toolkit | product choice | Product Owner | name at least one format for the exit criterion | before SLC-R1-14 exit | PA-19 | R1 exit | `ref.import_templates` rows |
| OPEN-R0-03 | Email/push, secret store, e-sign vendors | vendor | Abhishek Sharma + security | — | before each adapter (secret store before R0 S00 completion) | ES-11 deep links, ES-12 push, HR-11 e-sign, PA-10 secrets | per adapter | ports unchanged |
| OPEN-R0-06 | Retention seed values (incl. 3 new R1 record types) | legal / compliance | Counsel + Compliance Owner | — | before first live tenant / free-tier launch | all | launch | `ref.retention_policies` values |
| OPEN-R0-07 | Super-Admin #2 | governance | Abhishek Sharma | — | before R0 exit (therefore before R1 launch) | BL-09 grace, price/tax publication, adjustments | production two-person flows | none |
| OPEN-R0-01 | RPO/RTO approval | business | Abhishek Sharma | — | R0 exit | DR tiers §14.4 | — | none |

## 16.4 Architecture Risks

RK-01..RK-16 are the Turn 2 working IDs, carried as stable IDs; RK-17..RK-20 are new in this LLD.

| Risk | Severity | Likelihood | Impact | Trigger | Mitigation | Owner | Release | Residual Risk |
|---|---|---|---|---|---|---|---|---|
| RK-01 config contracts rest on PROVISIONAL hierarchy | High | Medium | R1 freeze rests on an unfrozen base | Architecture Owner changes R0 §6.6 | CONFIG-HIERARCHY decision before freeze; namespaces re-validated | Architecture Owner | R1 | Low after decision |
| RK-02 PostGIS availability / function resolution | High | Low | punch table cannot be created as designed | spike fails | ADR-004 spike before SLC-R1-07; fallback via R0 change control | Engineering Owner | R1 | Low |
| RK-03 inbox 300 ms p95 | High | Medium | R1 exit criterion | load test miss | projection + partial index + ≤ 3 statements; TEST-079 | Engineering Owner | R1 | Low |
| RK-04 concurrent leave overdraw | High | Low | ledger correctness | concurrency defect | advisory locks + registry + TEST-064 | Engineering Owner | R1 | Low |
| RK-05 arrears branch untested until R2a | Medium | Medium | R2a activation breaks R1 paths | PeriodStateFacade returns non-OPEN | stub tests TEST-065/077; port contract frozen | Engineering Owner | R1→R2a | Low |
| RK-06 cross-plane snapshot gaps | Medium | Low | wrong billable counts | job failure at 23:59 | catch-up run; completion alert; invoice uses max of available days with gap report | Platform squad | R1 | Low |
| RK-07 gateway replay / ordering | Medium | Low | wrong subscription state | provider redelivery | event-id uniqueness, ordering markers, reconciliation | Platform squad | R1 | Low |
| RK-08 free-tier abuse | Medium | Medium | revenue loss | variant entity refs | normalisation, claims PK, rate limits, manual review | Product Owner | R1 | Medium until OPEN-R1-05 |
| RK-09 Class A leakage via new paths | High | Low | DPDP exposure | new path without masking | TEST-078 leak test, field policy, sensitive-read audit | Security | R1 | Low |
| RK-10 deep-link misuse | Medium | Medium | unauthorised one-time action | forwarded email | single use, bound user, step-up for high risk [BP] | Security | R1 | Medium (Blueprint-accepted) |
| RK-11 DPA, retention, GST values undecided | High | High | blocks uploads in prod, live tenants, first invoice | launch date | OPEN-R1-03/04, OPEN-R0-06 tracked as exit gates | Abhishek Sharma | R1 exit | High until decided |
| RK-12 two-person flows need Super-Admin #2 | Medium | Medium | grace extensions, price/tax publication blocked | OPEN-R0-07 open at launch | resolved by R0 exit gate | Abhishek Sharma | R1 | Low |
| RK-13 51 features in 10 weeks [BP] §8.2 | High | High | slip | velocity | slice plan, parallel slices after SLC-R1-02, capacity budget | Product Owner | R1 | Medium |
| RK-14 R1 waits for R0 exit (S00 paused) | Medium | High | calendar slip | sequencing decision | accepted by Architecture Owner | Architecture Owner | R0/R1 | Accepted |
| RK-15 punch location not field-encrypted | Medium | Low (no location in R1) | offboarding cannot crypto-shred location | R2a AT-12 | decide field encryption in R2a; physical deletion at offboarding | Architecture Owner | R2a | Low in R1 |
| RK-16 PWA kill-switch path | Medium | Low | Gate 2 | PWA caches state | no API caching in SW; probe TEST-036 | Engineering Owner | R1 exit | Low |
| RK-17 no credit notes before BL-05 | Medium | Low | a wrong issued invoice cannot be re-papered in R1 | invoice error | tax config fail-closed, two-person adjustments, re-paper in R2a | Platform squad | R1→R2a | Low |
| RK-18 approval routing changes apply to new submissions only | Low | Medium | requests dated in a future policy period use the currently published graph | policy republished | documented semantics (R1-P3-PATCH-01); eligibility/caps still per date | Core HR squad | R1 | Low |
| RK-19 manual entity verification bottleneck | Medium | Medium | signup backlog | launch traffic | review queue SLA dashboard; OPEN-R1-05 | Product Owner | R1 | Medium |
| RK-20 directory prefix blind indexes reveal prefix equality to DB-level attackers | Low | Low | partial name inference within one tenant | DB compromise | per-tenant HMAC keys, shredded with KEK-A; no cross-tenant correlation | Security | R1 | Low (accepted) |

---

# 17. Development Execution Plan

Vertical slices SLC-R1-01..15 (allocated at CKPT-R1-KO-02, dependency correction of 2026-12-02 applied: SLC-R1-08 depends on 02 and 05). Each slice follows Migration → Seed → Repository → Domain/Application Service → API → AuthZ → Event/Worker → UI → Audit → Observability → Tests. **Global entry gate:** R0 release gate passed (R0 S00–S13 done, [BP] §8.1) **and** this LLD APPROVED with `FC-R1-v1.0` FROZEN. Weeks are guidance inside the Blueprint's R1 window (weeks 7–16 [BP] §8.2); this plan does not change release scope.

| Slice | Features | Depends on | Slice entry gate | DB (migration) | Seed | Repository / Service | API | Events / Workers | UI | AuthZ | Audit | Observability | Tests | Rollback | Completion criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| SLC-R1-01 Foundation | PA-25 | R0 S13 | CONFIG-HIERARCHY decided | 0102, 0103 (and 0101 early if the ADR-004 spike passed) | R1 permissions, templates, upload purposes, event registry, webhook event types, person PII field catalog, retention record types | config namespaces (§6.6), `DecimalString`, `CustomFieldFacade.project`, `StorageFacade.storeGenerated`, `EgressClient` skeleton, ESS/admin shells, PWA scaffold | R0 config APIs | — | ESS + admin layouts, i18n en/hi | catalog seeded | — | R1 dashboards skeleton | TEST-013, 076, 080 | drop tables/seeds | i18n and a11y gates green on shells; Gate 1 green with `ext` exclusion |
| SLC-R1-02 Employee master | HR-01, HR-08, HR-18, ES-02 | 01 | — | 0104 | employee number series config | core-hr repos; hire/change/exit/void; `ReportingLinePort`, `ApproverResolverPort`, directory projector; PII reveal | API-001..009 | EVT-001..004; JOB-022, JOB-016 (activation/exit part) | employees admin, directory, org chart, profile | `core_hr.*`; REPORTS scope live | hire/change/exit/reveal | directory and REPORTS metrics | TEST-026, 042, 043, 044, 050, 055, 056 | flag off; tables stay | as-of reads, isolation and PII leak tests green; Gate 8 query budgets met |
| SLC-R1-03 Calendars and leave policy | AT-02, HR-04 | 02 | — | 0105 | — | holiday calendars, assignments, selections; leave types, policies, versions, assignments; approval graph generator (R1-P3-PATCH-01 keys) | API-020..022, 038..041 | EVT-013, EVT-015 | calendars admin, leave policy admin, my holidays | `attendance.calendar.*`, `leave.policy.*` | publish actions | — | TEST-046, 069 | flag off | ≥ 2 policies active concurrently with their own graphs; quota race test green |
| SLC-R1-04 Leave ledger | LV-01, HR-05 | 03 | LLD-R1-ADR-005 approved | 0106 | — | `LeaveLedger.post`, balances projection, accrual engine, cycle close, verification | API-023..025, 034 | EVT-012; JOB-001..003, JOB-026 | balances, ledger view, adjustments | `leave.balance/ledger/adjustment/accrual.*` | adjustments, runs | ledger dashboards, drift alert | TEST-047, 060, 061, 062 | flag off (ledger rows remain; compensating entries only) | append-only proven; idempotent accrual; drift = 0 |
| SLC-R1-05 Action inbox | ES-11, ES-06 | 02 | — | 0107 | inbox templates | inbox projector, bulk action registry, OOO + `WorkflowFacade.createDelegation`, deep links (control mapping), request index | API-042..048 | JOB-017, JOB-019, JOB-020 | inbox, OOO settings, deep-link landing | self; queue items via R0 | deep link issue/execute | inbox latency, projection lag | TEST-030, 032, 033, 034, 035 | flag off | 300 ms p95 for 40 items on staging (TEST-079 preview) |
| SLC-R1-06 Leave requests | LV-02, MG-02, HR-06, HR-07, MG-05, MG-01 | 04, 05 | — | 0108 | leave templates | request service (§5.2.5), quote, outcome consumers, team calendar, team dashboard | API-018, 019, 026..033 | EVT-009..011 | apply leave, approvals in inbox, team calendar, team dashboard | `leave.request.*`, `leave.calendar.read`, `core_hr.team.read` | submit/decide/cancel/rollback | leave dashboards | TEST-037, 038, 040, 048, 049, 063, 064, 065, 077 | flag off; reversals only | leave E2E journey green [BP] §11.9; arrears branch exercised with stub |
| SLC-R1-07 Basic attendance | AT-01 | 02 | LLD-R1-ADR-004 approved and spike passed | 0101 (if not yet), 0109 | — | punch service, registry, day deriver | API-035..037 | EVT-014; JOB-004 | punch button, monthly view | `attendance.*` | punch create, others' punch read (SR) | punch and derivation metrics | TEST-066, 067, 068 | flag off | dedupe and isolation proven; monthly view from `attendance_days` |
| SLC-R1-08 Tickets and catalog | TK-01, TK-02, ES-04, ES-05, MG-03, HR-24 | 02, 05 | LLD-R1-ADR-002 approved | 0110 | category templates, ticket templates | ticket engine, forms, queues, confidential membership, SLA sweep | API-050..059 | EVT-016..019; JOB-016 (SLA/auto-close) | catalog, my requests, ticket view, helpdesk queue, case members | `tickets.*` | ticket actions; confidential reads (SR) | helpdesk dashboard | TEST-028, 029, 039, 058, 059, 070, 071, 072, 081 | flag off | zero confidential leaks across all paths |
| SLC-R1-09 Policies and documents | CL-01, CL-02, HR-12, HR-11, ES-03 | 02 | OPEN-R1-03 before production uploads | 0111 | policy/letter templates | policy versions + ack requests; letter templates, renderer (doc-worker), employee documents | API-060..070 | EVT-020..023; JOB-013, JOB-015 | policies, acknowledgments, letters admin, my documents | `policy.*`, `hr_documents.*` | publish, ack, letter issue, HR document reads | letter render metrics | TEST-027, 051, 052, 073, 074, 082 | flag off | Gate 10 (classification) green; renderer sandbox proven; letters pass the R0 scan lifecycle |
| SLC-R1-10 Onboarding, probation, data changes | HR-02, HR-17, MG-07, HR-22 | 09 | — | 0112 | onboarding templates | onboarding cases/tasks, probation reviews, data change requests | API-010..017 | EVT-005..008; JOB-016 (reminders) | onboarding admin/manager views, probation, data change forms | `core_hr.onboarding/probation/data_change.*` | task actions, PII changes (hashes only) | — | TEST-041, 045, 054, 057 | flag off | onboarding E2E green [BP] §11.9 |
| SLC-R1-11 ESS, comms, push | ES-08, PA-08, ES-01, ES-12 | 05 | email/push vendor (OPEN-R0-03) | 0113 | announcement templates | announcements + fan-out, preferences, dashboard BFF, PWA service worker + push | API-049, 071, 072, 083 | EVT-024; JOB-014 | dashboard, announcements, settings, PWA install | `comms.*`, self | publish | notification lag | TEST-001, 025, 031, 036 | flag off | PWA kill-switch probe green (CONF-R0-10) |
| SLC-R1-12 Billing core | BL-01, BL-02, BL-04, BL-12, PA-14, PA-15 | 01 | LLD-R1-ADR-001 approved; OPEN-R1-01 and OPEN-R1-04 values entered (staging uses fake values); Razorpay sandbox | 0114 | FREE plan | plans, accounts, subscriptions, mandates, invoices, numbering, payments, receivables, gateway events, reconciliation, `IBillingGateway` Razorpay adapter | API-084..089, 093..099, 102; R0 API-055 (`razorpay`) | EVT-028..031; JOB-006, 008, 027, 028 | billing admin, console billing | `billing.*`; operators | all billing actions (platform + tenant) | billing dashboards, webhook p95 | TEST-006, 007, 015, 016, 017, 018, 023, 024 | flags off; control rows retained | Gate 3 green; first paid subscription in staging via Rail 1 and Rail 3 |
| SLC-R1-13 Free tier and dunning | PA-17, BL-11, BL-09 | 02, 12 | OPEN-R1-05 (manual adapter acceptable); OPEN-R1-07 decided before first paid invoice | 0115 | — | signup + verification port + claims, billable snapshots, dunning, grace extensions | API-090..092, 098, 100 | EVT-032, EVT-033; JOB-005, 007, 025 | signup pages, console signups/dunning | public + operators | signup decisions, grace | signup funnel, snapshot completion | TEST-008, 009, 019, 020, 021, 022 | flags off | free-tier cap and dunning transitions proven with controlled clock |
| SLC-R1-14 Data I/O and reports | PA-19, HR-13 | 02, 04 | OPEN-R1-08 decided before slice exit | 0116 | import templates (EMS native + chosen competitor formats) | import framework + handlers (employees, leave balances, holiday calendars), exports, reports, fair-share dispatcher | API-073..078 | EVT-025, EVT-026; JOB-009..012, JOB-024 | imports wizard, exports, reports | `data_io.*` | apply/rollback, export download (SR) | import/export dashboards | TEST-010, 011, 012, 014, 053, 082 | flag off; batch rollback | competitor export migration demonstrated (R1 exit criterion) |
| SLC-R1-15 Integrations, ops, fairness | PA-10, PA-11, PA-30 | 05, 12 | LLD-R1-ADR-003 approved; egress proxy deployed; secret store (OPEN-R0-03) | 0117 | webhook event types | API keys, webhook subscriptions, fan-out, delivery via `EgressClient`, health snapshots | API-079..082, 101 | EVT-027; JOB-018, 023, 029 | integrations admin, console health | `integrations.*` | key/webhook changes | delivery dashboards, egress denials | TEST-002, 003, 004, 005 | flags off | SSRF suite green; Gate 12 (operability) green |
| Release verification | all 51 | 01..15 | — | — | — | — | — | — | — | — | — | 7 green SLO days on staging | TEST-075, 078, 079, full regression | — | [BP] §8.3 exit: free tier live, first paid subscription via Rail 1 or Rail 3, competitor import, inbox 300 ms p95; §8.1 release gate; R0 severity > 2 defects closed |

Parallelism: after SLC-R1-02, slices 03→04→06, 05, 07, 08 (after 05), 09→10, 12→13, 14 (after 04), 15 (after 05, 12), 11 (after 05) can run in parallel across squads; migration numbers are merged in order (§6.4).

---

# 18. Principal Architect Review & Completeness Audit

## 18.1 Findings

Independent review of Sections 1–17 against the master-prompt attack list (coupling, cycles, over/under-engineering, constraints, indexes, tenant leaks, races, duplicates, transactions, ordering, cache staleness, migration/rollback, API breaks, security, operations, future compatibility, missing transitions, audit, observability).

| # | Finding | Severity | Resolution |
|---|---|---|---|
| R1-F-01 | **Leave approval graphs collide.** §11.1 and §5.4.2 generate the graph of every leave policy version under one workflow definition key `leave.request_approval`; R0 allows exactly one PUBLISHED version per definition (`workflow_versions_one_published`). A tenant with two leave policies (e.g. casual and sick) could not route both. | HIGH | **R1-P3-PATCH-01** (below): one definition per leave policy with key `leave.request_{policyCode}` / `leave.cancel_{policyCode}`; policy code restricted to letters and underscores; routing changes apply to submissions after publication (RK-18) |
| R1-F-02 | `app.tickets.requester_user_id NOT NULL` prevents HR from filing a ticket on behalf of an employee without a login (common for non-desk workers) | MEDIUM | **R1-P3-PATCH-02**: column nullable; `requester_person_id` stays mandatory; such requesters follow the ticket through HR only |
| R1-F-03 | Billing notifications addressed to the "billing owner": R0 `notifications.recipient_user_id` must be a tenant user, while the billing email lives in `control.billing_accounts` | MEDIUM | **R1-P3-PATCH-03**: BILLING templates go to (a) the billing email through the control-plane `EmailPort` directly (like signup mail), and (b) tenant admins through tenant notifications created by a control-event consumer running with a tenant envelope |
| R1-F-04 | `employee_master` export runs on the replica (`analytics_ro`), which has no grant on `person_pii` (R0) | MEDIUM | Clarified: R1 exports never include `person_pii` fields (identifiers are revealed only per record through API-006); masked placeholders are not emitted. No DDL change |
| R1-F-05 | API-key principals (`actorType SYSTEM`, `apikey:{id}`) need authorization evaluation inside `AuthorizationFacade` | MEDIUM | Additive internal behaviour of the authz module (key permission set ∩ creator's current permissions); the frozen facade signature is unchanged; listed in §19 and §20 |
| R1-F-06 | R0 API-055 resolves tenants through `control.webhook_mappings`; Razorpay is one platform account, so tenant resolution uses billing refs | MEDIUM | Documented as a provider resolver registered for `razorpay` (additive adapter); unknown refs keep the R0 rule (200, discard/store unknown) |
| R1-F-07 | Leave status changes to APPROVED asynchronously after the R0 task decision (outcome consumer) | LOW | Accepted: seconds of lag; bulk/decision responses report the task decision; UI refreshes on push/refetch |
| R1-F-08 | `control.billing_accounts.state_code` FK to `ref.gst_states` fails while the state list is unseeded | LOW | Intended fail-closed until OPEN-R1-04; checkout shows `DOMAIN_BILLING_ACCOUNT_INCOMPLETE` |
| R1-F-09 | R1 exit depends on several human decisions (OPEN-R1-01/03/04/06/07/08, OPEN-R0-06/07) | HIGH | Cannot be resolved by engineering → registered as slice entry/exit gates (§17) and RK-11; not a Tier-1 blocker for design approval |
| R1-F-10 | Inbox projector needs summary parameters not present in R0 EVT-015 | LOW | Resolved by design: projector calls the owner facade (`LeaveFacade.summaryFor`, etc.) inside its TenantTx (allowed edges §4.4) |
| R1-F-11 | Directory prefix blind indexes leak prefix equality to DB-level attackers | LOW | Accepted residual (RK-20) |
| R1-F-12 | `attendance_days` unpartitioned may grow large | LOW | Capacity trigger in §14; partition decision in R2a with OPEN-R1-06 |
| R1-F-13 | Holiday calendar revisions do not recompute approved leave | LOW | Intentional (no silent ledger changes); impact list for HR (§5.2.15) |
| R1-F-14 | Several engineering defaults are `[ASSUMPTION]` (batch sizes, reminder offsets, TTLs, rate limits, weekly off) | LOW | Registered; all are configuration or tunables, none is a business/legal/statutory value |
| R1-F-15 | Tenant-leading GIN indexes depend on btree_gin support for `uuid` | LOW | Part of the ADR-004 spike; fallback = CONF-R0-03 exception ADR for the three directory GIN indexes |
| R1-F-16 | `StorageFacade.storeGenerated` (letters, exports) wrote PROMOTED objects without the R0 scan and with a non-user creator — contradicts the frozen R0 storage-object lifecycle (SO-01..SO-03, `scan_status` meaning) and `storage_objects.created_by NOT NULL` FK (found at the final approval-readiness check, 2026-12-02) | HIGH | **R1-P3-PATCH-04** (below) |

No CRITICAL finding. HIGH R1-F-01 and R1-F-16 are resolved below; HIGH R1-F-09 is an open human-decision dependency.

## 18.2 ERRATA / CONTRACT PATCH TO EARLIER PARTS

These patches are normative and override the earlier text where they differ. Section 20 lists the corrected contracts.

**R1-P3-PATCH-01 (normative change to §5.4.2, §6.2.3 DB-011, §11.1, §5.2.5 LR-01/LR-08):**

```sql
-- DB-011 app.leave_policies: code restricted so it can be embedded in an R0 workflow definition key (^[a-z_]+\.[a-z_]+$).
code text NOT NULL CHECK (code ~ '^[a-z][a-z_]{1,40}$'),
```

- Each leave policy owns two system workflow definitions (R0 `workflow_definitions`, `tenant_authored = false`): `leave.request_{policyCode}` and, when `approval.cancelRequiresApproval`, `leave.cancel_{policyCode}`. They are created with the policy (API-021) and a new version of each is published when a policy version is published; `leave_policy_versions.workflow_version_id` records the request-approval version generated at that publication.
- LR-01 starts `leave.request_{policyCode}` of the request's policy; LR-08 starts `leave.cancel_{policyCode}`. Outcome handlers match on the `leave.` definition-key prefix.
- Semantics: the published graph of a policy at submission time routes the request (R0 version pinning keeps it for the life of the request); eligibility, quantity rules and caps use the policy version effective on the leave dates. Recorded as RK-18.
- Tests: TEST-046 (two concurrent policies), TEST-063.

**R1-P3-PATCH-02 (normative change to §6.2.4 DB-034, §5.2.7 TK-T01):**

```sql
-- DB-034 app.tickets
requester_user_id uuid,      -- NULL when the requester has no login; requester_person_id remains NOT NULL
```

Case membership row REQUESTER is created only when `requester_user_id` is not NULL. Notifications to such requesters are not sent (no user); HR communicates outside the system.

**R1-P3-PATCH-03 (normative clarification of §11.2 BILLING rows):** billing-owner emails are sent by the control plane through `EmailPort` to the address in `control.billing_accounts` (no tenant `notifications` row); tenant-admin copies are created in the tenant plane by the consumer of EVT-028..031 under a tenant envelope (R0 rule: control → tenant effects travel through control outbox events).

**R1-P3-PATCH-04 (normative change to §5.2.4 PB-02, §5.2.16, §5.2.21, §5.4.7, §6.2.2 DB-008, §6.2.4 DB-045/048/051, §8.4, §9.1 EVT-007, §9.2 JOB-012/013, §11.3, §19.1, §20; added at the final approval-readiness check, 2026-12-02):**

- `StorageFacade.storeGenerated` is a server-side driver of the **unchanged** R0 storage lifecycle — not a new transition: it performs R0 SO-01 (initiate: purpose rules, size ≤ `max_bytes`, type allowlist, entitlement, quota `storage_gb`, declared SHA-256 of the plaintext), streams the encrypted bytes to quarantine (R0 A/B path), performs SO-02 (complete → R0 EVT-019), and returns the object id. Promotion happens only through R0 SO-03 after the R0 scan job (ClamAV + SHA-256 + magic bytes), emitting R0 EVT-020; rejection is R0 SO-04 (EVT-022). `status` / `scan_status` semantics and the R0 CHECK `status <> 'PROMOTED' OR … scan_status = 'VERIFIED'` are untouched. There is no scan-exempt path.
- The owning module moves its record to READY only on R0 EVT-020 for the object (letters, exports, import error reports) and to FAILED on EVT-022.
- `created_by` is always a real `user_accounts` row, passed in the signed job envelope as the acting user (R0 SO-02 guard "caller = creator" holds): letters — `generated_letters.requested_by_user_id` (HR user of API-068; for probation letters the review's `reviewer_user_id`, guaranteed by a new CHECK on DB-008 and carried in EVT-007 as `reviewerUserId`); ONBOARDING letters are generated only by HR through API-068 (no system-initiated letter exists); exports — `export_jobs.requested_by`; import error reports — `import_jobs.requested_by` (both now FKs to `user_accounts`; API-073 and API-078 accept JWT users only). No SYSTEM user is introduced; the R0 FK and NOT NULL are unchanged.
- `max_bytes` for the two server-produced purposes: `hr_documents.letter` 10 MiB, `data_io.export_file` 100 MiB — `[ASSUMPTION]` engineering limits (same classification as every other R1 upload-purpose size, §11.3; not a business, legal or vendor value).
- Idempotency: `storeGenerated` reuses an existing non-terminal object for the same owner ref instead of initiating a second one.
- Tests: TEST-082 (lifecycle), TEST-051, TEST-011 updated.

## 18.3 Final Quality Bar

| Check | Result |
|---|---|
| All Blueprint features mapped | 51/51 (§2.1, §3.2; verified by PDF word coordinates twice) |
| No unauthorized scope | out-of-scope items limited to hooks/columns (§2.2); TEST-080 guards R0 |
| Dependencies validated | closed set R0+R1; slice graph acyclic (§17) |
| DB complete | 83 catalog entries, 82 tables, 247 physical objects (mechanical count) + patches |
| APIs complete | 102 R1 routes + reused R0 routes; error codes §7.4 |
| Backend / events / queues | 11 domains, 21 state machines, EVT-001..033, JOB-001..029 (verified 33/33, 29/29); frozen queue classes only |
| Frontend / mobile | §12.1 routes per persona; PWA; native mobile N/A (R3) |
| Integrations | Razorpay in/out, outbound webhooks, API keys, entity verification port, e-sign optional |
| Authorization / tenant isolation | §13.1 catalog; §6.3 + §15.2 matrices |
| Audit / observability / security | §13.4, §14.1, §13.3 (19 threats) |
| Migrations / rollback / deployment | 0101–0117 expand-only; flags; canary (§6.4, §14.5) |
| Testing / CI/CD | 82 tests, gates §15.3, traceability gate |
| Performance / failure behaviour | §14.2, §14.3 |
| ADRs / open decisions / risks | ADR-001..005 PROPOSED; OPEN-R1-01..08 + R0 items; RK-01..20 |
| Cross-release compatibility | §19 |
| Ownership / seeds / configuration | §5.1, §6.5, §6.6 |

Engineer-guess check — each question has a single answer location: table (§6.2), field (§6.2 DDL), API (§7.1), permission (§13.1), transaction (§8.3), lock (§8.2), event (§9.1), queue (§9.2), state (§5.2), error (§7.4), test (§15.1), audit (§13.4), tenant boundary (§6.3, §15.2), migration (§6.4), rollback (§6.4, §17), monitoring (§14.1), security rule (§13.3), dependency (§4.4, §17), implementation order (§17). Values that are not engineering's to decide are named OPEN decisions, not guesses.

---

# 19. Cross-Release Compatibility

## 19.1 Compatibility with R0 (`FC-R0-v1.0`, frozen)

R1 changes **no** frozen R0 contract. Every R1 touch point on R0 is classified:

| Area | R0 contract | R1 use | Classification |
|---|---|---|---|
| DB | R0 tables, columns, CHECKs, indexes, grants, roles, `search_path` pins (P3-PATCH-01), RLS template | new tables only; composite FKs **to** R0 tables (`persons`, `user_accounts`, `legal_entities`, `org_units`, `locations`, `cost_centres`, `workflow_*`, `storage_objects`, `delegations`, `custom_field_definitions`); no ALTER on R0 objects | reuse unchanged |
| DB values inside R0 CHECKs | `credential_mappings.credential_kind` (`API_KEY`, `DEEP_LINK_KEY`), `webhook_mappings.provider` (`razorpay`), `approval_requests.action_type` (`GRACE_EXTENSION`), `custom_field_definitions.entity` (`employees`, `leave_requests`, `tickets`), `person_pii.field_key` regex | used as already permitted | reuse unchanged |
| Extensions | DB-000 installs `btree_gist` | `ext` schema with PostGIS + btree_gin; no grant or `search_path` change on R0 roles | candidate compatible extension (LLD-R1-ADR-004) |
| Control allowlist | ADR-002 mechanism | R1 control tables listed in the allowlist file | candidate compatible extension (mechanism unchanged) |
| APIs | R0 routes, standards, error codes | new routes; R0 API-055 used with provider `razorpay` and a provider resolver (R1-F-06); R0 error codes reused | new R1 contract / reuse unchanged |
| Events | R0 EVT-001..022 schemas, envelope, registry | new events EVT-001..033 (R1); R1 consumers registered on R0 events (routing data, anticipated by R0 §19) | new R1 contract / reuse unchanged |
| Queues | 8 classes + DLQs, retry policy | no new class; fair-share inside `EnqueueService` without signature change | reuse unchanged |
| Permissions / roles / scopes | grammar, catalog, 7 system roles, 7 scopes, operator roles | new permission keys only (additive rows); granted to existing system roles; no new role or scope | candidate compatible extension (additive rows, R0 §19) |
| Capability matrix | 10 capabilities × states | used as is (`WRITE`, `DATA_EXPORT`, `OUTBOUND_NOTIFY_NONCRITICAL`, `OFFLINE_PUNCH_INGEST`) | reuse unchanged |
| Facades / ports | R0 §20 signatures | implementations for `ApproverResolverPort`, `AvailabilityPort`, `ReportingLinePort`, `NotificationPreferencePort`; **additive methods** `WorkflowFacade.createDelegation`, `CustomFieldFacade.project`, `StorageFacade.storeGenerated` (drives the unchanged R0 SO-01..SO-03 lifecycle server-side; no new storage transition — R1-P3-PATCH-04); additive internal API-key evaluation in `AuthorizationFacade` (signature unchanged); `TenantContext` unchanged (API keys use `SYSTEM` + `apikey:{id}`) | candidate compatible extensions (additive methods, R0 §19 "new methods additive") |
| Kernel | TenantTx, envelope, UUIDv7, MoneyString | new kernel port `EgressClient`, new primitive `DecimalString` | new R1 contract |
| Configuration | L0–L5 PROVISIONAL | new namespaces only | new R1 contract (on a PROVISIONAL base — RK-01) |
| Seeds | R0 ref seeds | additive rows (permissions, templates, upload purposes incl. `leave.attachment`, event registry, retention record types, FREE plan) | candidate compatible extension (additive) |
| Frontend | generated clients, N/N-1 | R1 routes in the same app; PWA | new R1 contract |

**Potential frozen-R0 conflicts:** none confirmed (the one found at the final approval-readiness check — server-generated objects bypassing the R0 scan, R1-F-16 — is resolved by R1-P3-PATCH-04). Conditional triggers that would become a conflict (and require R0 change control: ADR, compatibility analysis, new FC-R0 snapshot): the ADR-004 spike failing (needing a `search_path` change), btree_gin lacking `uuid` support (needing a CONF-R0-03 exception ADR), or any proposal to add a scope, system role, queue class, actor type or capability value.

## 19.2 Extension points for R2a … R5

| Area | R1 contract | Future use | Compatibility rule |
|---|---|---|---|
| Leave ledger | entry kinds, signs, `NUMERIC(10,4)`, `entry_key`, `effective_date`, `period_state` | R2a payroll input snapshot (LOP), R2b encashment (`ENCASHMENT` kind via CHECK expansion) | additive kinds only; no change to existing kinds' sign or meaning |
| Law 5 | `PeriodStateFacade` calls on every leave/punch mutation; `ArrearsRoutingPort.route(tx, item)` | R2a implements arrears routing | port signature frozen at R1 approval |
| Attendance punches | Blueprint §6.2 column set incl. `geo_point ext.geography(Point,4326)`, `device_id`, `device_seq`, `shift_id`, `quarantine_reason` | R2a AT-12/AT-14 populate geo; rostering adds `shift_id` FK (NOT VALID + VALIDATE); R3 devices FK and offline sync | no table rewrite; FKs added additively |
| `attendance_days` | derived, recomputable; `derivation_version` | R2a thresholds (half/full day), regularization compensating entries | new derivation version recomputes; schema additive |
| Employees / employment records | effective-dated timeline, `person_id` anchor, `CoreHrFacade` | R2a payroll, R2b exit/FnF, R3 talent | additive columns; employment types via CHECK expansion |
| Inbox | `inbox_items` projection, `InboxActionRegistry`, deep links | every later module that creates approvals or tasks [BP] §6.3; R5 bots (`/approve`) reuse the registry | new `ref_type`s registered additively |
| Ticket engine | tables, `ticket_type` (`REQUEST`), case membership, `TicketFacade` | R4 ITSM (`INCIDENT`, `PROBLEM`, `CHANGE`), facilities | CHECK expansion; membership semantics unchanged |
| Billing | `IBillingGateway`, invoices (`kind`), payments (`rail`), receivables kinds, plan versions, snapshots | BL-03 Rail 2 (methods + `RAIL2` already in CHECK), BL-05 e-invoice + credit notes (`CREDIT_NOTE` kind, IRN columns exist), BL-06 TDS kinds, BL-07/08 metering, BL-10 Stripe | additive methods/kinds; issued invoices immutable |
| Import framework | `import_jobs` kinds (all Blueprint kinds already in CHECK), `ImportKindHandler` | R2a salary structures, opening balances, YTD, PF/UAN, assets, loans | handlers registered per release |
| Webhooks / API keys | public payload schemas `v1`, signature `v1=`, API-key principal | integrators; R5 bots via `EgressClient` | new payload versions in parallel ≥ 6 months |
| Errors / APIs | R1 codes and routes | all | codes immutable; breaking change → `/api/v2` |
| Mobile | PWA uses HTTP path | R3 native app, offline punch sync (`client_event_id`, `monotonic_offset_ms`) | same APIs; sync endpoint added in R3 |
| Configuration | R1 namespaces | later modules | additive keys; L0 defaults may change only with ADR if semantics change |

**Frozen Contract Immutability:** once `FC-R1-v1.0` is approved and frozen, later releases MUST NOT silently rename, remove, change semantics or meaning, make required fields incompatible, or alter event or permission meaning. A change needs ADR, compatibility analysis, migration, versioning, deprecation, impact analysis, Master Index update and a new snapshot (master prompt §19).

---

# 20. Frozen Cross-Release Contract Snapshot & Master Index

**Snapshot `FC-R1-v1.0` — status: FROZEN (2026-12-02, Architecture Owner approval).** Provisional portions stay provisional (Frozen Configuration Contracts / Seed contracts below and `FROZEN_CONTRACTS.md`): OPEN-R1-07, OPEN-R1-08, OPEN-R1-02, OPEN-R1-04, OPEN-R0-06. The configuration namespaces are frozen because CONFIG-HIERARCHY was approved. Previous status: FROZEN-PENDING-APPROVAL. Nothing below is frozen until the Architecture Owner approves this LLD; until then R1 is DRAFT. R1-P3-PATCH-01..03 are applied in this snapshot. `FC-R0-v1.0` stays FROZEN and is not repeated here.

## Frozen Tables & PKs

```text
LLD-R1-DB-001 app.employees(tenant_id, id) [tenant]
LLD-R1-DB-002 app.employment_records(tenant_id, id) [tenant]
LLD-R1-DB-003 app.directory_entries(tenant_id, employee_id) [tenant]
LLD-R1-DB-004 app.custom_field_values(tenant_id, entity, entity_id, field_id) [tenant]
LLD-R1-DB-005 app.onboarding_templates(tenant_id, id) [tenant]
LLD-R1-DB-006 app.onboarding_cases(tenant_id, id) [tenant]
LLD-R1-DB-007 app.onboarding_tasks(tenant_id, id) [tenant]
LLD-R1-DB-008 app.probation_reviews(tenant_id, id) [tenant]
LLD-R1-DB-009 app.data_change_requests(tenant_id, id) [tenant]
LLD-R1-DB-010 app.leave_types(tenant_id, id) [tenant]
LLD-R1-DB-011 app.leave_policies(tenant_id, id) [tenant]
LLD-R1-DB-012 app.leave_policy_versions(tenant_id, id) [tenant]
LLD-R1-DB-013 app.leave_policy_assignments(tenant_id, id) [tenant]
LLD-R1-DB-014 app.leave_requests(tenant_id, id) [tenant]
LLD-R1-DB-015 app.leave_ledger_entries(tenant_id, id, posted_on) [tenant partitioned RANGE(posted_on) monthly]
LLD-R1-DB-016 app.leave_ledger_keys(tenant_id, entry_key) [tenant]
LLD-R1-DB-017 app.leave_balances(tenant_id, employee_id, leave_type_id) [tenant]
LLD-R1-DB-018 app.leave_accrual_runs(tenant_id, id) [tenant]
LLD-R1-DB-019 app.holiday_calendars(tenant_id, id) [tenant]
LLD-R1-DB-020 app.holidays(tenant_id, id) [tenant]
LLD-R1-DB-021 app.holiday_calendar_assignments(tenant_id, id) [tenant]
LLD-R1-DB-022 app.optional_holiday_selections(tenant_id, id) [tenant]
LLD-R1-DB-023 app.attendance_punches(tenant_id, id, shift_date) [tenant partitioned RANGE(shift_date) monthly]
LLD-R1-DB-024 app.attendance_punch_keys(tenant_id, client_event_id) [tenant]
LLD-R1-DB-025 app.attendance_days(tenant_id, employee_id, work_date) [tenant]
LLD-R1-DB-026 app.inbox_items(tenant_id, id) [tenant]
LLD-R1-DB-027 app.deep_link_tokens(tenant_id, id) [tenant]
LLD-R1-DB-028 app.out_of_office_windows(tenant_id, id) [tenant]
LLD-R1-DB-029 app.request_index(tenant_id, id) [tenant]
LLD-R1-DB-030 app.ticket_queues(tenant_id, id) [tenant]
LLD-R1-DB-031 app.ticket_queue_members(tenant_id, queue_id, user_account_id) [tenant]
LLD-R1-DB-032 app.request_categories(tenant_id, id) [tenant]
LLD-R1-DB-033 app.request_form_versions(tenant_id, id) [tenant]
LLD-R1-DB-034 app.tickets(tenant_id, id) [tenant]
LLD-R1-DB-035 app.ticket_counters(tenant_id, prefix) [tenant]
LLD-R1-DB-036 app.ticket_comments(tenant_id, id) [tenant]
LLD-R1-DB-037 app.ticket_events(tenant_id, id) [tenant]
LLD-R1-DB-038 app.ticket_case_members(tenant_id, ticket_id, user_account_id) [tenant]
LLD-R1-DB-039 app.policies(tenant_id, id) [tenant]
LLD-R1-DB-040 app.policy_versions(tenant_id, id) [tenant]
LLD-R1-DB-041 app.policy_ack_requests(tenant_id, id) [tenant]
LLD-R1-DB-042 app.policy_acknowledgments(tenant_id, id) [tenant]
LLD-R1-DB-043 app.document_templates(tenant_id, id) [tenant]
LLD-R1-DB-044 app.document_template_versions(tenant_id, id) [tenant]
LLD-R1-DB-045 app.generated_letters(tenant_id, id) [tenant]
LLD-R1-DB-046 app.employee_documents(tenant_id, id) [tenant]
LLD-R1-DB-047 app.announcements(tenant_id, id) [tenant]
LLD-R1-DB-048 app.import_jobs(tenant_id, id) [tenant]
LLD-R1-DB-049 app.import_batches(tenant_id, id) [tenant]
LLD-R1-DB-050 app.import_row_results(tenant_id, job_id, row_no) [tenant]
LLD-R1-DB-051 app.export_jobs(tenant_id, id) [tenant]
LLD-R1-DB-052 app.api_keys(tenant_id, id) [tenant]
LLD-R1-DB-053 app.webhook_subscriptions(tenant_id, id) [tenant]
LLD-R1-DB-054 app.webhook_deliveries(tenant_id, id) [tenant]
LLD-R1-DB-055 app.notification_preferences(tenant_id, user_account_id, category, channel) [tenant]
LLD-R1-DB-056 control.billing_plans(code) [control]
LLD-R1-DB-057 control.billing_plan_versions(id) [control]
LLD-R1-DB-058 control.billing_accounts(tenant_id) [control]
LLD-R1-DB-059 control.subscriptions(id) [control]
LLD-R1-DB-060 control.mandates(id) [control]
LLD-R1-DB-061 control.invoice_number_series(supplier_entity_id, fiscal_year) [control]
LLD-R1-DB-062 control.invoices(id) [control]
LLD-R1-DB-063 control.invoice_lines(invoice_id, line_no) [control]
LLD-R1-DB-064 control.payments(id) [control]
LLD-R1-DB-065 control.payment_allocations(id) [control]
LLD-R1-DB-066 control.receivables_ledger(id) [control]
LLD-R1-DB-067 control.billable_snapshots(tenant_id, snapshot_date) [control]
LLD-R1-DB-068 control.gateway_events(provider, event_id) [control]
LLD-R1-DB-069 control.dunning_cases(id) [control]
LLD-R1-DB-070 control.free_tier_claims(entity_type, entity_ref) [control]
LLD-R1-DB-071 control.signup_requests(id) [control]
LLD-R1-DB-072 control.tenant_health_snapshots(tenant_id, captured_at) [control]
LLD-R1-DB-073 ref.request_category_templates(code) [global]
LLD-R1-DB-074 ref.import_templates(code) [global]
LLD-R1-DB-075 ref.webhook_event_types(event_type, event_version) [global]
LLD-R1-DB-076 ref.person_pii_fields(field_key) [global]
LLD-R1-DB-077 ref.gst_states(state_code) [global]
LLD-R1-DB-078 app.employee_number_series(tenant_id, series_key) [tenant]
LLD-R1-DB-079 control.billing_tax_rates(id) [control]
LLD-R1-DB-080 control.billing_supplier_entities(id) [control]
LLD-R1-DB-081 control.billing_reconciliation_items(id) [control]
LLD-R1-DB-082 control.billing_adjustment_requests(id) [control]
LLD-R1-DB-000: schema ext (owner migrator; USAGE to app_rw, analytics_ro); extensions postgis, btree_gin in ext
Patched columns: app.leave_policies.code CHECK '^[a-z][a-z_]{1,40}$' (R1-P3-PATCH-01); app.tickets.requester_user_id NULL allowed (R1-P3-PATCH-02); app.generated_letters.requested_by_user_id uuid NOT NULL FK user_accounts, app.import_jobs.requested_by / app.export_jobs.requested_by FK user_accounts, app.probation_reviews reviewer_user_id FK + CHECK (R1-P3-PATCH-04)
Partition children: app.leave_ledger_entries_yYYYYmMM, app.attendance_punches_yYYYYmMM (+ _default), RLS block on each
```

## Frozen Module Facades

```text
CoreHrFacade.getEmployee(ctx, employeeId): EmployeeDto
CoreHrFacade.employeeByPerson(ctx, personId, legalEntityId?): EmployeeRef | null
CoreHrFacade.getEmploymentAsOf(ctx, employeeId, asOf: IsoDate): EmploymentRecordDto | null
CoreHrFacade.countBillable(ctx, date: IsoDate): { active, billable, excluded24h, exitedStillBillable, ruleVersion }
CoreHrFacade.mergeData(ctx, employeeId, fields: string[]): Record<string, string>          // letters; Class A values only in memory
ReportingLinePort (R0 port, R1 impl): managerOf(ctx, personId, levels, asOf) · managerChain(ctx, personId, asOf, maxDepth=15) ·
  directReports(ctx, personId, asOf) · isInReports(ctx, managerPersonId, subjectPersonId, asOf)
ApproverResolverPort.manager(ctx, subjectPersonId, levels)            // R0 signature, R1 implementation
AvailabilityPort.isAvailable(ctx, personId, at)                        // R0 signature, R1 implementation (leave + OOO)
NotificationPreferencePort.isEnabled(ctx, userId, category, channel)   // R0 signature, R1 implementation
LeaveFacade.balances(ctx, employeeId, asOf?): LeaveBalanceDto[]
LeaveFacade.onLeave(ctx, personId, at): boolean
LeaveFacade.leaveOn(ctx, employeeId, date): { requestId, leaveTypeId, part, isPaid } | null
LeaveFacade.daysTaken(ctx, personId, from, to, leaveTypeIds?): DecimalString
LeaveFacade.decide(ctx, requestId, decision: APPROVE|REJECT|RETURN, comment?): LeaveRequestDto
LeaveFacade.summaryFor(ctx, requestId): InboxSummary
LeaveLedger.post(tx, entry: LedgerEntryInput): { entryId, replayed: boolean }        // leave-internal; the only ledger writer
AttendanceFacade.calendarFor(ctx, locationId, year): HolidayCalendarView
AttendanceFacade.today(ctx, employeeId): AttendanceTodayDto
AttendanceFacade.daysFor(ctx, employeeId, period: IsoDate): AttendanceDayDto[]
InboxFacade.oooActive(ctx, userId, at): boolean
InboxActionRegistry.register(refType, handler: { actions[], execute(ctx, refId, action, comment?) })
TicketFacade.create(ctx, input) · transition(ctx, ticketId, target, note?) · comment(ctx, ticketId, input) · get(ctx, ticketId) · approve(ctx, ticketId, decision)
PolicyFacade.isAcknowledged(ctx, personId, policyId): boolean
HrDocumentsFacade.requestLetter(tx, { employeeId, templateKind, locale, reason, sourceRefId }): LetterId
BillingFacade.account(ctx) · subscription(ctx) · checkout(ctx, req) · changePlan(ctx, req) · invoices(ctx, page) · usage(ctx, period)
ImportKindHandler { kind, templateSchema, validate(ctx, rows), apply(tx, batch), rollback(tx, batch) }  // registry
ArrearsRoutingPort.route(tx, item: { personId, sourcePeriod, component, quantity|amount, reason, sourceRef }): Promise<void>  // R2a implementation
BillableExitPort.stillBillable(ctx, personId, date): boolean      // R1 temporary binding pending OPEN-R1-07
EntityVerificationPort.verify({ type, ref, evidenceObjectKey? }): VERIFIED | REJECTED | PENDING_REVIEW
IBillingGateway (§5.4.9 signature)
EgressClient.post(url, body: Buffer, headers, { timeoutMs, maxResponseBytes }): { status, headers }   // kernel; the only path to tenant-supplied URLs
Additive R0 facade methods (R0 signatures unchanged):
  WorkflowFacade.createDelegation(tx, { delegatorUserId, delegateUserId, startsAt, endsAt, definitionKeys: string[] | null }): DelegationId
  CustomFieldFacade.project(tx, entity, entityId, values: Record<string, unknown>): void
  StorageFacade.storeGenerated(ctx, { purpose, ownerRef, contentType, sizeBytes, sha256, createdByUserId, body: Readable }): ObjectId
      // server-side driver of the unchanged R0 lifecycle SO-01 → SO-02 → R0 scan → SO-03; PROMOTED only via R0 scan; idempotent per ownerRef (R1-P3-PATCH-04)
  AuthorizationFacade.check(…) — unchanged signature; additionally evaluates API-key principals (SYSTEM, apikey:{id})
```

## Frozen Events

```text
core_hr.employee.hired.v1  core_hr.employment.changed.v1  core_hr.employee.exited.v1  core_hr.reporting_line.changed.v1
core_hr.task.assigned.v1  core_hr.onboarding_case.completed.v1  core_hr.probation.decided.v1 (payload incl. reviewerUserId, R1-P3-PATCH-04)  core_hr.data_change.decided.v1
leave.request.submitted.v1  leave.request.decided.v1  leave.request.cancelled.v1  leave.ledger.posted.v1  leave.policy.published.v1
attendance.punch.recorded.v1  attendance.holiday_calendar.published.v1
tickets.ticket.created.v1  tickets.ticket.status_changed.v1  tickets.ticket.assigned.v1  tickets.ticket.commented.v1
policy.version.published.v1  policy.acknowledgment.recorded.v1  policy.ack_request.created.v1
hr_documents.letter.generated.v1  comms.announcement.published.v1  data_io.import.completed.v1  data_io.export.ready.v1
integrations.webhook.disabled.v1
billing.subscription.changed.v1  billing.invoice.issued.v1  billing.invoice.overdue.v1  billing.payment.received.v1
billing.billable_snapshot.recorded.v1  billing.signup.completed.v1                     (billing.* via control outbox)
Payload schemas: §9.1 (IDs + Class C only). Envelope: R0 JobEnvelope v1 unchanged. Queues: R0 classes only.
Jobs: LLD-R1-JOB-001..029 names as §9.2.
Outbound webhook contract: POST JSON {id, type, version, occurredAt, tenantId, data}; headers EMS-Webhook-Id, EMS-Webhook-Timestamp,
  EMS-Signature: v1=hex(HMAC-SHA256(secret, timestamp + "." + body)); public types per ref.webhook_event_types.
```

## Frozen Permissions / Entitlements

```text
Permissions (new, since_release R1): core_hr.employee.{read,write,exit} core_hr.pii.reveal core_hr.directory.read core_hr.org_chart.read
  core_hr.team.read core_hr.onboarding.{read,write} core_hr.probation.{read,write} core_hr.data_change.read
  leave.type.write leave.policy.{read,write,publish} leave.balance.read leave.ledger.read leave.adjustment.write
  leave.request.{read,write_on_behalf,rollback} leave.calendar.read leave.accrual.run
  attendance.punch.{create,read} attendance.monthly.read attendance.calendar.{write,publish}
  tickets.queue.manage tickets.category.write tickets.ticket.{read,work,create_on_behalf} tickets.case.manage
  policy.policy.{write,publish} policy.ack.{read,waive}
  hr_documents.template.write hr_documents.letter.{generate,issue} hr_documents.document.{read,write}
  comms.announcement.{write,publish} data_io.import.run data_io.export.run data_io.report.read
  integrations.api_key.manage integrations.webhook.manage billing.account.manage billing.subscription.manage billing.invoice.read
Role grants: §13.1 (existing R0 system roles only). Scopes: R0 set (REPORTS filled by ReportingLinePort). SoD: runtime guards §11.1.
Entitlements: provisional mapping CORE_HR / LEAVE / ATTENDANCE (§13.1) — OPEN-R1-02; FREE plan = CORE_HR, LEAVE, ATTENDANCE (provisional),
  quota max_active_employees = 25 [BP] §4.1.
```

## Frozen Errors / API Paths

```text
Errors (new, §7.4): AUTH_DEEP_LINK_INVALID; DOMAIN_LEAVE_INSUFFICIENT_BALANCE, DOMAIN_LEAVE_OVERLAP, DOMAIN_LEAVE_NOT_ELIGIBLE,
  DOMAIN_LEAVE_RULE_VIOLATION, DOMAIN_LEAVE_CANCEL_WINDOW, DOMAIN_PERIOD_ROUTING_UNAVAILABLE, DOMAIN_REPORTING_CYCLE,
  DOMAIN_REPORTING_DEPTH, DOMAIN_EMPLOYEE_HAS_ACTIVITY, DOMAIN_TASK_PRECONDITION, DOMAIN_CALENDAR_NOT_DRAFT,
  DOMAIN_HOLIDAY_QUOTA_EXCEEDED, DOMAIN_IMPORT_KIND_NOT_AVAILABLE, DOMAIN_IMPORT_NOT_VALIDATED, DOMAIN_ROLLBACK_BLOCKED,
  DOMAIN_VERSION_IMMUTABLE, DOMAIN_TICKET_NOT_MEMBER (internal; wire = NOT_FOUND_RESOURCE), DOMAIN_BILLING_ACCOUNT_INCOMPLETE,
  DOMAIN_BILLING_TAX_CONFIG_MISSING, DOMAIN_BILLING_RAIL_NOT_ALLOWED, DOMAIN_BILLING_PLAN_CHANGE_INVALID, CONFLICT_SUBSCRIPTION_EXISTS,
  CONFLICT_BANK_REFERENCE_DUPLICATE, VALIDATION_WEBHOOK_URL_REJECTED, INTEGRATION_GATEWAY_REJECTED, RATE_LIMIT_SIGNUP
  (+ all R0 codes, unchanged)
API paths (LLD-R1-API-001..102, as §7.1):
API-001 GET, POST /api/v1/employees
API-002 GET, PATCH /api/v1/employees/{id}
API-003 GET /api/v1/employees/{id}/employment-records
API-004 POST /api/v1/employees/{id}/employment-changes
API-005 POST /api/v1/employees/{id}/exit, /exit/cancellation, /void
API-006 POST /api/v1/employees/{id}/pii-reveal
API-007 GET /api/v1/directory
API-008 GET /api/v1/org-chart
API-009 GET, PATCH /api/v1/me/profile
API-010 GET, POST /api/v1/data-change-requests
API-011 GET, POST /api/v1/data-change-requests/{id}[/withdrawal]
API-012 GET, POST, PUT, POST /api/v1/onboarding/templates[/{id}][/publish]
API-013 GET, POST /api/v1/onboarding/cases
API-014 GET /api/v1/onboarding/cases/{id}
API-015 POST /api/v1/onboarding/tasks/{id}/completion, /waiver, /reopen
API-016 GET, POST /api/v1/probation-reviews
API-017 POST /api/v1/probation-reviews/{id}/recommendation
API-018 GET /api/v1/team/dashboard
API-019 GET /api/v1/team/members
API-020 GET, POST, PATCH /api/v1/leave/types[/{id}]
API-021 GET, POST; POST; PUT; POST /api/v1/leave/policies; /{id}/versions; /api/v1/leave/policy-versions/{id}; /{id}/publish
API-022 GET, POST, POST /api/v1/leave/policy-assignments[/{id}/end]
API-023 GET /api/v1/leave/balances
API-024 GET /api/v1/leave/ledger
API-025 POST /api/v1/leave/adjustments
API-026 POST /api/v1/leave/requests/quote
API-027 GET, POST /api/v1/leave/requests
API-028 GET, PATCH /api/v1/leave/requests/{id}
API-029 POST /api/v1/leave/requests/{id}/resubmission, /withdrawal
API-030 POST /api/v1/leave/requests/{id}/cancellation
API-031 POST /api/v1/leave/requests/{id}/rollback
API-032 POST /api/v1/leave/requests/{id}/decision
API-033 GET /api/v1/leave/team-calendar
API-034 GET, POST /api/v1/leave/accrual-runs
API-035 POST /api/v1/attendance/punches
API-036 GET /api/v1/attendance/punches
API-037 GET /api/v1/attendance/monthly
API-038 GET, POST, PATCH /api/v1/holiday-calendars[/{id}]
API-039 PUT, POST, POST /api/v1/holiday-calendars/{id}/holidays; /publish; /revisions
API-040 GET, PUT /api/v1/holiday-calendar-assignments
API-041 GET; POST, DELETE /api/v1/me/holidays; /api/v1/me/optional-holidays/{holidayId}
API-042 GET /api/v1/inbox
API-043 POST /api/v1/inbox/bulk-action
API-044 GET /api/v1/inbox/counts
API-045 GET, POST, DELETE /api/v1/me/out-of-office[/{id}]
API-046 GET /api/v1/deep-links/{token}
API-047 POST /api/v1/deep-links/{token}/execute
API-048 GET /api/v1/me/requests
API-049 GET /api/v1/me/dashboard
API-050 GET, POST, PATCH, PUT /api/v1/ticket-queues[/{id}][/members]
API-051 GET, POST, PATCH /api/v1/request-categories[/{id}]
API-052 POST; PUT; POST /api/v1/request-categories/{id}/form-versions; /api/v1/request-form-versions/{id}; /{id}/publish
API-053 GET /api/v1/catalog
API-054 GET, POST /api/v1/tickets
API-055 GET /api/v1/tickets/{id}
API-056 POST /api/v1/tickets/{id}/transitions, /assignment, /priority
API-057 GET, POST /api/v1/tickets/{id}/comments
API-058 GET /api/v1/tickets/{id}/events
API-059 GET, PUT /api/v1/tickets/{id}/case-members
API-060 GET, POST, PATCH /api/v1/policies[/{id}]
API-061 POST; PUT /api/v1/policies/{id}/versions; /api/v1/policy-versions/{id}
API-062 POST /api/v1/policy-versions/{id}/submission, /publication, /retirement
API-063 POST /api/v1/policy-versions/{id}/acknowledgments
API-064 GET /api/v1/policy-versions/{id}/acknowledgment-report
API-065 GET; POST /api/v1/me/policies; /api/v1/policy-ack-requests/{id}/waiver
API-066 GET, POST; POST; PUT; POST /api/v1/document-templates[/{id}]; /{id}/versions; /api/v1/document-template-versions/{id}; /{id}/publish
API-067 POST /api/v1/document-template-versions/{id}/preview
API-068 GET, POST /api/v1/letters
API-069 GET, POST, POST /api/v1/letters/{id}[/issue][/discard]
API-070 GET, POST, DELETE /api/v1/me/documents[/{id}]; /api/v1/employees/{id}/documents
API-071 GET, POST, PATCH, POST /api/v1/announcements[/{id}][/publication | /withdrawal]
API-072 GET /api/v1/me/announcements
API-073 GET, POST /api/v1/imports
API-074 GET /api/v1/imports/{id}[/rows]
API-075 POST /api/v1/imports/{id}/application; /api/v1/imports/{id}/batches/{batchId}/rollback
API-076 GET /api/v1/import-templates
API-077 GET /api/v1/reports/{reportKey}
API-078 POST, GET /api/v1/exports[/{id}]
API-079 GET, POST, POST, DELETE /api/v1/integrations/api-keys[/{id}/rotation][/{id}]
API-080 GET, POST, PATCH, DELETE, POST /api/v1/integrations/webhooks[/{id}][/test][/secret-rotation]
API-081 GET, POST /api/v1/integrations/webhooks/{id}/deliveries[/{deliveryId}/redelivery]
API-082 GET /api/v1/integrations/event-types
API-083 GET, PUT /api/v1/me/notification-preferences
API-084 GET /api/v1/billing/plans
API-085 GET, PUT /api/v1/billing/account
API-086 POST /api/v1/billing/checkout
API-087 GET, POST /api/v1/billing/subscription[/changes]
API-088 GET /api/v1/billing/invoices[/{id}][/pdf]
API-089 GET /api/v1/billing/usage
API-090 POST /api/v1/public/signups
API-091 POST /api/v1/public/signups/{id}/email-verification
API-092 POST /api/v1/public/signups/{id}/evidence
API-093 GET /api/v1/platform/tenants/{id}/usage
API-094 GET, POST, POST, POST /api/v1/platform/billing/plans[/{code}/versions][/plan-versions/{id}/publication]
API-095 GET /api/v1/platform/billing/subscriptions, /api/v1/platform/tenants/{id}/billing
API-096 POST, POST, POST /api/v1/platform/billing/invoices[/{id}/issue][/{id}/discard]
API-097 POST /api/v1/platform/billing/payments
API-098 POST /api/v1/platform/billing/dunning-cases/{id}/grace-extensions
API-099 GET, POST /api/v1/platform/billing/reconciliation[/items/{id}/resolution]
API-100 GET, POST /api/v1/platform/signups[/{id}/verification-decision]
API-101 GET /api/v1/platform/health[/tenants/{id}]
API-102 GET, POST, POST /api/v1/platform/billing/settings/{supplier-entities | tax-rates}[/{id}/approval]
Reused R0 routes: R0 API-030/031, 041, 043, 047..052, 053, 055 (provider razorpay), 059/060.
```

## Frozen Configuration Contracts

```text
Namespaces (§6.6): locale, core_hr, leave, attendance, tickets, inbox, exports, platform.concurrency, billing (+ core_hr.directory.show_work_email)
  — all resting on the R0 §6.6 hierarchy, which is PROVISIONAL (CONFIG-HIERARCHY): these entries freeze only after that decision.
Schemas: LeavePolicyRulesV1 (§5.4.2), RequestFormSchemaV1 (§5.4.5), AudienceRuleV1 and DecimalString (§7.2), onboarding template task schema (§6.2.2).
Workflow definition keys: leave.request_{policyCode}, leave.cancel_{policyCode} (R1-P3-PATCH-01), core_hr.probation_review,
  core_hr.data_change_approval, policy.version_approval, tickets.request_approval.
Feature flags (operational, §14.5): billing.checkout.enabled, billing.rail1.enabled, signup.public.enabled, integrations.webhooks.enabled,
  integrations.api_keys.enabled, inbox.deep_links.enabled, pwa.enabled, imports.kind.*.enabled.
Rule versions: billable rule BILLABLE-1; GST rounding rule GST-LINE-HALFUP-2 ([ASSUMPTION], OPEN-R1-04).
```

## Frozen Seed / Reference Contracts

```text
ref.person_pii_fields (field keys and classes) · ref.gst_states (structure; values after OPEN-R1-04 review) · ref.request_category_templates ·
ref.import_templates (EMS native; competitor formats per OPEN-R1-08) · ref.webhook_event_types ·
ref.upload_purposes R1 rows: core_hr.data_change_proof, hr_documents.employee_document, hr_documents.letter, tickets.attachment,
  policy.document, data_io.import_file, data_io.export_file, leave.attachment (added in Part 2, §11.3) ·
ref.notification_templates R1 keys (§11.2, incl. inbox.daily_digest) · ref.event_registry rows EVT-001..033 ·
ref.permissions R1 rows + system-role grants (§13.1) · ref.retention_policies record types policy_documents, import_records,
  inbox_operational (values SEED, OPEN-R0-06) · control.billing_plans FREE + its plan version (price 0, quota 25 [BP]).
No GST rate, SAC code, price, retention value, statutory leave entitlement or holiday list is part of any seed.
```

## Frozen ADRs

```text
LLD-R1-ADR-001 … LLD-R1-ADR-005 — PROPOSED (not approved). They become part of FC-R1-v1.0 only on Architecture Owner approval.
LLD-R0-ADR-001 … 010 — APPROVED (R0), consumed unchanged.
```

## Frozen Cross-Release Constraints

```text
1. All R0 constraints (FC-R0-v1.0 §20, 1–12) remain binding.
2. Leave ledger and punches are append-only; corrections are compensating rows; every posting carries a unique registry key.
3. Leave balance = Σ ledger; leave_balances is a projection updated in the same TenantTx and verifiable from the ledger.
4. Every leave/attendance mutation calls PeriodStateFacade and routes non-OPEN periods through ArrearsRoutingPort (never edits history).
5. attendance_punches keeps the Blueprint §6.2 column set; geo_point is ext.geography(Point,4326); no role search_path change.
6. No new authorization scope, system role, queue class, actor type or capability value without R0 change control.
7. Confidential ticket content is reachable only through the tickets repository predicate (case membership).
8. Billing state lives in the control plane; tenant-plane data reaches it only through signed per-tenant jobs and separate transactions.
9. Issued invoices, payments, allocations and receivable entries are immutable; corrections are new rows (credit notes from BL-05).
10. No money or leave quantity as JS number; MoneyString / DecimalString on every wire.
11. Tenant-supplied URLs are called only through EgressClient (SSRF controls).
12. Deep links: single use, ≤ 24 h, one item + one action, bound user, step-up for high-risk actions.
13. Webhook and event payloads carry IDs and Class C facts only; confidential tickets are never emitted externally.
14. Business, legal, tax, pricing, retention and vendor values are configuration owned by named humans (OPEN decisions), never code.
```

## Master Index

`Docs/master/EMS_LLD_Master_Index.md` R1 row (updated with this snapshot):

| Release | Status | Version | Scope | Feature IDs | Dependencies | Prerequisites | Design Decisions | Unresolved Decisions | Cross-Release Dependencies | Traceability | Implementation Readiness |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R1 | LLD COMPLETE (Sections 1–20) — DRAFT, NOT APPROVED; FC-R1-v1.0 FROZEN-PENDING-APPROVAL | 1.0 | Core HR, leave, basic attendance, tickets, billing, free tier | 51 (verified) | R0 | FC-R0-v1.0 (unchanged); R0 release gate for implementation | LLD-R1-ADR-001..005 PROPOSED; R1-P3-PATCH-01..04 | CONFIG-HIERARCHY; OPEN-R1-01..08; OPEN-R0-01, -03, -06, -07 | R2a: ArrearsRoutingPort, ledger, punches, billing extensions; R4: ticket engine | 51/51 features, 118 REQ, 51 TRC, 82 tests | NOT READY — awaiting Architecture Owner approval; then R0 release gate |

## Contract Integrity Check

| Check | Result |
|---|---|
| Unstable IDs | none: all R1 IDs registered in `CURRENT_STATE.md` (REQ-R1-001..118, TRC-R1-001..051, DOM 001–011, DB 000–082, API 001–102, EVT 001–033, JOB 001–029, TEST 001–082, SEC 001–019, ADR 001–005, SLC 01–15, RK 01–20, RB-R1 01–05, R1-P3-PATCH 01–04); working IDs AD-01..06 mapped and retired |
| Contradictory contracts | R1-F-01..03 conflicts between earlier text and design resolved by patches; patched values listed above |
| Undocumented breaking changes | none; TEST-080 enforces zero R0 change |
| Unresolved ownership | none: every table has one owning module (§5.1), every OPEN decision a named owner |
| Silent semantic changes | none: additive R0 facade methods and consumer registrations listed explicitly (§19.1) |

## RELEASE COMPLETION CHECKPOINT

State files updated at this checkpoint: `CURRENT_STATE.md`, `progress.md`, `NEXT_ACTIONS.md`, `BLOCKERS.md`, `FROZEN_CONTRACTS.md` (FC-R1-v1.0 row, FROZEN-PENDING-APPROVAL), `DB_CONTRACTS.md` / `API_CONTRACTS.md` / `EVENT_CONTRACTS.md` (R1 pointer rows), `ADR-INDEX.md`, `TRACEABILITY_MATRIX.md`, `EMS_LLD_Master_Index.md`. `ERRATA.md`: no ERRATA-R1 entry (R1-P3-PATCH-01..03 are in-document patches before approval, like R0 P3-PATCH). Open decisions, conflicts (none new), blockers (none Tier-1) and stable-ID allocations recorded.

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R1-P4 (correction pass)

```text
CHECKPOINT

Checkpoint ID: CKPT-R1-P3
Current Release: R1 — LLD COMPLETE (Sections 1–20), DRAFT, NOT APPROVED, NOT FROZEN
Completed Sections: 1–20
Pending Sections: none (approval pending)
Allocated in Part 3: R1-P3-PATCH-01..03; RK-18..20; TEST-001..080 specified (§15.1)
Frozen Decisions: none for R1 until approval. FC-R1-v1.0 = FROZEN-PENDING-APPROVAL. FC-R0-v1.0 unchanged and FROZEN
Open Decisions: CONFIG-HIERARCHY (PROVISIONAL); OPEN-R1-01..08; OPEN-R0-01, -02 (vendor), -03, -06, -07; OPEN-R2a-01, -02;
  LLD-R1-ADR-001..005 PROPOSED
Conflicts: none new (CONF-R1-01/02 ACCEPTED; CONF-R0-13 addressed for R1 by ADR-005, PROPOSED)
Blockers: none Tier-1
Exact next action: Architecture Owner review and explicit approval (or change requests) of EMS_LLD_R1_v1.0.md,
  LLD-R1-ADR-001..005, FC-R1-v1.0 and the CONFIG-HIERARCHY decision. No implementation; R0 S00 stays paused until the
  Architecture Owner instructs otherwise. Next release design (R2a) only on "Proceed with R2a" after that.
```

**Session Handoff Manifest**

| Item | Value |
|---|---|
| Authoritative files | `Docs/master/EMS_LLD_R1_v1.0.md` (this document), `Docs/architecture/CURRENT_STATE.md`, `Docs/execution/{progress,NEXT_ACTIONS,BLOCKERS}.md`, `Docs/contracts/FROZEN_CONTRACTS.md`, `Docs/decisions/ADR-INDEX.md`, `Docs/traceability/TRACEABILITY_MATRIX.md`, `Docs/master/EMS_LLD_Master_Index.md` |
| R0 | APPROVED, FC-R0-v1.0 FROZEN, implementation paused (sequencing decision 2026-12-02) |
| R1 | LLD complete, DRAFT; awaiting approval |
| Next free IDs | REQ-R1-119, TRC-R1-052, LLD-R1-DOM-012, DB-083, API-103, EVT-034, JOB-030, TEST-083, SEC-020, ADR-006, RK-21, RB-R1-06, R1-P3-PATCH-05, OPEN-R1-09, CONF-R1-03, ERRATA-R1-01 |
| Resume rule | read CURRENT_STATE.md first; never regenerate R0 or R1 Sections; changes after approval go through ERRATA-R1 + new snapshot |

```text
R1 LLD COMPLETE — PROJECT STATE CHECKPOINTED — DRAFT, awaiting Architecture Owner approval of R1 (FC-R1-v1.0 FROZEN-PENDING-APPROVAL); 'Proceed with R2a' only after approval
```

---

## Correction pass — R1-P3-PATCH-04 (final approval-readiness check, 2026-12-02)

Applied: R1-P3-PATCH-04 (§18.2) resolving R1-F-16 (HIGH, frozen-R0 storage lifecycle); consistency cleanup of PATCH-01 (stale shared workflow keys and the DB-011 regex replaced in §4.6, §5.2.5, §5.4.2, §6.2.3, §11.1), PATCH-02 (DB-034 DDL, TK-T01, TEST-081), PATCH-03 (§9.1 EVT-028..031 consumers), `leave.attachment` in §6.5. No R0 file or frozen R0 contract changed. `FC-R1-v1.0` stays FROZEN-PENDING-APPROVAL; LLD-R1-ADR-001..005 stay PROPOSED; OPEN-R1-07 / OPEN-R1-08 stay OPEN and slice-gated (SLC-R1-13 / SLC-R1-14).

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R1-APPROVAL

```text
CHECKPOINT

Checkpoint ID: CKPT-R1-P4
Current Release: R1 — LLD COMPLETE (Sections 1–20) incl. R1-P3-PATCH-01..04 — DRAFT, NOT APPROVED, NOT FROZEN
Allocated: R1-P3-PATCH-04; R1-F-16; LLD-R1-TEST-081, LLD-R1-TEST-082 (next free TEST-083, R1-P3-PATCH-05)
Frozen Decisions: none for R1. FC-R1-v1.0 = FROZEN-PENDING-APPROVAL. FC-R0-v1.0 unchanged and FROZEN
Open Decisions: CONFIG-HIERARCHY (PROVISIONAL); LLD-R1-ADR-001..005 PROPOSED; OPEN-R1-01..08 (07 → SLC-R1-13, 08 → SLC-R1-14,
  slice-gated); OPEN-R0-01, -02 (vendor), -03, -06, -07; OPEN-R2a-01, -02
Conflicts: none open (R1-F-16 resolved)
Blockers: none Tier-1; no LLD correction outstanding
Exact next action: Architecture Owner approval of EMS_LLD_R1_v1.0.md, LLD-R1-ADR-001..005, FC-R1-v1.0 and CONFIG-HIERARCHY
```

---

## Approval record — Architecture Owner, 2026-12-02

| Item | Decision |
|---|---|
| R1 LLD v1.0 (Sections 1–20, R1-P3-PATCH-01..04) | APPROVED — design FROZEN |
| FC-R1-v1.0 | FROZEN (provisional portions preserved: OPEN-R1-07 → SLC-R1-13, OPEN-R1-08 → SLC-R1-14, OPEN-R1-02 entitlement codes, OPEN-R1-04 GST values and rounding rule, OPEN-R0-06 retention values) |
| LLD-R1-ADR-001, -002, -003, -005 | APPROVED |
| LLD-R1-ADR-004 | APPROVED — implementation-gated: the AD-01 spike must pass before SLC-R1-07 becomes executable |
| CONFIG-HIERARCHY (R0 LLD §6.6, as written) | APPROVED — R0 LLD text unchanged; FC-R0-v1.0 content unchanged |
| R0 | unchanged (APPROVED, FC-R0-v1.0 FROZEN) |
| R1 implementation | BLOCKED — BLK-R1-01 (no R0 implementation exists in the repository; R1 §17 global entry gate = R0 release gate) |

Post-approval changes to R1 contracts follow §19 Frozen Contract Immutability (ERRATA-R1 + ADR + new snapshot).

```text
CHECKPOINT

Checkpoint ID: CKPT-R1-APPROVAL
Current Release: R1 — DESIGN APPROVED / FROZEN (2026-12-02); IMPLEMENTATION BLOCKED (BLK-R1-01)
Frozen Decisions: FC-R0-v1.0 (unchanged); FC-R1-v1.0 FROZEN with provisional portions; LLD-R1-ADR-001..005 APPROVED (ADR-004 spike-gated);
  CONFIG-HIERARCHY APPROVED
Open Decisions: OPEN-R1-01..08 (07 → SLC-R1-13, 08 → SLC-R1-14); OPEN-R0-01, -02 (vendor), -03, -06, -07; CONF-R0-20 (PROVISIONAL, gates R0 S07);
  OPEN-R2a-01, -02
R1-FIRST-IMPLEMENTATION-SLICE: NONE (entry gate BLOCKED)
Exact next action: Architecture Owner instruction to resume R0 implementation at S00 Foundation (R0 LLD §17); R1 implementation starts after the R0 release gate.
```

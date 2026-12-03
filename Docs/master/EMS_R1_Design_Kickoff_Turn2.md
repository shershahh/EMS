# EMS — R1 Design Kickoff, Turn 2 (domain & LLD work-breakdown analysis)

| Field | Value |
|---|---|
| Status | Turn 2 COMPLETE (2026-12-02, CKPT-R1-KO-02). **R1 = DESIGN IN PROGRESS — NOT APPROVED — NOT FROZEN** |
| Nature | Pre-LLD analysis. Not `EMS_LLD_R1_v1.0.md`. Every R1 choice below is a candidate, tagged per the Master Plan; nothing here is approved or frozen |
| Inputs | `EMS_R1_Design_Kickoff.md` (Turn 1 + corrections), FC-R0-v1.0, R0 LLD v1.0, Blueprint v5.1 |
| Stable IDs allocated here | OPEN-R1-04..06 (open decisions); slice family SLC-R1-01..15. Both recorded in `CURRENT_STATE.md`. ADR candidates use working IDs AD-01..06 (not stable); they receive LLD-R1-ADR-NNN in first-use order when the R1 LLD is generated |

Tags: `[BP]` · `[BP-CONSTRAINT]` · `[DERIVED]` · `[LLD-DECISION]` (candidate) · `[LLD-DECISION — TEMPORARY]` · `[ASSUMPTION]` · `[OPEN-DECISION]` · `[CONFLICT]`.

## 1. Handoff validation

R1 is IN_PROGRESS (Turn 1 complete), not approved and not frozen. R0 is APPROVED and FC-R0-v1.0 is FROZEN; no R0 file was changed after the 2026-12-01 approval. S00 START READINESS = READY; S00 IMPLEMENTATION = INTENTIONALLY PAUSED/DEFERRED FOR R1 LLD DESIGN; S00 COMPLETION = GATED. The current checkpoint was CKPT-R1-KO-01 (now CKPT-R1-KO-02). No R1 approval is recorded.

Discrepancy found and corrected on record: Turn 1 placed GSP e-invoice, credit notes, TDS-receivable work and the Stripe adapter in R1. The Blueprint assigns them to BL-05/BL-06 (R2a) and BL-10 (R3) [BP] §14.2 p53. Correction notes are in Turn 1's header and in `NEXT_ACTIONS.md`. The Turn 1 wording "approved as part of the R1 LLD" is withdrawn: those items are candidates.

## 2. R1 domain decomposition

Module names are `[LLD-DECISION]` candidates. R1 adds 10 modules to the R0 modular monolith; R0 modules are extended only through their facades/ports. No new deployable is added: work runs in `api`, `worker` and `doc-worker` [BP] §5.2.

| Domain (module) | Responsibility | Dependencies | Core entities | Events (candidate, `module.entity.verb.v1`) |
|---|---|---|---|---|
| core-hr (new) | HR-01, HR-08, HR-18, ES-02, HR-02, HR-17, MG-07, HR-22, HR-13 (report queries), MG-01 (team data) | identity (ADR-006 person anchor), org, authz, workflow, storage, notification, config, crypto | Employee (aggregate root, `person_id`), EmploymentRecord (effective-dated), OnboardingCase + tasks, ProbationReview, DataChangeRequest | `core_hr.employee.hired`, `.employment_changed`, `.reporting_line_changed`, `core_hr.onboarding.completed`, `core_hr.data_change.decided` |
| leave (new) | HR-04, HR-05, HR-06, HR-07, LV-01, LV-02, MG-02, MG-05 | core-hr, attendance (holidays), workflow, inbox, config, PeriodStateFacade | LeaveType, LeavePolicyVersion, LeaveLedgerEntry (append-only), LeaveRequest (aggregate), LeaveBalance (projection) | `leave.request.submitted/approved/rejected/returned/cancelled`, `leave.ledger.posted` |
| attendance (new) | AT-01, AT-02 | core-hr, org (locations), config, PeriodStateFacade | AttendancePunch (append-only), HolidayCalendar, Holiday | `attendance.punch.recorded`, `attendance.holiday_calendar.published` |
| inbox (new) | ES-11, ES-06, ES-01 (dashboard composition) | workflow (EVT-015..017), all R1 task producers, identity, ADR-005 deep-link credential | InboxItem (projection [BP] §6.3), DeepLinkToken | consumes task events; emits none (`[LLD-DECISION]`) |
| tickets (new) | TK-01, TK-02, ES-04, ES-05, MG-03, HR-24 | workflow, notification, storage, authz, config (custom fields) | Ticket (aggregate, `custom_fields`), TicketComment, RequestCategory + FormVersion, CaseMember | `tickets.ticket.created/assigned/status_changed/commented` |
| policy (new) | CL-01, CL-02, HR-12 | storage, workflow, core-hr (audience), notification | Policy, PolicyVersion, Acknowledgment (append-only) | `policy.version.published`, `policy.acknowledgment.recorded` |
| hr-documents (new) | HR-11, ES-03 | storage, core-hr, doc-worker (`documents` queue), ESIGN (optional, vendor OPEN-R0-03) | DocumentTemplate + Version, GeneratedLetter, EmployeeDocument (→ `storage_objects`) | `hr_documents.letter.generated` |
| comms (new) | ES-08 | core-hr (audience), notification | Announcement, AudienceRule | `comms.announcement.published` |
| billing (new, control plane) | BL-01, BL-02, BL-04, BL-09, BL-11, BL-12; data for PA-15 | control-plane (TL-01, TL-03..06), config/entitlements, core-hr (billable count via envelope job), Razorpay via IBillingGateway [BP] §4.5 | PlanVersion, Subscription (aggregate), Mandate, Invoice + lines, Payment + Allocation, ReceivablesLedgerEntry, BillableSnapshot, GatewayEvent, DunningCase | `billing.subscription.activated/changed`, `billing.invoice.issued/overdue`, `billing.payment.received` (drive TL-03..06) |
| data-io (new) | PA-19; export runner for HR-13 | storage, `imports`/`exports` queues, owning-module import handlers | ImportJob [BP] §6.6, ImportBatch, ImportRowResult, ExportJob | `data_io.import.completed`, `data_io.export.ready` |
| integrations (new) | PA-10 (outbound webhooks) | eventing, identity (API keys = credential mappings, ADR-005), secret store | WebhookSubscription, WebhookDelivery | consumes the public R1 event subset |
| R0 extensions | PA-08 (notification prefs), PA-11 (ops views), PA-14/PA-15 (operator consoles), PA-17 (signup/anti-abuse in control-plane), PA-25 (config namespaces), PA-30 (eventing fair share) | R0 facades/ports only | prefs, signup records | `config.*`, `control.*` (existing) |

Per-domain design boundaries:

| Domain | Aggregate / tx boundary | Commands · queries | AuthZ boundary | Major invariants |
|---|---|---|---|---|
| core-hr | Employee + its EmploymentRecords in one TenantTx; user invite through IdentityFacade outside the tx (ADR-001) | hire, changeEmployment(asOf), requestDataChange · getEmployee(asOf), orgChart (keyset) | scopes TENANT / LEGAL_ENTITY / ORG_UNIT / REPORTS / SELF; PII fields by `data.class_a.read` + field policy | no overlapping effective periods per employee `[DERIVED]` §11.11; ledgers reference `person_id` only [BP] §1.4 |
| leave | LeaveRequest + its ledger entries + balance projection in one TenantTx under `pg_advisory_xact_lock(tenant, person, leave_type)` `[LLD-DECISION]` | submit, approve, reject, return, cancel, postAdjustment · balance(asOf), teamCalendar | SELF for own; REPORTS for approvers; HR scopes for admin | balance = sum of ledger [BP] §1.4; reserve → consume / release [BP] A3.1; no UPDATE/DELETE on ledger [BP]; `PeriodStateFacade` called in the same tx (FC constraint 11) |
| attendance | one punch per TenantTx; dedupe on `(tenant_id, client_event_id)` [BP] §6.2 | punch, monthlyView · calendar(location, year) | SELF; REPORTS for managers | append-only; server time authoritative [BP] §6.2 |
| inbox | projection writes in consumer TenantTx (InboxFacade); actions delegated to owning module | bulkAction (per-item result) · list (keyset) | item visible only to assignee/delegate; deep link bound to one item and one action, single-use, 24 h, step-up for high risk [BP] §6.3 | projection owned by exactly one module [BP] §1.2; partial failure never blocks other items [BP] A3.2 |
| tickets | Ticket + comment per TenantTx | create, assign, transition, comment · myRequests, queue | queue role + scope; confidential cases → CaseMember only (W-2) | confidential content never in notifications, inbox summaries, search or reports beyond members `[DERIVED]` |
| billing | control-plane tx (`control_rw`); never in a tenant TenantTx; gateway calls outside any tx | checkout, recordPayment, issueInvoice, runDunning, snapshotBillable | operator roles + tenant TENANT_ADMIN for own billing | money NUMERIC + decimal.js (CONF-R0-02); webhook unique `event_id` [BP] §4.8; rule version stamped on invoice [BP] §4.2 |
| data-io | one TenantTx per batch | dryRun, commit, rollbackBatch · report | module permission of the imported kind + import permission | dry-run writes nothing; rollback = compensating writes by owning module (ledgers never deleted) `[DERIVED]` §1.4 |

## 3. R1 data / database design implications

Per-table applicability (`tenant_id`, version, soft delete, effective dating, retention, encryption, partitioning) is fully specified per table in R1 LLD §6.2. Table names are `[LLD-DECISION]` candidates unless marked [BP].

| Domain | Tables (candidate) | Existing table impact | Tenant / isolation | Effective dating | Partitioning | Key constraints |
|---|---|---|---|---|---|---|
| core-hr | `employees` [BP §1.1, §3.3], `employment_records`, `onboarding_cases`, `onboarding_tasks`, `probation_reviews`, `data_change_requests` | FK to `app.persons` (composite); new `person_pii.field_key` rows (pan, aadhaar, uan, bank_account, passport) — no DDL (R0 §19); `custom_fields` + `schema_version` [BP §3.3] | `app`, RLS template, composite FKs | `employment_records` effective_from/to + `EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange WITH &&)` (btree_gist exists) | N/A — not append-only high volume | unique `(tenant_id, employee_number)`; `UNIQUE (tenant_id, person_id)`; version/ETag on employees |
| leave | `leave_types`, `leave_policy_versions`, `leave_requests` [BP §3.3], `leave_ledger_entries`, `leave_ledger_keys` (dedupe registry), `leave_balances` (projection) | uses `custom_fields` on `leave_requests` | RLS | policy versions effective-dated; ledger `effective_date` | ledger monthly range on `posted_at` [BP §11.6] — uniqueness via registry (AD-02, CONF-R0-13) | `NUMERIC(10,4)` [BP §1.3]; REVOKE UPDATE/DELETE/TRUNCATE + `reject_mutation()` trigger (R0 function); idempotency key unique in registry [BP §1.6] |
| attendance | `attendance_punches` [BP §6.2], `attendance_punch_keys` (dedupe registry), `holiday_calendars`, `holidays` | needs PostGIS (W-1, §4); `device_id` FK to `devices` is R3 — nullable now, constraint added when `devices` exists (AT-13) `[DERIVED]` | RLS | calendars per year/location | punches monthly on `server_received_ts` [BP §11.6]; registry holds `(tenant_id, client_event_id)` unique [BP §6.2] | append-only + trigger; `source_channel`, `attestation_verdict`, `quarantine_reason` enums per [BP]; `shift_id`/`shift_date` nullable until rostering (R2a) |
| inbox | `inbox_items` [BP §6.3], `deep_link_tokens` | reads R0 `delegations` (workflow-owned) via facade | RLS | N/A | N/A | unique `(tenant_id, ref_type, ref_id, assignee_id)`; keyset index `(tenant_id, assignee_id, state, due_at, id)` for 300 ms p95 [BP §11.5]; token single-use (`used_at`) |
| tickets | `tickets` [BP §3.3], `ticket_comments`, `request_categories`, `request_form_versions`, `ticket_case_members` | `custom_fields` on `tickets`; new upload purposes (seed) | RLS | form versions pinned per ticket | N/A | ticket number unique per tenant; confidential flag immutable once set `[LLD-DECISION]` |
| policy | `policies`, `policy_versions`, `policy_acknowledgments` | `storage_objects` links | RLS | version effective_from | N/A | ack unique `(tenant_id, policy_version_id, person_id)`; append-only acks |
| hr-documents | `document_templates`, `document_template_versions`, `generated_letters`, `employee_documents` | new upload purposes (seed); objects Class A | RLS | template versions | N/A | letter references template version + object id; objects write-once (FC constraint 12) |
| comms | `announcements`, `announcement_audiences` | NotificationFacade | RLS | publish/expiry window | N/A | — |
| billing | `control.billing_plan_versions`, `subscriptions`, `mandates`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `receivables_ledger`, `billable_snapshots`, `gateway_events`, `dunning_cases` | added to the control-schema allowlist under ADR-002; no `app_rw` grants; `control.webhook_mappings` rows for Razorpay | `control` plane, Class C; `tenant_id` is a logical reference — RLS N/A by ADR-002; no FK to tenant plane [BP-CONSTRAINT] | plan versions effective-dated | N/A — low volume per tenant `[LLD-DECISION]` | `gateway_events.event_id` unique [BP §4.8]; `billable_snapshots (tenant_id, snapshot_date)` unique; NUMERIC(15,4)/(20,4); receivables ledger append-only |
| data-io | `import_jobs` [BP §6.6], `import_batches`, `import_row_results`, `export_jobs` | storage objects for source files / outputs | RLS | N/A | N/A | idempotent batch key; row results hold no Class A plaintext (field names + error codes only) `[LLD-DECISION]` |
| integrations | `webhook_subscriptions`, `webhook_deliveries` | API keys in `control.credential_mappings` (R0, ADR-005) | RLS (`app`) | N/A | N/A | signing secret in secret store, never in DB plaintext [BP §3.2 r4] |
| R0 ext. | `notification_preferences`, `custom_field_values` [BP §3.3], `control.signup_attempts` | `ref.*` seed additions | as owner plane | — | N/A | `custom_field_values` b-tree indexes [BP §3.3] |

Encryption/retention per [BP] §9.2: attendance punches Class A (seed 3 years); derived attendance and the leave ledger Class B (seed 8 years after FY end); operational tickets Class A; workflow history Class B; billing Class C. PII fields go through `person_pii` and CryptoFacade. Retention values remain OPEN-R0-06. Migration strategy: R1 migrations are expand-only (new tables, extension, seed rows), run as `migrator`, numbered after R0 `0013`, with one migration group per slice (§8).

## 4. W-1 PostGIS decision analysis

1. **Blueprint requirement.** [BP] §6.2 p31 specifies the append-only `attendance_punches` table with column `geo_point` of type `geography(Point, 4326)`, rule "Location", next to `geo_accuracy_m`, `is_mock_location` and `liveness_score`. §6 p31 states these hooks exist "on Day 1 so that later releases plug in without migrations that rewrite the core". §6.2 rule 2 requires server-side geofence membership, velocity/impossible-travel and accuracy checks; those belong to AT-14 (R2a). Web geolocation capture is AT-12 (R2a); offline mobile geofence is AT-11 (R3). R1 AT-01 is "Basic web attendance: punch and monthly view".
2. **Is PostGIS explicitly required?** The Blueprint never names PostGIS. It specifies the type `geography(Point, 4326)`. In PostgreSQL that type is provided only by the PostGIS extension; core PostgreSQL has only planar geometric types. **[DERIVED]: the Blueprint-specified column type requires PostGIS.**
3. **Does the required behaviour need PostGIS?** In R1, no location is captured, so `geo_point` is NULL for web punches. The column must still exist with the Blueprint type so AT-12/AT-14 can use it without rewriting the table. Geodesic geofence and velocity checks in R2a are the behaviour `geography` serves.
4. **Can it be met without PostGIS?** Only by changing the Blueprint-specified type, for example to numeric latitude/longitude columns. That is a deviation from a [BP] schema specification. Per Master Plan §1 and [BP] §11.11 it would need a `[CONFLICT]` plus an ADR. It is **not compliant as a casual alternative**. Deferring the column to R2a is also not compliant with the §6 "Day 1 hook" intent, even though adding a nullable column later is technically additive.
5. **Additive R1 migration?** Yes [DERIVED]: `CREATE SCHEMA ext AUTHORIZATION migrator; CREATE EXTENSION postgis SCHEMA ext;`, then `GRANT USAGE ON SCHEMA ext TO app_rw, analytics_ro`, run as an early R1 migration before the attendance tables. `[ASSUMPTION]`: the managed PostgreSQL 16 service supports PostGIS in ap-south-1 and ap-south-2, and the extension is creatable by the migration role or by the Terraform bootstrap. Both must be verified in the R1 LLD (and at the latest when R0 S00/S01 infrastructure exists).
6. **Frozen R0 DB contract?** It extends LLD-R0-DB-000 compatibly **only if** it does not touch frozen objects:
   - Do not install into `public`: P3-PATCH-01 revoked `public` and pinned role `search_path` to `app, ref` / `control, ref`.
   - Do not change any role's `search_path`. Changing it would modify a frozen P3-PATCH-01 contract, which is a `[CONFLICT]` needing an ADR. Instead, qualify the type and functions by schema (`ext.geography`, `ext.ST_DWithin`).
   - Exclude extension-owned objects (`ext.spatial_ref_sys`, extension functions) from the data-dictionary and Gate 1 scans by extension membership (`pg_depend.deptype = 'e'`). This is a CI-rule extension, not a contract change.
   - `[ASSUMPTION]`: PostGIS SQL functions resolve correctly when called schema-qualified with `ext` off the caller's `search_path`. Verify with a spike; if this fails, the fallback is the ADR path in item 4.
   - `[ASSUMPTION]` (added at the pre-generation gate, 2026-12-02): R0 tooling uses plain SQL migrations and `prisma db pull` with a CI diff-check; Prisma Migrate is not used (R0 LLD §6 tooling). `db pull` is expected to render `geo_point` as `Unsupported("geography")` and to need the `ext` schema to be ignored or mapped, so the CI diff stays stable. Prisma Client cannot read or write `Unsupported` columns, so `geo_point` access (first written in R2a, AT-12) goes through the repository's parameterised raw SQL. Verify in the same spike. PgBouncer has no effect: PostGIS is server-side, and migrations already run on the direct connection (CONF-R0-14).
7. **ADR required?** Yes. The decision touches a frozen DB-000 object set, deployment (managed-DB extension availability, DR region), a data model consumed across R1, R2a and R3, and is hard to reverse once punches hold geography data. It meets the threshold → candidate **AD-01** (becomes an LLD-R1-ADR).
8. **Architecture Owner approval?** Yes: the ADR must be approved before the R1 freeze and before the migration that creates `attendance_punches`.
9. **Migration and rollback.** The extension migration runs before the punch tables. Rollback before any table uses the type is `DROP EXTENSION postgis; DROP SCHEMA ext`. After the punch tables exist, rollback means disabling the feature, not dropping the extension (dropping cascades to the column). Extension upgrades are explicit `ALTER EXTENSION ... UPDATE` migrations with a pinned version. Dev, CI and staging images must ship the same PostGIS version. PITR and the cross-region snapshot copy carry the extension; the DR-region restore must be verified in the restore drill [BP] §11.3.

**Recommendation:** Option A, `[DERIVED]` + `[LLD-DECISION]` candidate: PostGIS in a dedicated `ext` schema, schema-qualified use, no `search_path` change, `geo_point ext.geography(Point,4326) NULL` (nullable because R1 does not capture location; [BP] states no NOT NULL). Rejected: Option B (numeric lat/lon, a [BP] deviation) and Option C (defer the column, contradicts §6 Day-1 hook).
**Status:** CANDIDATE — PROPOSED, not approved. AD-01 / Architecture Owner approval required before the R1 freeze.

## 5. R1 open decisions

Stable OPEN IDs are allocated per the registry. AD-xx are working IDs for ADR candidates.

| ID | Decision | Why | Owner | Required by | Options → Recommendation | Status / evidence |
|---|---|---|---|---|---|---|
| CONFIG-HIERARCHY | Approve L0–L5 and the precedence order | PA-08, PA-25, HR-04, AT-02 and leave/holiday config contracts sit on it | Architecture Owner | Before R1 freeze (and R0 S06) | approve R0 §6.6 as is / amend → approve as is unless R1 design finds a gap | PROVISIONAL (R0 §6.6, §20) |
| OPEN-R1-01 | Plans, prices, trial, payroll minimum, free/paid boundary | BL-01/02/11, PA-14 data | Product Owner | R1 billing contract freeze | configuration data → supply values | OPEN [BP §4.1 illustrative only] |
| OPEN-R1-02 | Entitlement codes for R1 features outside §2.4 (tickets, policies, documents, announcements, import) | `@RequireFeature` coverage, Gate 3 | Product Owner | R1 LLD §13 | map to CORE_HR unless sold separately (existing recommendation) | OPEN |
| OPEN-R1-03 | Counsel-approved STANDARD residency DPA | Class A objects on CF-R2 [BP §3.4.1] | Counsel | First tenant document upload (ES-03, HR-11, CL-01, ticket attachments) | — | OPEN |
| OPEN-R1-04 (new) | GST invoicing reference data: GST rate(s), SAC code per plan, platform billing entity / GSTIN / state | Tax values engineering cannot invent; [BP §4.7] says they are configuration | Business owner + tax advisor/counsel | First paid invoice (R1 exit criterion) | versioned configuration rows, none hard-coded | OPEN |
| OPEN-R1-05 (new) | Legal-entity verification source for PA-17 (PAN/GSTIN check, corporate-domain proof) | [BP §2.5] requires a verified entity; no source or vendor is named | Abhishek Sharma (product + architecture) | Free-tier self-signup launch | port `EntityVerificationPort`; manual Super-Admin review adapter until a source is chosen `[LLD-DECISION]` | OPEN; no vendor assumed |
| OPEN-R1-06 (new) | R1 load profile and capacity budget | [BP §12.2 r7] capacity budget; inbox 300 ms load test needs volumes | Product Owner + QA | R1 LLD §14/§15 load-test design; R1 exit | — | OPEN |
| OPEN-R0-06 | Retention seed values | R1 creates Class A/B records | Counsel + Compliance Owner | First live tenant / R1 free-tier launch | — | OPEN |
| OPEN-R0-07 | Super-Admin #2 | BL-09 grace extensions use the two-person flow (R0 governance) | Abhishek Sharma | Production grace extensions / R0 exit | — | OPEN |
| OPEN-R0-03 | Email/push and optional e-sign vendors | PA-08, ES-08, ES-12, HR-11 delivery | Abhishek Sharma + security | Each adapter | ports exist (EmailPort, WebPushPort) | OPEN (GSP is R2a, not R1) |
| OPEN-R0-02 | IdP vendor | HR-01 user invites | Abhishek Sharma | R0 S07 | — | OPEN (implementation-time) |
| OPEN-R2a-01 | Pilot agreements | [BP §8.6] signed before R1 ends | Compliance Owner + business | End of R1 | — | OPEN |
| AD-01 | PostGIS in `ext` schema (W-1) | §4 above | Architecture Owner (ADR) | R1 freeze | Option A | CANDIDATE |
| AD-02 | Partitioning vs uniqueness for leave ledger and punches | [BP §11.6] monthly partitions + [BP §6.2] unique `client_event_id`; deferred to R1 (CONF-R0-13, ADR-INDEX) | Architecture Owner (ADR) | R1 freeze | partition key in unique key / non-partitioned registry table in the same tx → registry (same pattern as ADR-007) | CANDIDATE |
| AD-03 | Billing architecture: control-plane placement, IBillingGateway port, webhook ingestion, receivables ledger, cross-plane billable snapshot | Cross-plane, external contract, money, hard to reverse; R2a (BL-03/05/06) and R3 (BL-10) extend it | Architecture Owner (ADR) | R1 freeze | control plane Class C + per-tenant signed-envelope snapshot job writing via control-plane service; no cross-plane tx | CANDIDATE |
| AD-04 | Action inbox read model and deep-link tokens | Reclassified at the pre-generation gate (2026-12-02): deep-link tokens are already a credential source decided by LLD-R0-ADR-005, and the projection is a module-internal read model → **Normal `[LLD-DECISION]`**, not an ADR | Architecture Owner (LLD approval) | R1 freeze | inbox-owned projection fed by events; actions via owner facades; tokens under ADR-005 | CANDIDATE (LLD-DECISION) |
| AD-05 | Universal ticket engine model + confidential-case visibility (W-2) | Shared by HR helpdesk now and ITSM (IT-01.., R4); security | Architecture Owner (ADR) | R1 freeze | resource-level case membership; **no new scope value** in the frozen grammar | CANDIDATE |
| AD-06 | Outbound webhooks (egress, signing, delivery). API-key tenant context is merged into LLD-R0-ADR-005 and reused unchanged (scope narrowed at the pre-generation gate, 2026-12-02) | Security, SSRF, external contract | Architecture Owner (ADR) | R1 freeze | host-controlled egress client, allowlist, private ranges blocked [BP §3.2 r3], HMAC signing, retries via outbox/BullMQ | CANDIDATE |

Not ADRs (`[LLD-DECISION]` inside the R1 LLD): employment effective-dating pattern; leave balance projection; holiday-calendar ownership (attendance); import framework; template rendering in doc-worker; announcement targeting; directory search on PostgreSQL FTS + `jsonb_path_ops` GIN only on the directory [BP §3.3, §5.1]; plan-change semantics in R1 (upgrades immediate and prorated, downgrades at renewal, so no credit note is needed before BL-05) `[DERIVED]` §4.3; Rail 1 over-limit fallback goes to Rail 3 in R1 because Rail 2 is BL-03 (R2a) `[DERIVED]` §4.5. Implementation-time: the per-tenant concurrency mechanism for PA-30 (`[ASSUMPTION]` that BullMQ group rate limiting may need BullMQ Pro must be verified; any EnqueueService change stays additive).

## 6. R1 risk / conflict register

| ID | Risk / conflict | Category | Impact | Mitigation | Gate | Status |
|---|---|---|---|---|---|---|
| RK-01 | R1 config contracts rest on the PROVISIONAL hierarchy | architecture | R1 freeze rests on an unfrozen base | owner decision before freeze (CONFIG-HIERARCHY) | R1 freeze | OPEN |
| RK-02 | PostGIS absent from the frozen DB-000; `public` revoked and `search_path` pinned | data / cross-release | A naive install changes frozen P3-PATCH-01 | AD-01 Option A | R1 freeze | OPEN |
| RK-03 | Inbox 300 ms p95 for 40 items [BP §8.3, §11.5, Gate 8] | performance | R1 exit criterion | projection + keyset index + query-count tests; load profile OPEN-R1-06 | R1 exit | OPEN |
| RK-04 | Concurrent leave submissions overdraw a balance | concurrency | ledger correctness | per (person, type) advisory xact lock inside the ≤ 5 s TenantTx; balance from ledger | Gate 6 tests | OPEN |
| RK-05 | `PeriodStateFacade` returns OPEN until R2a; R1 code paths for non-OPEN untested | cross-release | R2a activation breaks R1 leave/attendance | R1 implements and tests the arrears branch against a stub returning `INPUT_FROZEN` | R1 exit tests | OPEN |
| RK-06 | Cross-plane billable snapshot (tenant data → control plane) | data / tenancy | duplicate or missed counts; isolation | per-tenant signed envelope [BP §1.1]; idempotent `(tenant_id, date)`; no cross-plane FK or tx | AD-03 | OPEN |
| RK-07 | Razorpay webhook replay / out-of-order / RESTRICTED tenants | integration | wrong subscription state | signature first, unique `event_id`, version/timestamp ordering, daily reconciliation [BP §4.8]; billing webhooks processed in RESTRICTED (R0 §6.5 note) | Gate 3 | OPEN |
| RK-08 | Free-tier abuse (multiple tenants per entity) | security | revenue / anti-abuse | verified entity + rate limits [BP §2.5]; OPEN-R1-05 | free-tier launch | OPEN |
| RK-09 | Class A leakage via CSV exports, import error reports, notifications, confidential tickets | security / compliance | DPDP exposure | sensitive-read audit on export; row reports without plaintext; confidential content excluded from inbox, notification and search payloads | Gate 10, R1 §13 | OPEN |
| RK-10 | Deep-link token misuse | security | unauthorized approval | single-use, 24 h, one item + one action, step-up for high risk [BP §6.3]; ADR-005 credential source | AD-04 | OPEN |
| RK-11 | DPA, retention seeds and GST values not decided at launch | compliance / delivery | blocks document upload, live tenants, first invoice | OPEN-R1-03, OPEN-R0-06, OPEN-R1-04 tracked with gates | R1 exit | OPEN |
| RK-12 | Grace extensions need two-person approval; Super-Admin #2 is unnamed | operations | BL-09 extensions unusable in production | OPEN-R0-07 | production use | OPEN |
| RK-13 | 51 features in 10 weeks [BP §8.2]; capacity budget rule [BP §12.2 r7] | delivery | scope pressure | slice plan with explicit dependencies; OPEN-R1-06 | R1 plan | OPEN |
| RK-14 | R1 implementation cannot start before R0 exits; S00 is paused | delivery | calendar slip | sequencing decision recorded; R1 slices gated on the R0 release gate [BP §8.1, §12.2 r2] | R1 entry | ACCEPTED (owner decision) |
| RK-15 | Punch location is Class A but `geo_point` is not field-encrypted (not in the Law 9 field list; encryption would defeat geography queries) | compliance | offboarding cannot crypto-shred it | physical deletion at offboarding (PA-24, R2b, [BP §3.4.7]); record in R1 §13.2 | R1 §13 | OPEN |
| RK-16 | PWA kill-switch path must be re-verified at R1 exit (CONF-R0-10) | operations | Gate 2 | synthetic probe on the PWA path | R1 exit | OPEN |

New `[CONFLICT]`s: none.

## 7. R1 LLD work breakdown (Sections 1–20)

| § | R1-specific work | Dependencies | Required artifact | Freeze / approval impact |
|---|---|---|---|---|
| 1 | Document control; status DRAFT → PROPOSED | — | header table | none |
| 2 | In-scope 51 IDs; out of scope (BL-03/05/06/10, AT-12/14, PA-27, HR-21); prerequisites = FC-R0-v1.0; cross-release contracts to R2a (PeriodState, billing extension points, ticket engine for R4); negative scope | Turn 1/2 | scope tables | defines the freeze surface |
| 3 | Sub-requirements from REQ-R1-052; TRC records (new TRC-R1 family) | §2 | traceability table | 100 % traceability gate |
| 4 | R1 modules, monorepo additions (web app + PWA), dependency direction, DTO mapping | R0 §4 | diagrams, module map | module boundaries freeze |
| 5 | Domain design for 10 modules; ownership matrix; state machines (leave request, ticket, onboarding, probation, data-change, policy version, subscription, invoice, dunning, import job, webhook delivery) | §4 | transition tables | state machines freeze |
| 6 | Full SQL DDL; applicability matrix; partitions + registries (AD-02); PostGIS (AD-01); seeds (permissions, purposes, templates, events); config namespaces; migration order | AD-01/02/03, CONFIG-HIERARCHY | DDL, migration list | DB contracts freeze |
| 7 | API catalog (LLD-R1-API-001..) incl. [BP] `POST /api/v1/leave/requests`, `GET /api/v1/inbox`, `POST /api/v1/inbox/bulk-action`; R1 error codes (additive) | §5, §6 | catalog, Zod/OpenAPI fragments | API contracts freeze |
| 8 | Leave balance locking, inbox bulk semantics, billing tx boundaries, import batching | §5 | lock/tx tables | — |
| 9 | Event catalog (registry additions), consumers, jobs (accrual, snapshot, dunning, webhook delivery, imports/exports, letter render) | §5 | event + job catalogs | event contracts freeze |
| 10 | Inbox counts, entitlement bitmap reuse, org-chart cache | §5 | cache table | — |
| 11 | R1 workflow definitions, notification templates/prefs, files (purposes, letters), search (directory FTS), integrations (Razorpay, outbound webhooks) | AD-04/05/06 | specs | template keys, purposes |
| 12 | Frontend (web + PWA, en/hi, WCAG 2.2 AA, ≤ 3 clicks); billing money handling; no payroll/AI depth (scope-gated) | §7 | route/state map | generated clients |
| 13 | R1 permissions, roles, scopes reuse, confidential cases, classification per table, threats (deep links, webhooks, signup abuse, exports), audit events | AD-05/06, OPEN-R1-02 | RBAC + classification tables | permission/entitlement keys freeze |
| 14 | R1 SLIs (inbox 300 ms, billing webhook 30 s, notification lag), dashboards, resilience (gateway down, push down), DR reuse | OPEN-R1-06, OPEN-R0-01 | SLO table, resilience matrix | — |
| 15 | Test catalog (LLD-R1-TEST-001..), isolation matrix for new paths (webhook billing, deep links, exports, imports), gates 1–3, 5–10, 12, 13 | all | test catalog | gate evidence |
| 16 | ADRs (AD-01..06 → LLD-R1-ADR), conflicts, open decisions, risks | §4–§5 here | registers | ADR approval by Architecture Owner |
| 17 | Slice plan SLC-R1-01..15 (§8 here) with DoD | all | slice table | slice IDs freeze |
| 18 | Independent review; CRITICAL/HIGH resolved | all | findings ledger | precondition for approval |
| 19 | Compatibility with FC-R0-v1.0; extension points for R2a–R5 | all | compatibility table | R0 change control if any conflict |
| 20 | Snapshot FC-R1-v1.0 (FROZEN-PENDING-APPROVAL until Architecture Owner approval); Master Index | all | snapshot | the freeze itself |

## 8. R1 implementation slice strategy

Stable slice family **SLC-R1-01..15** (registered). Global entry gate for every slice: R0 release gate passed (S13; [BP] §8.1) + R1 LLD APPROVED + the slice's contracts FROZEN. Per-slice DoD follows [BP] §12.5 (P1: automated tests, RLS/tenant-context tests, accessibility check, runbook, dashboards, alerts).

| Slice | Objective | Features | Depends on | Major work (DB · API · UI · jobs · security · tests) | Entry gate | Exit gate |
|---|---|---|---|---|---|---|
| SLC-R1-01 | R1 foundation | PA-25 | R0 S13 | locale/fiscal/TZ config namespaces; R1 permission + event seeds; web app + PWA shell, i18n en/hi | CONFIG-HIERARCHY decided | i18n key coverage + a11y CI green |
| SLC-R1-02 | Employee master | HR-01, HR-08, HR-18, ES-02 | 01 | employees, employment_records (EXCLUDE); ReportingLinePort/ApproverResolver; profile + PII via person_pii; org chart keyset | 01 | as-of queries, RLS + PII tests, Gate 8 org chart |
| SLC-R1-03 | Calendars and leave policy | AT-02, HR-04 | 02 | holiday tables; leave types + policy versions | 02 | policy versioning tests |
| SLC-R1-04 | Leave ledger | LV-01, HR-05 | 03 | ledger partitions + registry (AD-02); accrual job; corrections | AD-02 approved | append-only trigger, idempotent accrual, Gate 7 |
| SLC-R1-05 | Action inbox | ES-11, ES-06 | 02 | inbox_items projection, bulk action, deep links (AD-04, LLD-decision under ADR-005), delegation/OOO via R0 | R1 LLD approved | 300 ms p95 / 40 items |
| SLC-R1-06 | Leave requests | LV-02, MG-02, HR-06, HR-07, MG-05, MG-01 | 04, 05 | request aggregate, workflow definitions, escalation timers, PeriodStateFacade + arrears-branch test (RK-05) | 04, 05 | Gate 6 concurrency, E2E leave journey [BP §11.9] |
| SLC-R1-07 | Basic attendance | AT-01 | 02 | PostGIS `ext` (AD-01); punches + registry; monthly view | AD-01 approved | dedupe, append-only, isolation tests |
| SLC-R1-08 | Tickets and catalog | TK-01, TK-02, ES-04, ES-05, MG-03, HR-24 | 02, 05 (MG-03 depends on ES-11 [BP] §14; corrected at the pre-generation gate) | ticket engine (AD-05), forms, confidential membership | AD-05 approved | confidential leak tests (RK-09) |
| SLC-R1-09 | Policies and documents | CL-01, CL-02, HR-12, HR-11, ES-03 | 02 | policy versions, acks, templates, doc-worker render, upload purposes | OPEN-R1-03 before production upload | storage/PII gate (Gate 10) |
| SLC-R1-10 | Onboarding, probation, data changes | HR-02, HR-17, MG-07, HR-22 | 09 | onboarding cases, probation reminders (15/7 days [BP A3.3]), data-change workflow with proof | 09 | E2E onboarding journey |
| SLC-R1-11 | ESS, comms, push | ES-08, PA-08, ES-01, ES-12 | 05 | announcements, prefs, dashboard, PWA install + web push | email/push vendor (OPEN-R0-03) | PWA kill-switch path (CONF-R0-10) |
| SLC-R1-12 | Billing core | BL-01, BL-02, BL-04, BL-12, PA-14, PA-15 | 01 | control-plane billing tables (AD-03), Razorpay Rail 1, Rail 3 invoices, GST lines, webhooks + reconciliation, consoles | AD-03 approved; OPEN-R1-01, OPEN-R1-04 | Gate 3; first paid subscription via Rail 1 or Rail 3 |
| SLC-R1-13 | Free tier and dunning | PA-17, BL-11, BL-09 | 02, 12 | signup + verification port, billable snapshots, dunning → TL-03..06 | OPEN-R1-05 | over-cap behaviour, dunning tests, E2E billing journey |
| SLC-R1-14 | Data I/O and reports | PA-19, HR-13 | 02, 04 | import framework (employees, balances, holidays), exports, HR reports on replica | 04 | competitor-export migration [BP §8.3] |
| SLC-R1-15 | Integrations, ops, fairness | PA-10, PA-11, PA-30 | 05, 12 | outbound webhooks + API keys (AD-06), admin monitoring, per-tenant caps | AD-06 approved | SSRF tests, Gate 12 |
| (release) | R1 release verification | all | 01–15 | exit criteria, gates, 7 green SLO days on staging [BP §8.1] | all slices done | R1 release gate |

Feature coverage: 51/51, each feature in exactly one slice.

## 9. Cross-release compatibility

**Reuse R0 unchanged:** all FC-R0-v1.0 facades, ports, events EVT-001..022, JobEnvelope, queues, retry, API standards, errors, capability matrix v1, TL-01..06, RLS template, roles, `search_path` pins, `person_pii`, `custom_field_definitions` (its entity CHECK already lists employees, leave_requests, tickets), `delegations`, `push_subscriptions`, `idempotency_keys`.

**Candidate compatible extensions — subject to R1 design validation and eventual approval/freeze:**

| Candidate | Why compatible |
|---|---|
| New `ref.permissions` keys + role grants | R0 §19: keys additive, never renamed; existing meanings unchanged |
| New `ref.event_registry` types | new `event_type` rows; existing v1 schemas untouched [BP §11.6] |
| New `ref.upload_purposes`, `ref.notification_templates` keys | seed rows only; existing rows unchanged |
| New `person_pii.field_key` rows | frozen regex already permits them; R0 §19 says "no DDL" |
| Billing tables in `control` | ADR-002 defines an explicit allowlist that is extended by listing tables; no `app_rw` grant, no BYPASSRLS |
| ReportingLinePort / ApproverResolverPort implementations | implement frozen signatures; no change to them |
| Optional per-tenant option on `EnqueueService.enqueue` opts | optional field; existing callers unaffected (R0 §19 "new methods additive") — only if PA-30 needs it |
| PostGIS in new `ext` schema (AD-01) | adds objects only; no existing role, schema, grant or `search_path` changes |
| Data-dictionary/Gate 1 scan excludes extension-owned objects | tightens tooling scope; no contract text changes |

**New R1 contracts:** the tables in §3, R1 APIs (incl. the [BP]-named inbox and leave routes), R1 events, R1 jobs, R1 permissions/roles, R1 error codes, IBillingGateway and EntityVerificationPort, inbox and ticket engines, R1 config namespaces, R1 slice IDs.

**Potential frozen R0 conflicts:** **none confirmed.** Conditional triggers that would become conflicts under R0 §19 change control (ADR + compatibility analysis + new FC-R0 snapshot):
- (a) any change to a role `search_path` for PostGIS;
- (b) a new scope value for confidential cases;
- (c) any change to the semantics of an existing facade signature (e.g. EnqueueService);
- (d) new capability values in the capability matrix (none needed now; free-tier over-cap uses QuotaService `max_active_employees` [BP §2.5]).

## 10. R1 freeze plan (plan only — nothing frozen)

At R1 Section 20 the following become snapshot **FC-R1-v1.0**, first FROZEN-PENDING-APPROVAL and FROZEN only on Architecture Owner approval:
- R1 tables, PKs and constraints (+ PostGIS `ext` object set);
- R1 API paths and error codes;
- R1 event types/versions and job catalog;
- R1 permission keys, role grants and entitlement mapping (after OPEN-R1-02);
- R1 config namespaces (after CONFIG-HIERARCHY);
- R1 seeds (purposes, templates, event registry rows);
- R1 state machines;
- module boundaries and facades (core-hr, leave, attendance, inbox, tickets, policy, hr-documents, comms, billing, data-io, integrations);
- ports IBillingGateway and EntityVerificationPort;
- ADRs from AD-01..06;
- slice IDs SLC-R1-01..15;
- R1 cross-release constraints for R2a (PeriodState arrears branch, billing extension for BL-03/05/06, ticket engine for ITSM).

Values pending OPEN-R1-01/04/06 and OPEN-R0-06 are frozen as configuration **shapes**, never as invented values.

## 11. Design gate

READY TO GENERATE R1 LLD. There are no Tier-1 blockers. Open items are recordable as `[OPEN-DECISION]`/candidate ADRs inside the LLD. Generation still requires the user's authorization (Master Plan: "Proceed with R1").

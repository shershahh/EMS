# EMS — Release R0 Low-Level Design (v1.0)

> Platform foundation, security and control plane. Generated under `Docs/prompts/LLD_MASTER_PROMPT.md` from `Docs/EMS_Master_Blueprint_v5.1.pdf` (read-only). Decision inputs: decision register in `Docs/architecture/CURRENT_STATE.md`, ERRATA-R0-01/02, Phase 0 audit (`Docs/quality/EMS_Phase0_Readiness_Audit.md`).
>
> Epistemic tags: `[BP]` Blueprint text · `[BP-CONSTRAINT]` Blueprint law/gate · `[DERIVED]` logically follows from Blueprint · `[LLD-DECISION]` Blueprint silent · `[LLD-DECISION — TEMPORARY]` pending validation · `[ASSUMPTION]` engineering planning value · `[OPEN-DECISION]` human authority needed · `[CONFLICT]` sources contradict. Tags are applied at logical units, not on every line.

---

# 1. Document Control

| Field | Value |
|---|---|
| Document | `Docs/master/EMS_LLD_R0_v1.0.md` |
| Release | R0 — weeks 1–6 — Platform foundation, security and control plane [BP] §8.3 p38 |
| Version | 1.0 |
| Status | **APPROVED** — R0 architecture baseline approved by the Architecture Owner (2026-12-01); baseline FROZEN; implementation READY |
| Blueprint | EMS Master Blueprint v5.1 (59 pages), canonical, unmodified |
| Prerequisite releases | None (Phase 0 complete, CKPT-PHASE0-03) |
| Frozen contract references | None before R0. This document emits snapshot `FC-R0-v1.0` in Section 20 — status FROZEN (approved 2026-12-01; was FROZEN-PENDING-APPROVAL) |
| Governance | Architecture/Product/Engineering Owner: Abhishek Sharma. ADRs in this document are PROPOSED until approved by the Architecture Owner (human). AI agents are execution actors only |
| Last updated | 2026-12-01 (Architecture Owner approval recorded on top of checkpoint CKPT-R0-REM-03; CKPT-R0-REM-03: KMS deletion phases and MRK-as-selected-implementation wording; earlier: approval-gate review CKPT-R0-REM-02: §5.4.9.1 multi-Region destruction + DR basis, ADR-010, SCIM EMS limit wording; targeted remediation CKPT-R0-REM-01: §5.4.9.1, §6.2.7, §6.6, §7, CONF-R0-19/20 — ERRATA-R0-03/04) |
| Approval status | APPROVED — Architecture Owner approval event, 2026-12-01 (explicit in-session approval of the R0 architecture baseline): R0 LLD, ADRs LLD-R0-ADR-001..010 and snapshot FC-R0-v1.0. NOT included in this approval (remain PROVISIONAL): CONF-R0-20 SCIM paging exception; configuration hierarchy (§6.6). OPEN decisions remain OPEN |
| Generation status | Part 1 (Sections 1–7), Part 2 (Sections 8–14), Part 3 (Sections 15–20) — split per master prompt Output Limit Split; checkpoints CKPT-R0-P1, CKPT-R0-P2, CKPT-R0-P3 |

---

# 2. Purpose & Release Scope

R0 builds the platform every later module runs on: identity, authorization, organization structure, tenant isolation, audit, eventing, workflow runtime, notifications, configuration and entitlements, control plane and kill-switch, storage with malware scanning, data classification and keys, observability and security operations. R0 ships no HR, leave, attendance, billing or payroll feature.

## 2.1 In Scope

Exactly the Feature IDs tagged R0 in §14 [BP] §8.1 p38 ("scope is exactly the rows tagged"), §8.3 p38:

| Feature ID | Feature | P | Depends on | REQ |
|---|---|---|---|---|
| PA-01 | Identity: OIDC SSO, MFA, SAML and SCIM (Enterprise) | P0 | none | REQ-R0-001 |
| PA-02 | RBAC and contextual or ABAC resource access | P0 | PA-01 | REQ-R0-002 |
| PA-03 | Organization configuration: entities, departments, teams, locations, cost centres | P0 | none | REQ-R0-003 |
| PA-04 | Tenant settings, isolation controls, RLS and TenantTx, tenant routing | P0 | PA-01 | REQ-R0-004 |
| PA-05 | Audit and security events (hash-chained, sensitive-read audit) | P0 | PA-04 | REQ-R0-005 |
| PA-06 | Workflow runtime: JSON graphs, timers, approver resolution, versioning | P0 | PA-02, PA-03, PA-07 | REQ-R0-006 |
| PA-07 | Notification engine and channel and template configuration | P0 | PA-04 | REQ-R0-007 |
| PA-09 | Feature flags, entitlement checks, system configuration | P0 | PA-04 | REQ-R0-008 |
| PA-13 | Control plane: tenant lifecycle and capability-matrix kill-switch | P0 | PA-04 | REQ-R0-009 |
| PA-21 | IStorageProvider, R2 adapter, upload and malware pipeline | P0 | PA-04 | REQ-R0-010 |
| PA-23 | Data classification and key hierarchy: Class A, B, C, per-class HMAC | P0 | PA-04 | REQ-R0-011 |
| PA-26 | Observability platform: OpenTelemetry, SLO dashboards, alerting | P0 | none | REQ-R0-012 |
| PA-28 | Security operations baseline: secrets, scanning gates, penetration testing | P0 | none | REQ-R0-013 |
| PA-29 | Outbox and inbox event backbone and BullMQ queue classes | P0 | PA-04 | REQ-R0-014 |

**R0 exit criteria [BP] §8.3 p38:** tenant-context test suite passes on HTTP, worker and webhook paths; RLS CI gate green; kill-switch SLO p99 ≤ 5 s on synthetic probe; Class A, B and C key hierarchy operating; CF-R2 upload with malware scan works end to end; outbox and inbox backbone processing with DLQ alerting. Plus the release gate of §8.1 p38: relevant §13 gates pass and the SLO dashboard is green for 7 consecutive days on `staging`. Gate relevance for R0: Gates 1, 2, 3 (entitlement part), 4 (lint part), 10, 12, 13 [DERIVED].

## 2.2 Out of Scope

Every other §14 row. Explicitly deferred items that R0 touches only through a contract:

| Deferred feature | Release | R0 provides only |
|---|---|---|
| PA-08 Notification preferences | R1 | `NotificationPreferencePort` default (all non-mandatory channels enabled) |
| PA-10 Outbound webhooks, API keys | R1 | Verified-credential tenant-context mechanism (LLD-R0-ADR-005) |
| PA-11 Admin monitoring (minimal) | R1 | Metrics, DLQ listing and replay operator API (PA-29 operability) |
| PA-14 Entitlement and quota console UI | R1 | Control-plane entitlement/quota APIs and storage |
| PA-16 JIT break-glass support access | R2b | Nothing. Platform staff have no tenant-data access in R0 |
| PA-17 Onboarding anti-abuse | R1 | `control.tenants` verified-entity columns |
| PA-18 Plugin sandbox | R2b | Nothing |
| PA-19 Import toolkit | R1 | Storage upload pipeline |
| PA-22 Multi-provider routing, `TenantStorageMigrationJob` | R2b | Single-provider `tenant_storage_configs` row, S3 ap-south-1 adapter (CONF-R0-08) |
| PA-24 Offboarding, archive, crypto-shred | R2b | Key hierarchy and `CryptoFacade` shred contract; OFFBOARDING→ARCHIVED→PURGED transitions blocked |
| PA-27 Cmd+K palette | R2a | Nothing (CONF-R1-02) |
| ES-11 Action inbox | R1 | `workflow.task.*` events that feed `inbox_items` |
| HR-01 Employee master | R1 | Identity anchor `persons` + `person_pii` (LLD-R0-ADR-006) |

## 2.3 Prerequisites

| Prerequisite | Verified against | Result |
|---|---|---|
| Phase 0 audit and decision closure | `CURRENT_STATE.md` CKPT-PHASE0-03 | Complete |
| Frozen contracts from earlier releases | `FROZEN_CONTRACTS.md` | None exist — R0 is the first freeze |
| Release dependencies | §14 matrix: all R0 dependencies are R0 features | Closed set, no external dependency |
| Governance owners | `CURRENT_STATE.md` | Named; Super-Admin #2 open (OPEN-R0-07) |
| Open decisions that gate R0 | OPEN-R0-01 (exit), OPEN-R0-02 (identity freeze), OPEN-R0-07 (production two-person approvals) | Registered; design proceeds with fail-closed defaults |

## 2.4 Cross-Release Contracts

R0 freezes the 21 contract groups of Phase 0 §D.5 (snapshot in Section 20): TenantTx and RLS template; tenant-table conventions; DB roles; tenant-context sources and signed job envelope; outbox/inbox and event envelope; queue classes and retry; audit chain and `AuditFacade`; crypto hierarchy, ciphertext format, blind index, `person_pii`, data dictionary; storage port, `storage_objects`, key layout, upload states, `DocumentUploadedEvent`; tenant status, capability matrix, `TenantGuard`, kill-switch protocol; entitlement codes, bitmap, `@RequireFeature`, `QuotaService`; configuration hierarchy L0–L5 and flags; permission grammar, roles, scopes; org structure; workflow graph schema and pinning; notification send contract; API standards and error taxonomy; rate-limit tiers and Redis key conventions; observability conventions; `feature-matrix.yml` schema; identity anchor user ↔ person.

Forward hooks R1 depends on [BP] §8.5 p39, §6 p31: `custom_fields jsonb` + `schema_version` convention (first used by `employees` in R1); `PeriodStateFacade` (no-op returning `OPEN` until R2a creates payroll periods — Law 5 mutation routing from R1); `ApproverResolverPort` (R1 supplies reporting lines); `ReportingLinePort` for the `REPORTS` scope.

## 2.5 Negative Scope

R0 MUST NOT:

- implement any HR, leave, attendance, ticketing, billing, payroll, expense, AI or bot feature;
- grant any platform principal standing read access to tenant data, or ship a break-glass path (PA-16 is R2b) [BP] §2.7 p22;
- create a `BYPASSRLS` role, or any role with tenant-schema grants other than `app_rw` and `analytics_ro` (CONF-R0-04);
- run a TenantTx longer than 5 s, or perform network I/O inside any transaction (CONF-R0-05, ERRATA-R0-01);
- publish to BullMQ while an outbox transaction is open (CONF-R0-06, ERRATA-R0-02);
- implement multi-provider storage routing or storage migration (PA-22, R2b);
- execute OFFBOARDING→ARCHIVED or ARCHIVED→PURGED, or destroy any KMS key (PA-24, R2b);
- store money as JavaScript `number` or as bigint minor units (CONF-R0-02) — R0 has no money columns, but the lint rule ships;
- accept tenant context from a header, query parameter or body field [BP-CONSTRAINT] §1.1 p14;
- invent statutory values, retention periods (seed values only, OPEN-R0-06), RPO/RTO (OPEN-R0-01) or SLO numbers beyond §11.5.

---

# 3. Blueprint Traceability

## 3.1 Material sub-requirements (allocated REQ-R0-015 … REQ-R0-062)

| REQ | Parent | Sub-requirement | Blueprint ref |
|---|---|---|---|
| REQ-R0-015 | REQ-R0-001 | OIDC login; access tokens ≤ 5 min; refresh-token revocation | §5.1 p29, §2.3 p21 |
| REQ-R0-016 | REQ-R0-001 | MFA enforcement and step-up re-authentication for high-risk actions | §5.1 p29, §6.3 p32 |
| REQ-R0-017 | REQ-R0-001 | SAML federation for Enterprise tenants | §5.1 p29, §4.1 p27 |
| REQ-R0-018 | REQ-R0-001 | SCIM 2.0 user provisioning; tenant from verified SCIM credential | §5.1 p29, CONF-R0-07 |
| REQ-R0-019 | REQ-R0-001 | Super-Admin identity in a separate realm with mandatory MFA | [DERIVED] §2.1 p20, §2.7 p22 |
| REQ-R0-020 | REQ-R0-002 | RBAC roles and permissions evaluated with scopes (ABAC) | §14.1 PA-02 |
| REQ-R0-021 | REQ-R0-002 | Field-level access by data class; masking of unauthorized sensitive fields | §1.4 p16, §1.9 p19 |
| REQ-R0-022 | REQ-R0-003 | Legal entities, org units (departments, teams), locations, cost centres; effective-dated hierarchy | §14.1 PA-03, §11.11 p47 |
| REQ-R0-023 | REQ-R0-004 | TenantTx, GUC `app.current_tenant`, RLS template, Gate 1 CI scan | §1.1 p14-15, Gate 1 p50 |
| REQ-R0-024 | REQ-R0-004 | Tenant context only from the allowed sources on every path | §1.1 p14, Gate 13 p50 |
| REQ-R0-025 | REQ-R0-004 | DB roles and grants | §1.1 p14 |
| REQ-R0-026 | REQ-R0-004 | `control.tenant_routing` from Day 1 | §1.1 p15 |
| REQ-R0-027 | REQ-R0-004 | API standards: `/api/v1`, RFC 9457, Idempotency-Key, ETag/If-Match, cursor pagination, money strings | §11.1 p45, §1.3 p16 |
| REQ-R0-028 | REQ-R0-004 | Rate-limit tiers, 429 + Retry-After, degrade rules | §11.2 p45 |
| REQ-R0-029 | REQ-R0-005 | Per-tenant SHA-256 hash-chained audit | §1.4 p16 |
| REQ-R0-030 | REQ-R0-005 | Sensitive-read audit | §1.4 p16 |
| REQ-R0-031 | REQ-R0-005 | Daily export of chain head and rows to India WORM target | §1.4 p16 |
| REQ-R0-032 | REQ-R0-005 | Platform security audit (Class C) for console actions and kill-switch events | §9.2 p42, §2.1 p20 |
| REQ-R0-033 | REQ-R0-006 | Versioned JSON graphs, node types, publish-time validation (cycle, depth ≤ 10, reachability, terminal) | §3.3 p24 |
| REQ-R0-034 | REQ-R0-006 | Approver resolution at activation with fallback delegate → manager's manager → HR queue | §3.3 p24 |
| REQ-R0-035 | REQ-R0-006 | Timers (`due_at` sweeper + delayed jobs), SLA escalation, stuck-request sweeper | §3.3 p24 |
| REQ-R0-036 | REQ-R0-006 | CEL/JSONLogic conditions (no eval), dry-run simulator, in-flight version pinning | §3.3 p24 |
| REQ-R0-037 | REQ-R0-007 | Notification engine: channels, templates (EN, HI), dedupe, retry, status | §14.1 PA-07, §6.7 p33 |
| REQ-R0-038 | REQ-R0-008 | Entitlement bitmap, `@RequireFeature`, `QuotaService` with 80/100 % | §2.4 p21 |
| REQ-R0-039 | REQ-R0-008 | Feature flags and configuration hierarchy L0–L5 | master prompt §6.6 ([LLD-DECISION — PROVISIONAL]) |
| REQ-R0-040 | REQ-R0-008 | Custom-field registry (max 50 per entity, `pii_class`, `reportable`) | §3.3 p24 |
| REQ-R0-041 | REQ-R0-009 | Tenant lifecycle state machine (incl. CONF-R0-17 additions) | §2.1 p20, §4.6 p28 |
| REQ-R0-042 | REQ-R0-009 | Capability matrix as data; TenantGuard on every request path | §2.2 p20-21 |
| REQ-R0-043 | REQ-R0-009 | Kill-switch propagation p99 ≤ 5 s with synthetic probe | §2.3 p21, Gate 2 p50 |
| REQ-R0-044 | REQ-R0-009 | Two-person Super-Admin approval for non-emergency SECURITY_LOCK | §2.1 p20 |
| REQ-R0-045 | REQ-R0-010 | `IStorageProvider`, CF-R2 adapter, S3 ap-south-1 adapter with Object Lock | §3.4 p24-26, CONF-R0-08 |
| REQ-R0-046 | REQ-R0-010 | Upload and malware pipeline (quarantine → scan → verify → promote) | §3.4.5 p26 |
| REQ-R0-047 | REQ-R0-010 | Presign ≤ 5 min, pinned size/type, SHA-256; Class A/B app-layer encryption; no edge cache | §3.4.4 p25 |
| REQ-R0-048 | REQ-R0-011 | Key hierarchy: per-tenant KEK-A/KEK-B (AWS KMS), Class C platform key, DEK cache ≤ 5 min | §1.9 p18-19, CONF-R0-09 |
| REQ-R0-049 | REQ-R0-011 | Per-tenant per-class HMAC blind indexes | §1.9 p19 |
| REQ-R0-050 | REQ-R0-011 | Data dictionary, column classification CI check, `retention_policies` | §9.1 p41, §11.6 p47 |
| REQ-R0-051 | REQ-R0-011 | PII masking logger and build-failing leak test | §1.9 p19 |
| REQ-R0-052 | REQ-R0-011 | KMS key-count, quota, usage and cost telemetry | OPEN-R0-04 closure |
| REQ-R0-053 | REQ-R0-012 | OpenTelemetry traces/metrics/logs tagged `tenant_id`, `request_id`, `actor_id`; telemetry stays in India | §11.5 p46, §11.4 p46 |
| REQ-R0-054 | REQ-R0-012 | SLO dashboards, burn alerts, DLQ/KMS/queue-starvation alerts | §11.5 p46 |
| REQ-R0-055 | REQ-R0-013 | PR gates: SAST, dependency, container, secret detection, RLS suite; DAST on staging; annual pentest | §5.5 p30, §11.8 p47 |
| REQ-R0-056 | REQ-R0-013 | Managed secret store, rotation ≤ 90 days, least-privilege IAM reviewed quarterly | §5.5 p30, §11.8 p47 |
| REQ-R0-057 | REQ-R0-013 | `feature-matrix.yml` validator and capacity budget file | §12.3 p48 |
| REQ-R0-058 | REQ-R0-014 | Transactional outbox; relay claim → publish → ack; per-aggregate order | §1.2 p15, ERRATA-R0-02 |
| REQ-R0-059 | REQ-R0-014 | Inbox de-duplication `(consumer_name, event_id)` | §1.2 p16 |
| REQ-R0-060 | REQ-R0-014 | Queue classes, retry (5 s × 2, ±20 %, 8 attempts), DLQ + alert | §1.2 p16, §1.7 p18 |
| REQ-R0-061 | REQ-R0-014 | Signed job envelope (≤ 24 h, HMAC) | §1.1 p14 |
| REQ-R0-062 | REQ-R0-014 | Versioned event schema registry; consumers tolerate unknown fields | §11.6 p47 |

Next free: REQ-R0-063.

## 3.2 Traceability table

`TRC-R0-NNN` is the traceability record ID (new family, registered in `CURRENT_STATE.md`). DB/API/EVT/JOB/TEST IDs are defined in Sections 6, 7, 9 and 15.

| Traceability ID | Requirement ID | Feature ID | Blueprint Ref | Requirement Summary | LLD Section | Domain | DB | API | Events/Jobs | Test IDs |
|---|---|---|---|---|---|---|---|---|---|---|
| TRC-R0-001 | REQ-R0-015 | PA-01 | §5.1, §2.3 | OIDC login, 5-min tokens, refresh revocation | 5.4.2, 7.1, 13.1 | DOM-002 | DB-010, DB-021 | API-001..004 | EVT-005..007, JOB-020 | TEST-001, TEST-002 |
| TRC-R0-002 | REQ-R0-016 | PA-01 | §5.1, §6.3 | MFA, step-up | 5.4.2, 13.1 | DOM-002 | DB-054 | API-004, API-013 | — | TEST-003 |
| TRC-R0-003 | REQ-R0-017 | PA-01 | §5.1 | SAML federation | 5.4.2, 11.5 | DOM-002 | DB-008 | API-013 | — | TEST-004 |
| TRC-R0-004 | REQ-R0-018 | PA-01 | §5.1 | SCIM provisioning (CONF-R0-20 paging) | 5.4.2, 6.3, 11.5 | DOM-002 | DB-009, DB-010, DB-011, DB-021, DB-022 | API-009..012 | EVT-005..008 | TEST-005, TEST-006 |
| TRC-R0-005 | REQ-R0-019 | PA-01 | §2.1, §2.7 | Platform realm, MFA | 5.4.2, 13.1 | DOM-002 | DB-007 | API-056..069 | — | TEST-007 |
| TRC-R0-006 | REQ-R0-020 | PA-02 | §14.1 | RBAC + scopes | 5.4.3, 13.1 | DOM-003 | DB-028..030, DB-054..057 | API-014..019 | EVT-008, JOB-024 | TEST-008, TEST-009 |
| TRC-R0-007 | REQ-R0-021 | PA-02 | §1.4, §1.9 | Field access by class, masking | 7.2, 13.1, 13.2 | DOM-003 | DB-054 | API-004, API-005, API-007 | — | TEST-010 |
| TRC-R0-008 | REQ-R0-022 | PA-03 | §14.1, §11.11 | Org structure, effective-dated | 5.4.4, 6.2.4 | DOM-004 | DB-031..035 | API-020..028 | EVT-009..012 | TEST-011, TEST-012 |
| TRC-R0-009 | REQ-R0-023 | PA-04 | §1.1, Gate 1 | TenantTx, RLS, Gate 1 | 5.4.1, 6.2, 6.3, 8 | DOM-001 | DB-000, all `app.*` | — | — | TEST-013, TEST-014, TEST-068 |
| TRC-R0-010 | REQ-R0-024 | PA-04 | §1.1, Gate 13 | Tenant-context sources | 6.3, 9.2, 13.3 | DOM-001 | DB-008, DB-009 | API-009..011, API-055 | all JOB, JobEnvelope | TEST-015..019 |
| TRC-R0-011 | REQ-R0-025 | PA-04 | §1.1 | DB roles and grants | 6.2.1, 18.2 | DOM-001 | DB-000 | — | — | TEST-020 |
| TRC-R0-012 | REQ-R0-026 | PA-04 | §1.1 | tenant_routing Day 1 | 6.2.2 | DOM-007 | DB-002 | API-056 | JOB-016 | TEST-021 |
| TRC-R0-013 | REQ-R0-027 | PA-04 | §11.1, §1.3 | API standards | 7.2–7.4, 8.3 | DOM-001 | DB-027 | all | — | TEST-022..024 |
| TRC-R0-014 | REQ-R0-028 | PA-04 | §11.2 | Rate limits | 7.1, 10 | DOM-001 | — | all | — | TEST-025 |
| TRC-R0-015 | REQ-R0-029 | PA-05 | §1.4 | Hash chain | 5.4.5, 6.2.4, 13.4 | DOM-005 | DB-038..040 | API-045, API-046 | JOB-006, JOB-007 | TEST-026, TEST-027 |
| TRC-R0-016 | REQ-R0-030 | PA-05 | §1.4 | Sensitive-read audit | 7.2, 13.4 | DOM-005 | DB-038 | API-005, API-007, API-045, API-051 | JOB-007 | TEST-010, TEST-028 |
| TRC-R0-017 | REQ-R0-031 | PA-05 | §1.4 | WORM export | 5.4.5, 13.4 | DOM-005 | DB-041, DB-016, DB-017 | API-046 | JOB-008 | TEST-029 |
| TRC-R0-018 | REQ-R0-032 | PA-05 | §9.2 | Platform audit Class C | 13.4 | DOM-007 | DB-006, DB-024 | API-069 | JOB-009 | TEST-030 |
| TRC-R0-019 | REQ-R0-033 | PA-06 | §3.3 | Graph + publish validation | 7.2, 11.1 | DOM-012 | DB-047, DB-048 | API-033..037 | — | TEST-031, TEST-032 |
| TRC-R0-020 | REQ-R0-034 | PA-06 | §3.3 | Approver resolution + fallback | 11.1 | DOM-012 | DB-050, DB-053 | API-040, API-041, API-053 | EVT-015, EVT-017, JOB-023 | TEST-033 |
| TRC-R0-021 | REQ-R0-035 | PA-06 | §3.3 | Timers, SLA, stuck sweeper | 9.2, 11.1 | DOM-012 | DB-051 | — | JOB-011, JOB-012 | TEST-034 |
| TRC-R0-022 | REQ-R0-036 | PA-06 | §3.3 | CEL, simulator, pinning | 11.1 | DOM-012 | DB-048, DB-049, DB-052 | API-036, API-038, API-039 | EVT-014, EVT-016, EVT-018 | TEST-032, TEST-035 |
| TRC-R0-023 | REQ-R0-037 | PA-07 | §14.1, §6.7 | Notification engine | 5.4.11, 11.2 | DOM-011 | DB-043..046, DB-063 | API-042..044 | JOB-013, JOB-014 | TEST-036, TEST-037 |
| TRC-R0-024 | REQ-R0-038 | PA-09 | §2.4 | Entitlements, quotas | 5.4.8, 10 | DOM-008 | DB-012, DB-013, DB-023, DB-058, DB-059 | API-029, API-061, API-062 | EVT-003, EVT-004 | TEST-038, TEST-039 |
| TRC-R0-025 | REQ-R0-039 | PA-09 | prompt §6.6 | Config hierarchy, flags | 6.6 | DOM-008 | DB-014, DB-015, DB-036 | API-030, API-031, API-063 | EVT-013 | TEST-040 |
| TRC-R0-026 | REQ-R0-040 | PA-09 | §3.3 | Custom-field registry | 6.6 | DOM-008 | DB-037 | API-032 | EVT-021 | TEST-041 |
| TRC-R0-027 | REQ-R0-041 | PA-13 | §2.1, §4.6 | Tenant lifecycle + provisioning | 5.2.1, 5.2.2 | DOM-007 | DB-001, DB-003, DB-019, DB-020 | API-056..058 | EVT-001, EVT-002, JOB-003, JOB-016 | TEST-042 |
| TRC-R0-028 | REQ-R0-042 | PA-13 | §2.2 | Capability matrix, TenantGuard | 5.4.7, 6.5 | DOM-007 | DB-005 | all | — | TEST-043 |
| TRC-R0-029 | REQ-R0-043 | PA-13 | §2.3, Gate 2 | Kill-switch SLO, probe | 5.4.7, 10, 14.1 | DOM-007 | DB-001 | API-058 | EVT-001, JOB-017 | TEST-044, TEST-045 |
| TRC-R0-030 | REQ-R0-044 | PA-13 | §2.1 | Two-person approval | 5.2.1, 5.2.3 | DOM-007 | DB-004 | API-058..060 | — | TEST-046 |
| TRC-R0-031 | REQ-R0-045 | PA-21 | §3.4 | Storage port + CF-R2/S3/MinIO adapters | 5.4.10, 11.3 | DOM-010 | DB-016, DB-017, DB-042 | API-064, API-065 | JOB-021 | TEST-047 |
| TRC-R0-032 | REQ-R0-046 | PA-21 | §3.4.5 | Upload + malware pipeline | 5.2.4, 11.3 | DOM-010 | DB-042, DB-062 | API-047..052 | EVT-019, EVT-020, EVT-022, JOB-010, JOB-015, JOB-025 | TEST-048, TEST-049 |
| TRC-R0-033 | REQ-R0-047 | PA-21 | §3.4.4 | Presign, encryption, no edge cache | 11.3, 13.2 | DOM-010 | DB-042 | API-047..051 | — | TEST-050 |
| TRC-R0-034 | REQ-R0-048 | PA-23 | §1.9 | Key hierarchy (CONF-R0-19) | 5.4.9, 13.2 | DOM-009 | DB-018, DB-019 | API-066 | JOB-016 | TEST-051, TEST-052 |
| TRC-R0-035 | REQ-R0-049 | PA-23 | §1.9 | Blind-index HMAC | 5.4.9 | DOM-009 | DB-018, DB-022, DB-010 | — | JOB-018 | TEST-053 |
| TRC-R0-036 | REQ-R0-050 | PA-23 | §9.1, §11.6 | Data dictionary, retention | 6.5, 15.3 | DOM-009 | DB-060, DB-061 | — | — | TEST-054 |
| TRC-R0-037 | REQ-R0-051 | PA-23 | §1.9 | Log masking + leak test | 14.1 | DOM-013 | — | — | — | TEST-055 |
| TRC-R0-038 | REQ-R0-052 | PA-23 | OPEN-R0-04 closure | KMS telemetry | 5.4.9, 14.1 | DOM-009 | DB-018 | API-066 | JOB-019 | TEST-056 |
| TRC-R0-039 | REQ-R0-053 | PA-26 | §11.5, §11.4 | OTel conventions, India residency | 14.1 | DOM-013 | — | — | — | TEST-057 |
| TRC-R0-040 | REQ-R0-054 | PA-26 | §11.5 | Dashboards, alerts | 14.1 | DOM-013 | — | — | JOB-005, JOB-017, JOB-022 | TEST-058 |
| TRC-R0-041 | REQ-R0-055 | PA-28 | §5.5, §11.8 | CI security gates | 15.3 | DOM-014 | — | — | — | TEST-059 |
| TRC-R0-042 | REQ-R0-056 | PA-28 | §5.5, §11.8 | Secrets, IAM | 14.5 | DOM-014 | — | — | — | TEST-060 |
| TRC-R0-043 | REQ-R0-057 | PA-28 | §12.3 | feature-matrix validator | 15.3 | DOM-014 | — | — | — | TEST-061 |
| TRC-R0-044 | REQ-R0-058 | PA-29 | §1.2 | Outbox relay | 9.2 | DOM-006 | DB-020, DB-025 | — | JOB-001..004 | TEST-062, TEST-063 |
| TRC-R0-045 | REQ-R0-059 | PA-29 | §1.2 | Inbox de-duplication | 9.2 | DOM-006 | DB-026 | — | all consumers | TEST-064 |
| TRC-R0-046 | REQ-R0-060 | PA-29 | §1.2, §1.7 | Queues, retry, DLQ | 9.2 | DOM-006 | — | API-067, API-068 | JOB-005, all | TEST-065, TEST-066 |
| TRC-R0-047 | REQ-R0-061 | PA-29 | §1.1 | Signed envelope | 9.2, 13.3 | DOM-006 | — | — | all JOB | TEST-017 |
| TRC-R0-048 | REQ-R0-062 | PA-29 | §11.6 | Schema registry | 9.1 | DOM-006 | DB-064 | — | EVT-001..022 | TEST-067 |

Coverage: 14/14 features, 62/62 REQ IDs (REQ-R0-001..014 via their sub-requirements), every TRC row has ≥ 1 test ID. Verified in Section 18.

---

# 4. Architecture Overview & Monorepo

## 4.1 Logical, physical and runtime architecture

**Logical** [BP] §1.2 p15: one modular monolith. Modules talk through typed NestJS facades (DTOs only) or through outbox events. Cross-module SQL joins and repository imports are prohibited and enforced by `eslint-plugin-boundaries` and `dependency-cruiser`.

**Physical** [BP] §5.2 p29-30: managed containers (ECS Fargate or equivalent) provisioned by Terraform, in `ap-south-1`. PostgreSQL 16+ Multi-AZ with one read replica and PITR; cross-region snapshot copy to `ap-south-2`. Redis ×3 (`redis-cache` allkeys-lru, `redis-queue` noeviction, `redis-control` noeviction + persistence) [BP] §5.3 p30. Object storage via `IStorageProvider`. AWS KMS Mumbai. WAF + rate limiting at the edge. PgBouncer in transaction mode in front of the primary.

**Runtime deployables** (one codebase):

| Deployable | Runs | Source |
|---|---|---|
| `api` | HTTP: web, SCIM, inbound webhooks, platform console API. Stateless. No work > 50 ms CPU | [BP] §5.2, §1.7 |
| `worker` | One process group per queue class: `platform`, `notifications`, `documents` (dispatch only), `exports`, `imports`, `billing`, `payroll`, `ai`. R0 runs `platform` and `notifications` | [BP] §1.7 p18 + [LLD-DECISION] `platform` class |
| `doc-worker` pool | Malware scan (ClamAV `clamd`), PDF and export rendering; consumes `documents` | [BP] §3.4.5 p26, A2.2 p9 |
| `scheduler` process group (inside `worker`) | BullMQ repeatable jobs: tenant fan-out, sweeps, relay safety net. Exactly one active leader via BullMQ repeatable-job de-duplication | [LLD-DECISION] Phase 0 §F.2 |
| `web` | React 19 SPA (Tenant Admin screens + Super-Admin console), static on CDN (public bucket rule) | [BP] §5.1 |

`[LLD-DECISION]` The `platform` queue class carries platform infrastructure jobs (outbox relay, audit chainer, sweeps, workflow timers, crypto jobs, partition checks). It is not a business workload class, so it does not change §1.7's workload separation.

## 4.2 Flows

| Flow | Path |
|---|---|
| Request | WAF → `api` (Fastify) → JWT verify (JWKS, cached) → `TenantContextResolver` (source table §6.3) → `TenantGuard` (status + capability) → rate limiter → `@RequireFeature` → `AuthorizationGuard` → controller → application service → `TenantTx` (PostgreSQL via PgBouncer) → commit → post-commit hooks (work signal, cache invalidation) → response |
| Async | Producer writes business rows + `outbox_events` in one TenantTx → post-commit work signal (Redis) → relay job (per tenant, signed envelope) → claim TenantTx → BullMQ enqueue per consumer → ack TenantTx → consumer worker verifies envelope → TenantTx: inbox insert + handler → commit |
| Event | Event registry (`packages/contracts/events`) maps `event_type@version` → consumer list. Relay fans out one job per consumer, job id `{consumer}:{event_id}` |
| DB | `app_rw` via PgBouncer (transaction mode) for tenant plane; `control_rw` / `platform_ro` pools for control plane; `analytics_ro` on replica (RLS enforced); `migrator` direct connection for migrations only |
| Cache | Per-process LRU (tenant status ≤ 2 s, permission sets, config) → `redis-cache` / `redis-control` → PostgreSQL. All Redis keys `t:{tenantId}:…` [BP] §5.3 |
| Queue | BullMQ on `redis-queue`; per-class queues + `{class}.dlq`; per-tenant concurrency caps via job-group keys |
| Object storage | `StorageRouterService.forTenant()` → adapter (`CF-R2`, `S3-APS1`, `MINIO`); Class A/B bytes encrypted in `api`/`worker` before leaving the platform |

## 4.3 Monorepo

`[LLD-DECISION]` (decision register, not an ADR — Blueprint §5.1 p29 already allows "Turborepo or Nx"): **Turborepo + pnpm workspaces**. Module boundaries are enforced by the Blueprint-named tools (`eslint-plugin-boundaries`, `dependency-cruiser`), which Turborepo does not duplicate; Nx's own boundary rules would be a second, overlapping mechanism. Switching later is a build-tool change with no runtime effect.

```text
apps/
  api/                 NestJS (Fastify) HTTP deployable          owner: Platform squad
  worker/              BullMQ consumers + scheduler              owner: Platform squad
  doc-worker/          ClamAV + rendering                        owner: Platform squad
  web/                 React 19 SPA (tenant admin + console)     owner: Web & Mobile squad
packages/
  contracts/           Zod schemas, OpenAPI, event schemas, error codes, permission keys   owner: Architecture Owner (CODEOWNERS)
  kernel/              TenantTx, TenantContext, envelope signer/verifier, UUIDv7, MoneyString, Problem+JSON  owner: Platform
  db/                  SQL migrations (canonical), Prisma schema mapping, Gate 1 scanner   owner: Platform
  modules/
    identity/ authz/ org/ tenancy/ audit/ eventing/ control-plane/ config/
    crypto/ storage/ notification/ workflow/ observability/
  adapters/
    idp-*/ kms-aws/ storage-s3compat/ clamav/ email-*/ push-*/ otel-exporter/
  ui/                  shadcn/ui component library, i18n keys    owner: Web & Mobile squad
  test-kit/            tenant fixtures, isolation matrix harness owner: QA & SRE squad
tools/
  feature-matrix/      feature-matrix.yml + validator + capacity-budget.yml
  ci/                  lint rules: no-tenant-literal, no-money-number, prisma-import-ban
```

## 4.4 Module dependency direction

```text
API (controllers, DTO validation)
 ↓
Application (commands/queries, transactions, authz calls)
 ↓
Domain (entities, value objects, policies — no I/O)
 ↓
Ports (interfaces: repositories, IdentityProviderPort, IStorageProvider, KmsPort, …)
 ↓
Infrastructure (Prisma repositories inside TenantTx, adapters)
```

Rules: no circular module dependencies (`dependency-cruiser` `no-circular`); a module imports another module only through `packages/modules/<x>/public` (facade + DTOs); `PrismaClient` import allowed only in `packages/kernel/tenant-tx` and `packages/modules/*/infrastructure` through the TenantTx provider (ESLint `no-restricted-imports`) [BP-CONSTRAINT] §1.1 p15.

Allowed module dependency edges (R0):

| Module | May call (facade) |
|---|---|
| tenancy (kernel) | none |
| crypto | tenancy |
| audit | tenancy, crypto |
| eventing | tenancy |
| identity | tenancy, crypto, audit, eventing, control-plane (status read) |
| authz | tenancy, identity, org, audit |
| org | tenancy, audit, eventing |
| config | tenancy, audit, eventing |
| control-plane | crypto, audit, eventing, storage (provisioning), identity (IdP org creation) |
| storage | tenancy, crypto, audit, eventing, config |
| notification | tenancy, identity, config, audit, eventing |
| workflow | tenancy, authz, org, notification, audit, eventing, config |
| observability | none (cross-cutting instrumentation) |

## 4.5 DTO / Domain / Persistence

| Layer | Form | Example (org unit) |
|---|---|---|
| API DTO | Zod schema in `packages/contracts`, JSON, `camelCase`, IDs as UUIDv7 strings, money as `MoneyString`, timestamps ISO-8601 with offset | `OrgUnitDto { id, code, name, kind, parentId, effectiveFrom, effectiveTo, version }` |
| Command/Query | Application input; carries `TenantContext`, actor, idempotency key | `CreateOrgUnitCommand` |
| Domain | Entity with invariants; no persistence annotations | `OrgUnit` with `move(newParent, from)` |
| Persistence | Prisma model mapped from SQL DDL (`snake_case`) | `app.org_units` row |

Persistence rows never leave the infrastructure layer. Facades return DTOs [BP] §1.2 p15.

## 4.6 Diagrams

```mermaid
flowchart LR
  U["Users: Tenant Admin, Employee, Super-Admin"] --> WAF["WAF and rate limit"]
  WAF --> API["api deployable"]
  IDP["Managed IdP: OIDC, SAML, SCIM client"] --> API
  API --> PGB["PgBouncer txn mode"]
  PGB --> PG["PostgreSQL 16 primary ap-south-1"]
  PG --> REP["Read replica"]
  API --> RC["redis-control"]
  API --> RCA["redis-cache"]
  API --> RQ["redis-queue BullMQ"]
  RQ --> WK["worker: platform, notifications"]
  RQ --> DW["doc-worker: ClamAV"]
  WK --> PGB
  DW --> PGB
  API --> ST["IStorageProvider: CF-R2, S3 ap-south-1"]
  DW --> ST
  WK --> ST
  API --> KMS["AWS KMS Mumbai"]
  WK --> KMS
  WK --> NP["Email and push providers"]
  API --> OT["OTel collector India"]
  WK --> OT
```

```mermaid
sequenceDiagram
  participant C as Client
  participant A as api
  participant G as TenantGuard
  participant D as PostgreSQL
  participant R as redis-queue
  participant W as worker
  C->>A: POST /api/v1/... Bearer JWT, Idempotency-Key
  A->>A: verify JWT, resolve tid
  A->>G: status and capability WRITE
  G-->>A: ALLOW
  A->>D: TenantTx set_config app.current_tenant, business rows, outbox row
  D-->>A: commit
  A->>R: post-commit work signal outbox dirty tenant
  A-->>C: 201 + ETag
  W->>D: relay claim TenantTx then commit
  W->>R: enqueue consumer jobs with signed envelope
  W->>D: ack TenantTx published_at
```

## 4.7 ADRs introduced (first-use order; full text in Section 16.1)

| ADR | Title | Source |
|---|---|---|
| LLD-R0-ADR-001 | TenantTx ≤ 5 s and long-work transaction boundary | CONF-R0-05, ERRATA-R0-01 |
| LLD-R0-ADR-002 | Control-schema allowlist, control-plane DB roles, no BYPASSRLS | CONF-R0-04 |
| LLD-R0-ADR-003 | PgBouncer / Prisma prepared-statement and pooling mode (spike) | CONF-R0-14 |
| LLD-R0-ADR-004 | Outbox relay claim/publish/ack boundary, tenant work signal, per-aggregate ordering | CONF-R0-06, ERRATA-R0-02 |
| LLD-R0-ADR-005 | Verified-credential tenant-context sources | CONF-R0-07 |
| LLD-R0-ADR-006 | Identity anchor: user account ↔ person ↔ employee | Phase 0 §F.2 |
| LLD-R0-ADR-007 | `audit_events` family: partitioning, uniqueness and asynchronous chaining | CONF-R0-13, Phase 0 §F.2 |
| LLD-R0-ADR-008 | S3 ap-south-1 WORM adapter in R0 with single-provider storage config | CONF-R0-08 |
| LLD-R0-ADR-009 | Managed IdP behind `IdentityProviderPort` | OPEN-R0-02 |
| LLD-R0-ADR-010 | Tenant key hierarchy and DR-region key availability (no root key; multi-Region KEKs) | CONF-R0-19, ERRATA-R0-03 (added at CKPT-R0-REM-02) |

---

# 5. Domain Design — Vertical Slices

## 5.0 Domain register

| Domain ID | Module | Features | Responsibility |
|---|---|---|---|
| LLD-R0-DOM-001 | tenancy (kernel) | PA-04 | TenantContext, TenantTx, tenant-context resolution, idempotency store, API conventions |
| LLD-R0-DOM-002 | identity | PA-01 | User accounts, IdP integration, sessions, SCIM, platform operators |
| LLD-R0-DOM-003 | authz | PA-02 | Permissions, roles, assignments, scopes, field access |
| LLD-R0-DOM-004 | org | PA-03 | Legal entities, org units, locations, cost centres |
| LLD-R0-DOM-005 | audit | PA-05 | Audit staging, chain, sensitive reads, WORM export |
| LLD-R0-DOM-006 | eventing | PA-29 | Outbox, relay, inbox, queues, envelopes, event registry |
| LLD-R0-DOM-007 | control-plane | PA-13 | Tenants, lifecycle, capability matrix, TenantGuard, approvals, provisioning, routing |
| LLD-R0-DOM-008 | config | PA-09 | Entitlements, quotas, flags, configuration hierarchy, custom-field registry |
| LLD-R0-DOM-009 | crypto | PA-23 | Keys, envelope encryption, blind indexes, data dictionary, retention policies |
| LLD-R0-DOM-010 | storage | PA-21 | Storage port, adapters, objects, upload/scan pipeline |
| LLD-R0-DOM-011 | notification | PA-07 | Channels, templates, dispatch, delivery log |
| LLD-R0-DOM-012 | workflow | PA-06 | Definitions, versions, instances, tasks, timers, delegations |
| LLD-R0-DOM-013 | observability | PA-26 | Telemetry conventions, PII masking, SLOs, probes |
| LLD-R0-DOM-014 | secops | PA-28 | CI gates, secrets, IAM review, feature-matrix validator |

## 5.1 Data Ownership Matrix

| Entity/Data | Owner | Write Authority | Readers | External Sync | Lifecycle Owner |
|---|---|---|---|---|---|
| `control.tenants`, status history | control-plane | Control-plane service (`control_rw`) | TenantGuard (`platform_ro`, cache), console | IdP organization (provisioning) | control-plane |
| `control.capability_matrix` | control-plane | Seed migrations only | TenantGuard | — | control-plane |
| `control.tenant_routing`, `tenant_storage_configs`, `storage_providers` | control-plane (routing), storage (provider config) | Control-plane provisioning; storage provider probe | StorageRouter, tenancy | Provider capability probe | control-plane |
| `control.tenant_entitlements`, `tenant_quotas`, `feature_flags*` | config | Control-plane console APIs | `EntitlementService` via `redis-control` bitmap | Billing (R1) writes through facade | config |
| `control.tenant_keys` | crypto | Crypto provisioning job | CryptoService | AWS KMS | crypto |
| `control.credential_mappings`, `webhook_mappings` | identity (SCIM tokens), eventing (webhooks) | Identity service, control-plane | TenantContextResolver (`platform_ro`) | IdP organization id | identity |
| `control.platform_operators`, `approval_requests`, `platform_audit_events`, `control.outbox_events` | control-plane | Control-plane service | Console | — | control-plane |
| `app.user_accounts`, `persons`, `person_pii` | identity | Identity service (SCIM, invitations, login JIT link) | authz, workflow, notification via `IdentityFacade` | IdP subject | identity (R1 core-hr becomes write authority for person attributes through `IdentityFacade.updatePersonPii`) |
| `app.roles`, `role_permissions`, `role_assignments` | authz | Authz service | AuthorizationGuard (cached) | SCIM group mapping | authz |
| `app.legal_entities`, `org_units`, `org_unit_parents`, `locations`, `cost_centres` | org | Org service | authz (scope trees), workflow, R1 core-hr | — | org |
| `app.config_values`, `custom_field_definitions` | config | Config service | All modules via `ConfigFacade` | — | config |
| `app.audit_pending`, `audit_events`, `audit_chain_heads`, `audit_exports` | audit | `AuditFacade.record` (any module, in its TenantTx); chainer job | Audit API (`audit.read`) | WORM bucket | audit |
| `app.outbox_events`, `inbox_events` | eventing | Producers via `OutboxFacade.append`; relay; consumers via `InboxFacade` | Relay | BullMQ | eventing |
| `app.idempotency_keys` | tenancy | Idempotency interceptor | Same | — | tenancy |
| `app.storage_objects` | storage | Storage service, scan worker | Owning modules via `StorageFacade` | Object provider | storage |
| `app.notification_*` | notification | Notification service, dispatcher | Delivery-log API | Email/push providers | notification |
| `app.workflow_*`, `delegations` | workflow | Workflow runtime | Owning modules via `WorkflowFacade`; inbox projection (R1) | — | workflow |
| `ref.*` (permissions, system roles, modules, quotas, data dictionary, retention policies, upload purposes, notification templates, event registry) | owning module per table | Seed migrations (`migrator`) only | All via SELECT | — | owning module |

No module writes another module's tables; all cross-module writes go through the owner's facade.

## 5.2 State Machines

### 5.2.1 Tenant lifecycle (PA-13) [BP] §2.1 p20 + CONF-R0-17

```mermaid
stateDiagram-v2
  [*] --> PROVISIONED
  PROVISIONED --> TRIAL
  PROVISIONED --> ACTIVE
  TRIAL --> ACTIVE
  ACTIVE --> PAST_DUE
  PAST_DUE --> ACTIVE
  PAST_DUE --> RESTRICTED
  RESTRICTED --> ACTIVE
  ACTIVE --> OFFBOARDING
  RESTRICTED --> OFFBOARDING
  OFFBOARDING --> ARCHIVED
  ARCHIVED --> PURGED
  PURGED --> [*]
  PROVISIONED --> SECURITY_LOCK
  TRIAL --> SECURITY_LOCK
  ACTIVE --> SECURITY_LOCK
  PAST_DUE --> SECURITY_LOCK
  RESTRICTED --> SECURITY_LOCK
  OFFBOARDING --> SECURITY_LOCK
  ARCHIVED --> SECURITY_LOCK
  SECURITY_LOCK --> PRIOR_STATE
  PRIOR_STATE: restore status_before_lock
```

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TL-01 | PROVISIONED | `activate(mode=TRIAL\|ACTIVE)` | provisioning job COMPLETE; `verified_entity_ref` set [BP]; R0: sales activation by Super-Admin (checkout is R1) | Super-Admin | `tenants.status`, `status_version+1`, history row | Redis status SET + PUBLISH (post-commit) | EVT-001 | platform audit + tenant audit | 409 `CONTROL_TRANSITION_INVALID` | none | `Idempotency-Key`; same target → 200 replay |
| TL-02 | TRIAL | `trial_converted` | R1 billing; in R0 Super-Admin only | Super-Admin / billing (R1) | same | same | EVT-001 | both | same | none | same |
| TL-03 | ACTIVE | `invoice_overdue` | billing rail rules §4.6 (R1) | Billing engine (R1) | same | same | EVT-001 | both | same | none | billing event id |
| TL-04 | PAST_DUE | `payment_received` | payment allocated (§4.6 "restores ACTIVE") | Billing engine (R1) | same | same | EVT-001 | both | — | none | billing event id |
| TL-05 | PAST_DUE | `grace_expired` | grace 7 days elapsed, extensions ≤ 2 [BP] §4.6; **deferred while a payroll run is QUEUED..SETTLED** (`PayrollRunStateFacade`, no-op `false` until R2a) | Billing engine or Super-Admin override | same | same | EVT-001 | both | deferred → retried by JOB-016 | none | (tenant, status_version) |
| TL-06 | RESTRICTED | `payment_received` | §4.6 | Billing engine (R1) | same | same | EVT-001 | both | — | none | same |
| TL-07 | ACTIVE, RESTRICTED | `offboard_requested` | tenant admin request or contract end | Tenant admin (step-up) or Super-Admin | same | none in R0 (export workflow R2b) | EVT-001 | both | — | none | same |
| TL-08 | OFFBOARDING | `export_window_elapsed` | **BLOCKED in R0** (PA-24 R2b) | Scheduler | — | — | — | — | 409 `CONTROL_TRANSITION_NOT_AVAILABLE` | — | — |
| TL-09 | ARCHIVED | `retention_expired` | **BLOCKED in R0** | Scheduler + Super-Admin sign-off | — | — | — | — | same | — | — |
| TL-10 | any except PURGED, SECURITY_LOCK | `security_lock(emergency=false)` | approved `approval_requests` row with `approved_by ≠ requested_by` (both active operators) | Super-Admin ×2 | status, `status_before_lock` | revoke refresh tokens via `IdentityProviderPort.revokeTenantSessions` (post-commit, retried JOB-020) | EVT-001 | both | IdP revoke failure → retry; access tokens expire ≤ 5 min | none | approval id |
| TL-11 | any except PURGED, SECURITY_LOCK | `security_lock(emergency=true)` | reason required; creates a post-hoc review approval request that a second operator must acknowledge | Super-Admin ×1 | same | same + page on-call | EVT-001 | both, flagged `emergency` | same | none | approval id |
| TL-12 | SECURITY_LOCK | `security_unlock` | approved two-person request; target = `status_before_lock` | Super-Admin ×2 | status, clear `status_before_lock` | Redis | EVT-001 | both | — | none | approval id |

Rules: unlisted states (PROVISIONED, ARCHIVED, PURGED) deny every capability (fail-closed, CONF-R0-17). Every transition writes `control.tenant_status_history`, a platform audit row, a tenant audit row (when the tenant has key material) and a `control.outbox_events` row [BP] §2.1 p20. `status_version` is the optimistic-concurrency token: transitions use `UPDATE … WHERE id = $1 AND status_version = $2`. OPEN-R0-07: until Super-Admin #2 exists, TL-10 and TL-12 cannot complete in production; only TL-11 (emergency) is available.

### 5.2.2 Tenant provisioning saga (PA-13)

States `PENDING → KEYS_CREATED → STORAGE_CONFIGURED → TENANT_SEEDED → IDP_ORG_CREATED → ADMIN_INVITED → COMPLETE`, terminal failure `FAILED_NEEDS_OPERATOR`.

| ID | Step | External I/O | DB write (short tx) | Idempotency | Failure |
|---|---|---|---|---|---|
| PV-01 | create KMS KEK-A, KEK-B (tags `tenant_id`, `class`, `env`) | KMS `CreateKey`, `CreateAlias` | `control.tenant_keys` rows | alias `alias/ems/{env}/t/{tenant_id}/kek-{a\|b}` checked first | retry JOB-016 backoff; after 8 → FAILED |
| PV-02 | generate HMAC-A, HMAC-B, AUDIT-B keys (32 bytes), wrap with KEK | KMS `GenerateDataKey` | `control.tenant_keys` | (tenant, purpose, version=1) unique | same |
| PV-03 | storage config + routing | none (provider already probed) | `tenant_storage_configs`, `tenant_routing` | PK tenant_id | same |
| PV-04 | seed tenant: system roles copied to `app.roles`, default config, audit chain head | none | TenantTx (envelope from platform scheduler) | `ON CONFLICT DO NOTHING` | same |
| PV-05 | IdP organization | `IdentityProviderPort.createOrganization` | `webhook_mappings` (provider `idp`) | external id stored; lookup before create | same |
| PV-06 | invite first tenant admin | `IdentityProviderPort.inviteUser` | `app.user_accounts` INVITED + role assignment | (tenant, email_hash) unique | same |

### 5.2.3 Two-person approval request (PA-13)

`PENDING → APPROVED → EXECUTED`; `PENDING → REJECTED`; `PENDING → EXPIRED` (after 24 h `[ASSUMPTION]`); `APPROVED → EXECUTION_FAILED → EXECUTED` (retry). Guard on APPROVED: `approved_by <> requested_by` (DB CHECK) and approver has `platform.approval.decide`.

### 5.2.4 Storage object (PA-21) [BP] §3.4.5 p26

```mermaid
stateDiagram-v2
  [*] --> PENDING_UPLOAD
  PENDING_UPLOAD --> QUARANTINED: upload completed
  PENDING_UPLOAD --> EXPIRED: no completion within presign TTL plus grace
  QUARANTINED --> PROMOTED: scan VERIFIED and sha256 and type match
  QUARANTINED --> REJECTED: INFECTED or mismatch
  PROMOTED --> DELETED: owner delete, not on legal hold
  REJECTED --> [*]
  EXPIRED --> [*]
  DELETED --> [*]
```

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| SO-01 | — | `initiate` | purpose allowed; size ≤ purpose max; type in allowlist; entitlement; quota `storage_gb` | user/module | insert `PENDING_UPLOAD`, `scan_status=PENDING` | presign PUT (public) or stream URL (A/B) | — | audit `storage.object.initiated` | 422/403 | — | `Idempotency-Key` → same object id |
| SO-02 | PENDING_UPLOAD | `complete` | provider `headObject` size = declared; caller = creator | user | `QUARANTINED`, `uploaded_at` | — | EVT-019 `storage.document.uploaded.v1` (DocumentUploadedEvent) | yes | 409 if not uploaded | — | repeat complete → 200 same state |
| SO-03 | QUARANTINED | `scan_result(VERIFIED)` | SHA-256 of plaintext = declared; magic-byte type ∈ allowlist | doc-worker | `scan_status=VERIFIED`, `status=PROMOTED`, `key` final | copy quarantine→final, delete quarantine (outside tx, before DB update; DB update last) | EVT-020 `storage.document.verified.v1` | yes | copy failure → retry; DB not updated | quarantine object retained | inbox (consumer, event_id) |
| SO-04 | QUARANTINED | `scan_result(INFECTED \| MISMATCH)` | — | doc-worker | `REJECTED`, `scan_status=INFECTED\|REJECTED`, reason | delete quarantine object | EVT-022 `storage.document.rejected.v1` | yes + security alert if INFECTED | retry | — | same |
| SO-05 | PENDING_UPLOAD | `expire` | `created_at + ttl + 1 h` elapsed | JOB-010 sweep | `EXPIRED` | delete partial object | — | no | — | — | status predicate |
| SO-06 | PROMOTED | `delete` | `legal_hold = false`; caller owns or `storage.object.delete` | user/module | `DELETED`, `deleted_at` | provider delete (async JOB) | — | yes | provider failure → retry | — | status predicate |

Objects in `PENDING_UPLOAD`, `QUARANTINED`, `REJECTED` are never downloadable [BP] §3.4.5.

### 5.2.5 Workflow instance and task (PA-06)

```mermaid
stateDiagram-v2
  [*] --> RUNNING
  RUNNING --> WAITING: approval or timer node active
  WAITING --> RUNNING: decision or timer fired
  RUNNING --> COMPLETED: terminal node reached
  RUNNING --> FAILED: action node permanent failure
  WAITING --> CANCELLED: cancel by subject owner or admin
  RUNNING --> CANCELLED
  FAILED --> RUNNING: admin retry
  COMPLETED --> [*]
  CANCELLED --> [*]
```

| ID | From | Event | Guard | Actor | DB Mutation | Side Effects | Event | Audit | Failure | Compensation | Idempotency |
|---|---|---|---|---|---|---|---|---|---|---|---|
| WF-01 | — | `start(definitionKey, subject)` | published version exists; subject module calls `WorkflowFacade.start` inside its own TenantTx | module | instance RUNNING pinned `version_id`; first nodes activated | — | EVT-014 `workflow.instance.started.v1` | yes | 422 no published version | — | (tenant, subject_type, subject_id, definition_key) unique among non-terminal |
| WF-02 | RUNNING | activate `approval` node | approver resolved (§11.1) | runtime | task OPEN, `due_at`; instance WAITING | timer row for SLA | EVT-015 `workflow.task.created.v1` | yes | unresolvable → HR queue (`assignee_queue='HR'`) | — | (instance, node_id, activation_no) unique |
| WF-03 | WAITING | `decide(task, APPROVE\|REJECT)` | task OPEN; actor = assignee or active delegate; actor ≠ requester (SoD); step-up if node `requiresStepUp` | assignee | task DECIDED; instance advances | — | EVT-016 `workflow.task.completed.v1` | yes | 409 stale `version` | — | `Idempotency-Key` + task version |
| WF-04 | WAITING | `timer_fired(SLA)` | task still OPEN | JOB-011 | escalation: reassign per node `onTimeout` (escalate \| auto_approve \| auto_reject) | notification | EVT-017 `workflow.task.escalated.v1` | yes | — | — | timer row status predicate |
| WF-05 | RUNNING | reach terminal | — | runtime | COMPLETED, `outcome` | — | EVT-018 `workflow.instance.completed.v1` | yes | — | — | status predicate |
| WF-06 | RUNNING/WAITING | `cancel` | caller is subject module or `workflow.instance.cancel` | module/admin | CANCELLED; open tasks CANCELLED; timers CANCELLED | — | EVT-018 (outcome CANCELLED) | yes | — | — | status predicate |
| WF-07 | RUNNING | action node fails 8× | — | runtime | FAILED | alert | EVT-018 (outcome FAILED) | yes | — | admin retry WF-08 | — |
| WF-08 | FAILED | `retry` | `workflow.instance.retry` | admin | RUNNING; failed node re-activated | — | — | yes | — | — | (instance, retry_no) |

`action` nodes in R0 call only registered in-process action handlers declared by modules (`WorkflowActionRegistry`); no network action nodes in R0.

### 5.2.6 Notification delivery (PA-07)

`QUEUED → SENDING → SENT → (DELIVERED | BOUNCED)` [DELIVERED/BOUNCED only where the provider reports]; `SENDING → RETRY_WAIT → SENDING` (≤ 8 attempts); `→ FAILED` (terminal, alert); `QUEUED → SUPPRESSED` (dedupe hit, capability deny, preference port says off).

### 5.2.7 Outbox row (PA-29)

`UNPUBLISHED (lease_until NULL) → LEASED → PUBLISHED`; `LEASED → UNPUBLISHED` (publish failure, `attempts+1`, `lease_until = now()+backoff`); `→ DEAD` after 8 attempts (`dead_at`, DLQ alert). Details in Section 9.

### 5.2.8 User account (PA-01)

`INVITED → ACTIVE` (first successful login or SCIM `active=true` with IdP subject linked) · `ACTIVE ↔ SUSPENDED` (admin or SCIM `active=false`) · `→ DEACTIVATED` (terminal for login; SCIM DELETE or admin) — role assignments end-dated, refresh tokens revoked, open workflow tasks re-resolved (EVT-007 consumer).

### 5.2.9 Workflow version

`DRAFT → PUBLISHED → RETIRED`. Only DRAFT is editable. Publish runs validation (§11.1). One PUBLISHED version per definition at a time; publishing a new version retires the previous one for *new* instances; in-flight instances keep their pinned version [BP] §3.3 p24.

## 5.3 Event Separation

| Kind | Store | Example | Consumers |
|---|---|---|---|
| Domain event | In-process, same transaction (no persistence) | `OrgUnitMoved` raised by aggregate | Same module's handlers only |
| Integration event | `outbox_events` → BullMQ → inbox | `org.unit.changed.v1` | Other modules, projections |
| Audit event | `audit_pending` → `audit_events` (chained) | `org.unit.move` | Auditors, WORM export |
| Operational log | OTel logs (PII-masked), never a business record | `relay.publish.failed` | SRE |

An integration event is never used as the audit record and vice versa [BP] §5.5 p30 ("Audit streams are separate from application logs").

## 5.4 Domains

### 5.4.1 LLD-R0-DOM-001 tenancy (kernel)

- **Value objects:** `TenantId` (UUIDv7, validated), `TenantContext {tenantId, actor: {type: USER|SYSTEM|PLATFORM_OPERATOR|SCIM|WEBHOOK, id}, source: JWT|ENVELOPE|WEBHOOK_MAPPING|CREDENTIAL_MAPPING|SCHEDULER, correlationId, requestId}`.
- **TenantTx** [BP-CONSTRAINT] §1.1 p14-15, LLD-R0-ADR-001:

```ts
// packages/kernel/tenant-tx.ts
export interface TenantTxOptions { readOnly?: boolean; replica?: boolean; isolation?: 'ReadCommitted' | 'RepeatableRead' | 'Serializable' }
export async function tenantTx<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>, opts: TenantTxOptions = {}): Promise<T> {
  assertUuid(ctx.tenantId);                                   // reject before binding
  const client = opts.replica ? replicaPrisma : primaryPrisma;
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_tenant', ${ctx.tenantId}, true)`;
    await tx.$executeRaw`SELECT set_config('statement_timeout', '5000', true)`;
    if (opts.readOnly) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');   // constant literal, no input
    const out = await fn(tx);
    return out;
  }, { timeout: 5000, maxWait: 2000, isolationLevel: opts.isolation ?? 'ReadCommitted' });
}
```

Rules: the 5 s `timeout` is the hard TenantTx limit — there is no override parameter (ERRATA-R0-01). `fn` must not await network I/O other than PostgreSQL (lint rule `no-io-in-tenant-tx` flags imports of HTTP/KMS/Redis/storage clients inside `fn` bodies; runtime guard: the KMS, storage, HTTP and Redis adapters throw `SYSTEM_IO_IN_TRANSACTION` when `AsyncLocalStorage` shows an open TenantTx). Post-commit hooks registered via `tx.afterCommit(cb)` run after the promise resolves.

- **Long work pattern** (LLD-R0-ADR-001): read inputs in short TenantTx → compute outside any transaction → persist in short TenantTx with optimistic version check. Payroll (R2a) uses this with §7.9 keyset batches.
- **Idempotency store** (LLD-R0-DB-027): see Section 8.3.
- **Invariants:** no tenant query outside TenantTx; tenant id never from client input.

### 5.4.2 LLD-R0-DOM-002 identity

- **Aggregates:** `UserAccount` (root; status machine §5.2.8), `Person` (identity anchor), `PersonPii` (encrypted fields), `PlatformOperator` (control plane), `ScimCredential`.
- **Identity anchor** (LLD-R0-ADR-006): one `UserAccount` belongs to exactly one tenant and links `(tenant_id, idp_subject)`; it references one `Person` in the same tenant (`person_id`, nullable only while INVITED). `Person` is the stable subject of every ledger and of the R1 `employees` row (`employees.person_id` FK, one employee record per person per legal entity at a time). A human in two tenants has two accounts and two persons; no cross-tenant link exists.
- **IdentityProviderPort** (LLD-R0-ADR-009):

```ts
export interface IdentityProviderPort {
  readonly vendor: string;                                   // OPEN-R0-02
  jwks(): Promise<JsonWebKeySet>;                            // cached 10 min, refetch on unknown kid
  createOrganization(t: { tenantId: string; displayName: string }): Promise<{ orgExternalId: string }>;
  inviteUser(i: { orgExternalId: string; email: string; locale: 'en' | 'hi'; redirectUri: string }): Promise<{ invitationId: string }>;
  setUserBlocked(u: { orgExternalId: string; subject: string; blocked: boolean }): Promise<void>;
  revokeUserSessions(u: { orgExternalId: string; subject: string }): Promise<void>;
  revokeTenantSessions(t: { orgExternalId: string }): Promise<void>;
  configureSamlFederation(f: { orgExternalId: string; metadataUrl?: string; metadataXml?: string; enforce: boolean }): Promise<void>;
  setMfaPolicy(p: { orgExternalId: string; required: boolean }): Promise<void>;
  exchangeCode(c: { code: string; codeVerifier: string; redirectUri: string }): Promise<TokenSet>;
  refresh(r: { refreshToken: string }): Promise<TokenSet>;
  revokeRefreshToken(r: { refreshToken: string }): Promise<void>;
}
```

- **Access token claims required** (`[DERIVED]` §1.1 p14, §2.3 p21): `iss`, `aud`, `sub`, `exp` (≤ 5 min after `iat`), `iat`, `tid` (tenant UUID), `org_id` (IdP organization), `amr`, `auth_time`, `sid`. Roles are **not** read from the token; authorization is EMS-side. Platform realm tokens carry `realm=platform`, no `tid`, and `amr` must include `mfa`.
- **Login** (`[LLD-DECISION]`): Authorization Code + PKCE. `api` exchanges the code (API-001), returns the access token in the body and sets the refresh token in a `__Host-ems_rt` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`). Refresh (API-002) requires the cookie and header `X-EMS-CSRF` equal to the `__Host-ems_csrf` cookie (double submit). On first successful login the INVITED account is linked to `sub` and becomes ACTIVE.
- **Step-up**: permissions flagged `step_up` in `ref.permissions` require `auth_time` within 10 minutes `[ASSUMPTION]` and `amr ∋ mfa`; else 401 `AUTH_STEP_UP_REQUIRED` with `WWW-Authenticate: Bearer error="insufficient_user_authentication", max_age=600`.
- **SCIM 2.0** (RFC 7643/7644): `/scim/v2/Users`, `/scim/v2/Groups`. Bearer token = opaque 256-bit secret issued by API-012; stored as `SHA-256` hash in `control.credential_mappings` → `tenant_id` (LLD-R0-ADR-005). Users map to `UserAccount` + `Person` stub (`userName` → login email, `name.*`, `emails[primary]` → `person_pii`, `active` → ACTIVE/SUSPENDED, `externalId` stored). Groups map to role assignments through `app.scim_group_mappings`. Requires tenant flag `identity.enterprise_sso` (L1 plan) — `[LLD-DECISION]` because §2.4 has no SSO module code. List paging follows RFC 7644 (`startIndex`/`count`, `totalResults`, `Resources`): any `startIndex` ≥ 1 is valid; `startIndex` < 1 is treated as 1 and `count` < 0 as 0 [RFC 7644 §3.4.2.4]; `count` above 200 returns at most 200 items with `itemsPerPage` saying so (200 is an EMS implementation limit; RFC 7644 allows a service provider to return fewer than requested). Implemented as `ORDER BY id LIMIT count OFFSET startIndex-1` inside the tenant's TenantTx (`id` is UUIDv7, so order is stable); `totalResults` = `count(*)` of the same filter. No server-side cursor state. Results may shift between requests if users change, which RFC 7644 permits.
- **Policies:** invitation only by `identity.user.invite`; deactivation ends role assignments and emits EVT-007; email uniqueness per tenant via HMAC-A blind index.

### 5.4.3 LLD-R0-DOM-003 authz

- **Model** `[LLD-DECISION]` (Blueprint names PA-02 only): `Action × Role × Scope × Class × Step-Up`.
- **Permission key grammar:** `{module}.{resource}.{action}` lowercase, `[a-z_]+` segments, e.g. `org.unit.write`, `audit.event.read`. Catalog in `ref.permissions(key, module, description, data_class_max, step_up, assignable_scopes[])`.
- **Data-class clearance:** reading fields of class A or B additionally requires `data.class_a.read` / `data.class_b.read` in a scope covering the subject. Without it the field is returned masked (`"***"` or `last4`).
- **Roles:** system role templates in `ref.system_roles` (`TENANT_ADMIN`, `HR_ADMIN`, `HR_VIEWER`, `MANAGER`, `EMPLOYEE`, `AUDITOR`, `WORKFLOW_DESIGNER`) copied into `app.roles` at provisioning (`is_system=true`, immutable permissions); tenants may add custom roles from catalog permissions.
- **Scopes:** `TENANT`, `LEGAL_ENTITY:{id}`, `ORG_UNIT:{id}` (includes descendants as of evaluation date), `LOCATION:{id}`, `COST_CENTRE:{id}`, `SELF`, `REPORTS` (direct and indirect reports via `ReportingLinePort`, empty set until R1).
- **Evaluation:** `allow(principal, permission, resource)` = ∃ active assignment (effective now) whose role contains `permission` and whose scope contains `resource.scopeAttributes`; deny by default; no deny rules in R0. Result cached per `(tenant, user, authz_version)`.
- **SoD:** assigner cannot grant a role to self (`role_assignments` CHECK `granted_by <> user_account_id` except provisioning `SYSTEM`); workflow requester ≠ approver (WF-03). Additional SoD pairs in `ref.sod_rules` (seeds SOD-001, SOD-002, Section 13.1) `[LLD-DECISION]`.
- **Delegation:** `app.delegations` (workflow-owned) lets a user delegate approval tasks for a window; delegation never grants permissions outside workflow tasks.
- **Break-glass:** none in R0 (PA-16 R2b).

### 5.4.4 LLD-R0-DOM-004 org

- **Aggregates:** `LegalEntity` (PAN/GSTIN business identifiers, fiscal-year start month — default April [BP] §6.7), `OrgUnit` (kind DEPARTMENT | TEAM), `Location` (time zone, default `Asia/Kolkata`, state code), `CostCentre`.
- **Hierarchy:** effective-dated parent edges in `org_unit_parents` with an exclusion constraint (no overlapping parent periods for a child); cycle check at write (recursive CTE under `pg_advisory_xact_lock(hashtext(tenant_id||':org'))`).
- **Invariants:** a team's parent is a department or team; a unit's legal entity is fixed; `code` unique per tenant among active rows; closing a unit requires no open children on the close date.

### 5.4.5 LLD-R0-DOM-005 audit

- **Write path:** `AuditFacade.record(tx, entry)` inserts into `app.audit_pending` inside the caller's TenantTx (no contention). `AuditFacade.recordSensitiveRead(ctx, entry)` opens its own short **read-write** TenantTx on the primary (never inside a read-only or replica transaction — master prompt invariant 4).
- **Chainer** (JOB-007, LLD-R0-ADR-007): per tenant, `pg_advisory_xact_lock`, lock `audit_chain_heads` row, read pending rows ordered by `(staged_at, id)` limit 500, assign `seq = last_seq+1…`, `hash = SHA-256(prev_hash || JCS(canonical_row))` [BP] §1.4, insert into `audit_events`, delete chained pending rows, update head — one TenantTx per batch.
- **`before_hash` / `after_hash`** `[LLD-DECISION]`: `HMAC-SHA256(AUDIT-B key, JCS(state))` — keyed so low-entropy states cannot be brute-forced; values themselves stay in the owning module (CONF-R0-12).
- **Export** (JOB-008, daily 02:00 IST `[ASSUMPTION]`): rows `seq > last_exported_seq`, NDJSON + manifest `{tenant_id, from_seq, to_seq, head_hash, sha256}`, encrypted with tenant KEK-B, written to the S3 ap-south-1 WORM bucket with Object Lock COMPLIANCE retention = `retention_policies('tenant_audit_chain')` (seed 8 years, OPEN-R0-06).

### 5.4.6 LLD-R0-DOM-006 eventing

Outbox, relay, inbox, envelope, registry — specified in Section 9.

### 5.4.7 LLD-R0-DOM-007 control-plane

- **Aggregates:** `Tenant` (status machine), `ApprovalRequest`, `ProvisioningJob`, `PlatformOperator`.
- **TenantGuard:** resolves `status` (local cache ≤ 2 s → `redis-control t:{tenantId}:status` → `control.tenants` via `platform_ro`), maps the request to a capability (`ROUTE_CAPABILITY` metadata on each controller; default `SIGN_IN_READ` for GET and `WRITE` for others), reads `capability_matrix(state, capability)`. Mode handling: `ALLOW` → continue; `DENY` → 403 `TENANT_CAPABILITY_DENIED` (or 423 `TENANT_LOCKED` for SECURITY_LOCK); `ADMINS_ONLY` → continue only for principals holding `TENANT_ADMIN`; `QUARANTINE`, `CANNED_200`, `COMPLETES_OR_PARKS`, `CONTINUE`, `PARKS`, `COMPLETES`, `BILLING_SECURITY_ONLY`, `OFFBOARDING_ONLY` → handled by the consuming adapter (R1+ bot, punch, payout, notification paths; notification mode used in R0). Writes fail closed if status is undetermined; reads may use a cached status ≤ 30 s old [BP] §2.3 rule 4.
- **Kill-switch protocol** [BP] §2.3: commit → `control.outbox_events` `control.tenant.status_changed.v1` → post-commit: `SET t:{id}:status {status}:{status_version}` and `PUBLISH ctl:tenant-status {id}:{status}:{status_version}` on `redis-control`; every instance subscribes and evicts its local entry; local TTL 2 s bounds staleness if a message is lost. The control relay also republishes the pub/sub message when it publishes the outbox row (at-least-once).

### 5.4.8 LLD-R0-DOM-008 config

- **Entitlements** [BP] §2.4: 16 module codes in `ref.modules`; tenant switches in `control.tenant_entitlements`; bitmap `t:{tenantId}:ent` (bit index = `ref.modules.bit_index`) in `redis-control`, rebuilt on change (EVT-003) and on miss. `@RequireFeature('LEAVE')` decorator → `EntitlementGuard`. Platform modules (R0 APIs) need no module code; tenant-authored workflow graphs require `NOCODE_WORKFLOWS` (publishing only; system definitions shipped by modules do not).
- **Quotas** [BP] §2.4: 6 quota codes in `ref.quotas`; `QuotaService.check(tenant, code, delta)` with alert events at 80 % and hard stop at 100 % (`QUOTA_EXCEEDED` 403). Usage counters: R0 implements `storage_gb` (sum of `storage_objects.size` maintained in `app.quota_usage`) and `max_active_employees` hook (R1); metered quotas (OCR, AI, WhatsApp) R1+.
- **Flags and configuration** — Section 6.6.
- **Custom-field registry** — Section 6.6.

### 5.4.9 LLD-R0-DOM-009 crypto

- **Key hierarchy** [BP] §1.9 p18-19 with CONF-R0-19 (Section 16.2, **APPROVED via LLD-R0-ADR-010, 2026-12-01**; corrected by ERRATA-R0-03): per tenant two AWS KMS symmetric customer-managed keys — **KEK-A** and **KEK-B** — are the only tenant-scoped cryptographic roots. `[LLD-DECISION]` (approved, LLD-R0-ADR-010) The Blueprint's conceptual "Tenant Root CMK" is **not** implemented as a separate key: there is no cryptographic key above KEK-A/KEK-B. The alias prefix `alias/ems/{env}/t/{tenant_id}/` and the key policy only group and govern the two keys; they are not keys. Rationale: an AWS KMS key cannot wrap another KMS key, and §2.6 requires Class A shredding by KMS key deletion while Class B stays readable. Per-record DEKs via the AWS Encryption SDK (ESDK) with the KMS keyring and the caching CMM (max age 300 s, max messages 10 000, max bytes 100 MiB `[ASSUMPTION]`, within §1.9 "TTL up to 5 minutes"). Class C uses one platform KMS key `alias/ems/{env}/platform/class-c` (CONF-R0-09). Full flows, invariants and lifecycle: §5.4.9.1.
- **Encryption context** (bound, verified on decrypt): `{ "ems:tenant": tenantId, "ems:class": "A"|"B"|"C", "ems:purpose": "<table.column>|object" }`.
- **Ciphertext format:** ESDK v2 message (committing algorithm suite `AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384`) stored as `bytea` in `*_enc` columns and as object bodies. `storage_objects.encryption` records `{format:"esdk-v2", kek_ref, dek_wrapped, iv}` extracted from the message header [BP] §3.4.3 signature.
- **Blind indexes** [BP] §1.9: `HMAC-SHA256(HMAC-{class} key vN, normalize(value))` stored as `*_bidx bytea` with `*_bidx_ver smallint`; HMAC keys are 32-byte secrets wrapped by the class KEK (`control.tenant_keys`), unwrapped into process memory ≤ 5 min. Shredding KEK-A makes HMAC-A unrecoverable [BP] §2.6.
- **Rotation:** KMS automatic annual rotation enabled on KEK-A, KEK-B and the Class C key (old material retained by KMS, no re-encryption needed). HMAC keys: new version + background re-index job (JOB-018) — both versions accepted during migration.
- **Shred contract** (implementation R2b): `CryptoFacade.scheduleClassShred(tenantId, class)` → `DisableKey` on every regional resource of the class KEK, then `ScheduleKeyDeletion` on the replica and then the primary, each with `PendingWindowInDays=7` — `[DERIVED]` EMS LLD decision: [BP] §2.6 requires "the minimum-allowed waiting window" but states no number; AWS KMS allows a configurable 7–30 days, so EMS selects 7 (not a Blueprint, AWS-mandated or statutory value); full sequence in §5.4.9.1. R0 declares the signature and returns `CRYPTO_SHRED_NOT_AVAILABLE`.
- **KMS telemetry** (REQ-R0-052): key count by class/env, KMS request rate and `ThrottlingException` count, DEK cache hit ratio, monthly cost estimate = `key_count × kms_key_monthly_price + requests × kms_request_price` where prices are configuration values `[OPEN-DECISION]` (no price is invented here).

#### 5.4.9.1 Key hierarchy — engineering proof (CONF-R0-19, ERRATA-R0-03)

**Status:** `[LLD-DECISION]`, CONF-R0-19 **APPROVED** via LLD-R0-ADR-010 (Architecture Owner, 2026-12-01). Difference from Blueprint wording: §1.9 names "Tenant Root CMK → Class KEK (A, B) → per-record DEK"; this design has **no Tenant Root CMK key** — KEK-A and KEK-B are independent tenant-scoped KMS keys.

**Actual cryptographic objects**

| Object | Is it an AWS KMS key? | Scope | Protects | Where stored |
|---|---|---|---|---|
| KEK-A | yes — symmetric, `KeyUsage=ENCRYPT_DECRYPT`, `Origin=AWS_KMS` (material never leaves KMS, not importable/exportable) | one per tenant | Class A data keys; HMAC-A | KMS (`control.tenant_keys` holds ARN only) |
| KEK-B | yes — same properties | one per tenant | Class B data keys; HMAC-B; AUDIT-B | KMS (ARN in `control.tenant_keys`) |
| Class C key | yes — same properties | one per environment (platform) | Class C data keys | KMS |
| Data key ("DEK") | no — 256-bit key produced by KMS `GenerateDataKey` under a KEK | per ESDK cache entry; ESDK derives a per-message key from it with HKDF (committing suite), so every record/object has its own derived key | one record or object | plaintext only in process memory ≤ 300 s; encrypted copy (EDK = KMS `CiphertextBlob`) inside the ESDK message header next to the ciphertext |
| HMAC-A / HMAC-B / AUDIT-B | no — 32-byte secrets | per tenant, per class, versioned | blind indexes (A/B); audit before/after hashes (AUDIT-B) | `control.tenant_keys.wrapped_material` = ESDK message under KEK-A (HMAC-A) or KEK-B (HMAC-B, AUDIT-B) |
| Alias prefix `alias/ems/{env}/t/{tenant_id}/` + key policy | **no** | per tenant | nothing (naming and access control only) | KMS |

**Class A flow**

```text
Tenant T
  └─ KEK-A(T)  AWS KMS key, alias alias/ems/{env}/t/{T}/kek-a
       └─ data key  ← KMS GenerateDataKey(KeyId=KEK-A(T), EncryptionContext={ems:tenant=T, ems:class=A, ems:purpose=P})
            └─ ESDK message = header{EDK = CiphertextBlob under KEK-A(T), encryption context, message id} ‖ AES-256-GCM body (HKDF-derived per-message key)
                 └─ stored in *_enc bytea (DB) or as the object body (Class A bucket)
```

1. **Resolve key:** `CryptoService` reads `control.tenant_keys(tenant_id=T, purpose='KEK_A', status='ACTIVE')` (cached ≤ 300 s) → ARN. The tenant id comes from `TenantContext`, never from input.
2. **Encrypt:** ESDK caching CMM returns a cached data key for `(KEK-A(T), encryption context)` or calls `GenerateDataKey`; the EDK is written into the message header; no separate "wrapped DEK" column is needed (for objects `storage_objects.encryption` copies `kek_ref`, `dek_wrapped`, `iv` from the header for inspection only).
3. **Decrypt:** ESDK strict keyring limited to the ARNs of T's `KEK_A` rows with status `ACTIVE` or `DECRYPT_ONLY`; `CryptoService` compares the encryption context returned in the message header with the expected `{ems:tenant=T, ems:class=A, ems:purpose=P}` and discards the plaintext on any mismatch (KMS itself also refuses the EDK unless the same context is supplied); ESDK calls KMS `Decrypt(CiphertextBlob, KeyId, EncryptionContext)` → data key → plaintext.
4. **Rotation:** KMS automatic rotation (yearly) adds new backing material under the same ARN; KMS keeps every earlier material version and selects the right one from the `CiphertextBlob`, so historical ciphertext decrypts without re-encryption and `key_version` stays 1. Replacing the KMS key itself (e.g. suspected compromise) is not designed in R0: it would add a `key_version` row, mark the old row `DECRYPT_ONLY`, and need a re-encryption job and an ADR.

**Class B flow** — identical mechanics with `KEK-B(T)` (alias `…/kek-b`), encryption context `ems:class=B`, Class B bucket, and `purpose='KEK_B'` rows. No Class B ciphertext, data key, HMAC key or audit key is ever produced under KEK-A, and vice versa: `CryptoFacade` maps class → KEK with no override parameter, and the class is bound in the encryption context (TEST-051 asserts both).

**Destruction invariant** (implementation R2b, PA-24; R0 defines the contract only)

```text
Phase 1 — immediate cryptographic inaccessibility (reversible)
  Class A ACTIVE
  → DisableKey on EVERY regional KMS key resource of logical KEK-A (ap-south-1 primary, ap-south-2 replica; key state is per Region)
    · disabled resources refuse all cryptographic operations at once; key material still exists; EnableKey would restore access
  → wait ≥ 300 s + broadcast flush of DEK and HMAC caches in both Regions (no cached plaintext data key outlives this step)

Phase 2 — scheduled deletion (still reversible by CancelKeyDeletion, per resource, two-person approval)
  → ScheduleKeyDeletion(replica, PendingWindowInDays=7)          replica state: PendingDeletion
  → ScheduleKeyDeletion(primary, PendingWindowInDays=7)          primary state: PendingReplicaDeletion while any replica exists
  → replica waiting period ends → KMS deletes the replica
  → primary leaves PendingReplicaDeletion → PendingDeletion; its own 7-day waiting period starts only now

Phase 3 — irreversible deletion
  → primary waiting period ends → KMS deletes the primary and all its material versions
  Earliest irreversible point ≈ 14 days after scheduling (replica window + primary window), never instantaneous.

Result: Class A is inaccessible from Phase 1; it is permanently unrecoverable in every Region only after Phase 3.
Every Class B message stays decryptable throughout. Deleting one Region's resource alone is NOT sufficient.
```

Why it holds: (1) a Class A message can be opened only by decrypting its EDK, and that `CiphertextBlob` can be decrypted only by KEK-A's material inside KMS; (2) `Origin=AWS_KMS` material is never exported, so after deletion no copy exists anywhere — not in the database, backups or snapshots; (3) process caches are emptied before scheduling, so no plaintext data key survives the disable step; (4) Class B messages carry EDKs under KEK-B only and HMAC-B/AUDIT-B are wrapped by KEK-B only, so nothing Class B depends on KEK-A; (5) Class A values never exist in plaintext in logs, Redis, events or provider storage (§13.2), so there is no unencrypted copy to survive; (6) the logical key KEK-A exists as exactly one primary and one replica resource, both tracked in `control.tenant_keys`, both disabled in Phase 1 and both deleted by Phase 3, so no Region retains usable material; (7) between Phase 1 and Phase 3 the data is inaccessible but not yet irreversibly destroyed — the purge-verification record [BP] §9.3 is written only after KMS reports both resources deleted. The same argument applies to KEK-B at PURGED.

**Backup / PITR / snapshots / copies**

| Copy | What it contains | After KEK-A deletion |
|---|---|---|
| PostgreSQL automated backups, WAL/PITR (up to 35 days [BP] §2.6), manual and cross-region snapshots | Class A/B columns only as ESDK ciphertext; `control.tenant_keys` rows (ARNs and wrapped HMAC keys) | Class A undecryptable; Class B and Class C unchanged. Storage-level encryption of the database volume uses a separate platform key and is not part of tenant shredding |
| Object storage (Class A/B buckets, versions, quarantine, WORM) | ESDK ciphertext only (encrypted before upload) | same |
| Restored database | old rows, possibly `tenant_keys.status = ACTIVE` for a deleted key | still undecryptable (KMS returns not-found / disabled); restore runbook RB-DR-01 step "key reconciliation" sets `status` from KMS `DescribeKey` and re-applies the shred ledger before the tenant is served; encrypt/decrypt fail closed meanwhile |
| DR restore in `ap-south-2` | restored DB/objects reference the logical key; ESDK multi-Region-aware keyring decrypts with the `ap-south-2` replica (same key id, same material) | if the logical key was deleted, both resources are gone, so the DR copy is undecryptable too |
| Reintroduction risk | — | none for material: `Origin=AWS_KMS` keys cannot be re-imported. Only `CancelKeyDeletion` during the pending window can revive a key, and it requires two-person approval and is platform-audited |

**DR-region key availability** `[LLD-DECISION]` (approved), LLD-R0-ADR-010 (gap in v1.0, ERRATA-R0-03).
- *Authoritative DR requirement:* `[BP]` §11.4 "Disaster-recovery region Hyderabad (`ap-south-2`)"; §5.2 "cross-region snapshot copy to Hyderabad"; §11.3 "regional failover twice a year". This is (A) cross-region backup/restore plus (B) active-passive regional failover by restoring in `ap-south-2`. It is **not** (C) active-active multi-Region runtime, and R0 designs none.
- *Why restore-time key provisioning cannot replace it:* the scenario behind a regional failover is loss of `ap-south-1`; single-Region keys would then be unreachable, and `Origin=AWS_KMS` key material cannot be re-created or imported in another Region, so every Class A/B/C ciphertext in the restored copy would be unreadable.
- *Requirement vs implementation:* the Blueprint requires that DR copies in `ap-south-2` stay decryptable during a regional failover; it does **not** name or mandate KMS multi-Region keys. Multi-Region keys are the **selected implementation** (LLD-R0-ADR-010); two independent single-Region keys per class with a multi-keyring would also satisfy the requirement.
- *Decision:* KEK-A, KEK-B and the Class C key are KMS multi-Region keys — primary resource in `ap-south-1`, one replica resource in `ap-south-2`, same key material and key id. Runtime uses only the `ap-south-1` primary; the replica is used only after a declared failover (RB-DR-02). DEK protection, ESDK format and encryption context are unchanged.
- *Terminology:* per tenant = **2 logical tenant class keys (KEK-A, KEK-B) backed by 4 regional KMS key resources** (2 primaries + 2 replicas); aliases are names in each Region, not keys.
- *Irreversibility:* multi-Region status is fixed at key creation, so ADR-010 must be approved before the first tenant is provisioned.

**HMAC / blind-index lifecycle**

- Ownership: crypto module; tenant- and class-scoped; versioned rows in `control.tenant_keys` (`HMAC_A`, `HMAC_B`, `AUDIT_B`).
- Protection: generated at provisioning (PV-02) via KMS `GenerateDataKey` under the class KEK; stored only wrapped; unwrapped in memory ≤ 300 s, zeroized on eviction.
- Rotation: new `key_version` row; lookups compute both versions until JOB-018 re-indexes every `*_bidx` to the new version; old row then `DECRYPT_ONLY` → `DESTROYED` (wrapped material removed; backups keep only the wrapped form, still bound to the class KEK).
- Destruction: destroying KEK-A makes HMAC-A unrecoverable; stored HMAC-A values become unlinkable 32-byte tokens. HMAC keys are not encryption keys, so destroying or rotating an HMAC key never affects decryption of Class B data. HMAC-B and AUDIT-B are wrapped by KEK-B only and are unaffected by Class A shredding.

**KMS lifecycle (what R0 defines)**

| Item | R0 definition |
|---|---|
| Tenant-scoped key count | 2 logical tenant class keys (KEK-A, KEK-B) backed by 4 regional KMS key resources (primary in `ap-south-1` + replica in `ap-south-2` each; ADR-010, provisional) |
| Platform key count | 1 logical Class C key per environment backed by 2 regional KMS key resources (ADR-010, provisional) |
| Aliases | `alias/ems/{env}/t/{tenant_id}/kek-a`, `…/kek-b`, `alias/ems/{env}/platform/class-c` — one alias per regional resource, same name in both Regions; aliases are names, not keys |
| Creation | provisioning step PV-01, idempotent by alias lookup; tags `tenant_id`, `class`, `env` |
| Rotation | KMS automatic rotation enabled on the primary at creation; rotated material is shared with the replica by KMS; old material retained |
| Disablement | not used in R0; only step 1 of shredding (R2b). SECURITY_LOCK does not disable keys (access is blocked by the control plane and IdP revocation instead) |
| Destruction | not executable in R0 (`CRYPTO_SHRED_NOT_AVAILABLE`); R2b: Class A at OFFBOARDING + 30 days, Class B at PURGED [BP] §2.6 — always every regional resource of the logical key (flow above) |
| Old key versions | kept by KMS until the key is deleted; deletion removes all versions |
| Tenant deletion | as destruction; `control.tenant_keys` rows kept with `DESTROYED` for purge verification [BP] §9.3 |
| Backup / restore | ciphertext-only copies; same-Region restore uses the primary, DR restore in `ap-south-2` uses the replica; key reconciliation step (`DescribeKey` per regional resource) before serving |

### 5.4.10 LLD-R0-DOM-010 storage

- **Port:** `IStorageProvider` exactly as [BP] §3.4.2 p25. Adapters on `@aws-sdk/client-s3` with `forcePathStyle` per provider, `region: "auto"` for CF-R2, explicit `endpoint`, `requestChecksumCalculation: "WHEN_REQUIRED"`, `responseChecksumValidation: "WHEN_REQUIRED"` [BP].
- **Providers in R0:** `cf-r2-{env}` (default, `STANDARD`), `s3-aps1-{env}` (INDIA_STRICT primary and the India WORM target), MinIO adapter for local/dev only (production MinIO tenants are R2b with PA-22).
- **Buckets** [BP] §3.4.3: `ems-{env}-a`, `ems-{env}-b`, `ems-{env}-public` per provider; plus `[LLD-DECISION]` `ems-{env}-quarantine` (no Object Lock, lifecycle expiry 7 days) and `ems-{env}-worm` on S3 ap-south-1 (Object Lock COMPLIANCE, versioning on) for the audit export and the Class B mirror.
- **Key layout** [BP]: `{tenant_id}/{yyyy}/{mm}/{object_id}` inside the class bucket; quarantine `{class}/{tenant_id}/{object_id}`. Write-once: new content = new `object_id`.
- **Router:** `StorageRouterService.forTenant(tenantId)` → reads `tenant_storage_configs` (cache 30 s [BP] §3.4.2) → primary adapter; fallback is always `null` in R0.
- **Capability probe:** for each provider, on registration and daily: put/get/head/delete/presign round trip, multipart, and — for WORM targets — Object Lock retention set and a `DeleteObject` that must fail. A failed probe blocks assigning the provider as an archive target [BP] §3.4.7.

### 5.4.11 LLD-R0-DOM-011 notification

- **Channels R0:** `EMAIL`, `PUSH_WEB` (Web Push for the R1 PWA; R0 stores subscriptions) and `IN_APP` (feed rows consumed by R1 inbox UI). WhatsApp/Slack are R5.
- **Templates:** global defaults in `ref.notification_templates(key, version, channel, locale, subject, body)` (Handlebars-compatible logic-less Mustache `[LLD-DECISION]`, no helpers that execute code); tenant overrides in `app.notification_template_overrides`. Locales `en`, `hi` [BP] §6.7.
- **Send contract:** `NotificationFacade.request(tx, {recipientUserId, templateKey, variables, channels?, dedupeKey, critical})` inserts `notifications` rows (one per channel) in the caller's TenantTx; dispatch is async (JOB-013).
- **Dedupe:** unique `(tenant_id, dedupe_key, channel)`; same request within the retention window is a no-op.
- **Capability:** non-critical notifications are suppressed per capability `OUTBOUND_NOTIFY_NONCRITICAL` mode (RESTRICTED → billing and security templates only; SECURITY_LOCK → none; OFFBOARDING → offboarding templates only) [BP] §2.2.

### 5.4.12 LLD-R0-DOM-012 workflow

Graph schema, validation, CEL, approver resolution, timers, simulator — Section 11.1.

### 5.4.13 LLD-R0-DOM-013 observability and LLD-R0-DOM-014 secops

Section 14.1 (telemetry, SLOs, probes), Section 14.5 (secrets, IAM), Section 15.3 (CI gates, feature-matrix validator).

---

# 6. Database, Tenant Isolation & Migrations

## 6.1 ER Diagram & Plane Assignment

| Schema | Plane | Access | Rule |
|---|---|---|---|
| `control` | Control plane | `control_rw` (DML), `platform_ro` (SELECT); **no** grants to `app_rw` / `analytics_ro` | Exempt from Gate 1 by explicit allowlist (LLD-R0-ADR-002, CONF-R0-04). Holds `tenant_id` keys but no tenant business data |
| `app` | Tenant plane | `app_rw` (DML per table), `analytics_ro` (SELECT on replica); no grants to `platform_ro` / `control_rw` | Every table has `tenant_id`, ENABLE + FORCE RLS, `tenant_isolation` policy, composite FKs [BP-CONSTRAINT] §1.1 |
| `ref` | Global reference (platform-owned, read-only) | SELECT to `app_rw`, `platform_ro`, `control_rw`, `analytics_ro`; writes only by `migrator` seed migrations | No `tenant_id` column, so Gate 1 does not apply; tenant overrides live in `app` tables and never mutate `ref` |

Cross-plane references are logical IDs only — no FK between `control` and `app` (master prompt invariant 3; a tenant can move to another cluster through `tenant_routing` [BP] §1.1). Consistency: control → tenant effects travel through `control.outbox_events` events; tenant → control effects through facade calls on the control-plane role. Orphans are found by the daily reconciliation job JOB-016 (`control.tenants` vs `app` seed markers) and reported, never auto-deleted.

```mermaid
erDiagram
  CONTROL_TENANTS ||--|| CONTROL_TENANT_ROUTING : routes
  CONTROL_TENANTS ||--o{ CONTROL_TENANT_STATUS_HISTORY : history
  CONTROL_TENANTS ||--o{ CONTROL_TENANT_KEYS : keys
  CONTROL_TENANTS ||--|| CONTROL_TENANT_STORAGE_CONFIGS : storage
  CONTROL_STORAGE_PROVIDERS ||--o{ CONTROL_TENANT_STORAGE_CONFIGS : primary
  CONTROL_TENANTS ||--o{ CONTROL_TENANT_ENTITLEMENTS : entitled
  CONTROL_TENANTS ||--o{ CONTROL_CREDENTIAL_MAPPINGS : scim
  CONTROL_TENANTS ||--o{ CONTROL_WEBHOOK_MAPPINGS : webhooks
  APP_PERSONS ||--o{ APP_PERSON_PII : pii
  APP_PERSONS ||--o| APP_USER_ACCOUNTS : anchor
  APP_USER_ACCOUNTS ||--o{ APP_ROLE_ASSIGNMENTS : holds
  APP_ROLES ||--o{ APP_ROLE_PERMISSIONS : grants
  APP_ROLES ||--o{ APP_ROLE_ASSIGNMENTS : assigned
  APP_LEGAL_ENTITIES ||--o{ APP_ORG_UNITS : owns
  APP_ORG_UNITS ||--o{ APP_ORG_UNIT_PARENTS : child
  APP_WORKFLOW_DEFINITIONS ||--o{ APP_WORKFLOW_VERSIONS : versions
  APP_WORKFLOW_VERSIONS ||--o{ APP_WORKFLOW_INSTANCES : pinned
  APP_WORKFLOW_INSTANCES ||--o{ APP_WORKFLOW_TASKS : tasks
  APP_WORKFLOW_INSTANCES ||--o{ APP_WORKFLOW_TIMERS : timers
  APP_AUDIT_CHAIN_HEADS ||--o{ APP_AUDIT_EVENTS : chains
  APP_STORAGE_OBJECTS }o--|| APP_USER_ACCOUNTS : created_by
  APP_NOTIFICATIONS }o--|| APP_USER_ACCOUNTS : recipient
```

## 6.2 Complete PostgreSQL SQL DDL

PostgreSQL DDL is canonical [master prompt §5]; Prisma maps it. Conventions for every `app` table [BP-CONSTRAINT] §1.1 p15 unless stated:

- PK `(tenant_id, id)`, `id uuid` = application-generated UUIDv7 (`packages/kernel/uuidv7`, pinned) — PostgreSQL 16 has no native UUIDv7 [LLD-DECISION, Phase 0 §F.2].
- Composite FKs `(tenant_id, x_id) REFERENCES … (tenant_id, id)`.
- Enumerations are `text` + `CHECK` (additive expand/contract without `ALTER TYPE`) [LLD-DECISION].
- `version int` for optimistic concurrency where the row is user-mutable; ETag = `W/"{version}"`.
- Composite indexes lead with `tenant_id` (CONF-R0-03). Exceptions in R0: none.
- `created_at/updated_at timestamptz NOT NULL DEFAULT now()`; `effective_from/effective_to date` where effective-dated (`effective_to` exclusive, NULL = open) [BP] §11.11.

### 6.2.1 Roles, schemas, extensions (LLD-R0-DB-000)

```sql
-- Executed by Terraform bootstrap (cluster level) then by migrator.
CREATE ROLE migrator    LOGIN NOSUPERUSER NOBYPASSRLS;                -- table owner; CI/CD only  [BP] §1.1
CREATE ROLE app_rw      LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;   -- api, worker  [BP]
CREATE ROLE platform_ro LOGIN NOSUPERUSER NOBYPASSRLS;                -- control schema read  [BP]
CREATE ROLE analytics_ro LOGIN NOSUPERUSER NOBYPASSRLS;               -- replica, RLS enforced  [BP]
CREATE ROLE control_rw  LOGIN NOSUPERUSER NOBYPASSRLS;                -- control schema DML  [LLD-DECISION] LLD-R0-ADR-002

ALTER ROLE app_rw      SET statement_timeout = '15s';  ALTER ROLE app_rw      SET lock_timeout = '3s';   -- [BP] §1.1
ALTER ROLE control_rw  SET statement_timeout = '15s';  ALTER ROLE control_rw  SET lock_timeout = '3s';
ALTER ROLE platform_ro SET statement_timeout = '15s';  ALTER ROLE platform_ro SET default_transaction_read_only = on;
ALTER ROLE analytics_ro SET statement_timeout = '15s'; ALTER ROLE analytics_ro SET default_transaction_read_only = on;
ALTER ROLE app_rw      SET idle_in_transaction_session_timeout = '10s';                                 -- [LLD-DECISION] backstop for ADR-001
ALTER ROLE control_rw  SET idle_in_transaction_session_timeout = '10s';

CREATE EXTENSION IF NOT EXISTS btree_gist;     -- exclusion constraints with tenant_id
CREATE SCHEMA control AUTHORIZATION migrator;
CREATE SCHEMA app     AUTHORIZATION migrator;
CREATE SCHEMA ref     AUTHORIZATION migrator;

REVOKE ALL ON SCHEMA control, app, ref FROM PUBLIC;
GRANT USAGE ON SCHEMA app     TO app_rw, analytics_ro;
GRANT USAGE ON SCHEMA control TO control_rw, platform_ro;
GRANT USAGE ON SCHEMA ref     TO app_rw, analytics_ro, control_rw, platform_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA ref GRANT SELECT ON TABLES TO app_rw, analytics_ro, control_rw, platform_ro;
-- app and control table grants are explicit per table (below); no default DML grants.

-- RLS helper used ONLY inside policies (STABLE, no side effects).
CREATE FUNCTION app.current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid $$;   -- [BP] §1.1 template; unset ⇒ NULL ⇒ no rows
```

Policy template applied to every `app` table (shown once in full, then per table):

```sql
ALTER TABLE app.<t> ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.<t> FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.<t>
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
```

Gate 1 also verifies the policy expression text is exactly the template.

### 6.2.2 Control plane DDL

```sql
-- LLD-R0-DB-001 control.tenants — tenant registry; status = kill-switch source of truth [BP] §2.3. Class C.
CREATE TABLE control.tenants (
  id                  uuid PRIMARY KEY,
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  legal_name          text NOT NULL,
  verified_entity_type text CHECK (verified_entity_type IN ('PAN','GSTIN','DOMAIN')),
  verified_entity_ref text,                                  -- business identifier, not personal data
  status              text NOT NULL DEFAULT 'PROVISIONED' CHECK (status IN
                      ('PROVISIONED','TRIAL','ACTIVE','PAST_DUE','RESTRICTED','SECURITY_LOCK','OFFBOARDING','ARCHIVED','PURGED')),
  status_before_lock  text CHECK (status_before_lock IN ('PROVISIONED','TRIAL','ACTIVE','PAST_DUE','RESTRICTED','OFFBOARDING','ARCHIVED')),
  status_version      bigint NOT NULL DEFAULT 1,
  status_changed_at   timestamptz NOT NULL DEFAULT now(),
  plan_tier           text NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE','STANDARD','ENTERPRISE')),  -- rate-limit tier [BP] §11.2
  default_locale      text NOT NULL DEFAULT 'en' CHECK (default_locale IN ('en','hi')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lock_has_prior CHECK ((status = 'SECURITY_LOCK') = (status_before_lock IS NOT NULL)),
  CONSTRAINT verified_pair CHECK ((verified_entity_type IS NULL) = (verified_entity_ref IS NULL))
);
CREATE UNIQUE INDEX tenants_verified_entity_uq ON control.tenants (verified_entity_type, verified_entity_ref)
  WHERE verified_entity_ref IS NOT NULL AND status <> 'PURGED';          -- one tenant per verified entity [BP] §2.5 (R1 enforces free-tier rule)
CREATE INDEX tenants_status_idx ON control.tenants (status);             -- scheduler fan-out by status
GRANT SELECT ON control.tenants TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenants TO control_rw;

-- LLD-R0-DB-002 control.tenant_routing [BP] §1.1 p15 (Day 1). Class C.
CREATE TABLE control.tenant_routing (
  tenant_id         uuid PRIMARY KEY REFERENCES control.tenants(id),
  db_cluster        text NOT NULL DEFAULT 'pooled-aps1-01',
  schema            text NOT NULL DEFAULT 'app' CHECK (schema ~ '^[a-z_][a-z0-9_]{0,62}$'),
  cell              text NOT NULL DEFAULT 'cell-aps1-01',
  storage_config_id uuid NOT NULL,                            -- = tenant_storage_configs.tenant_id (1:1 in R0)
  version           int  NOT NULL DEFAULT 1,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.tenant_routing TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_routing TO control_rw;

-- LLD-R0-DB-003 control.tenant_status_history — append-only (Law 4 style). Class C.
CREATE TABLE control.tenant_status_history (
  id             uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES control.tenants(id),
  from_status    text NOT NULL,
  to_status      text NOT NULL,
  status_version bigint NOT NULL,
  transition_id  text NOT NULL CHECK (transition_id ~ '^TL-[0-9]{2}$'),
  reason         text NOT NULL CHECK (length(reason) BETWEEN 3 AND 2000),
  actor_type     text NOT NULL CHECK (actor_type IN ('PLATFORM_OPERATOR','BILLING','SCHEDULER','TENANT_ADMIN')),
  actor_id       text NOT NULL,
  approval_id    uuid,
  emergency      boolean NOT NULL DEFAULT false,
  at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, status_version)
);
GRANT SELECT ON control.tenant_status_history TO platform_ro;  GRANT SELECT, INSERT ON control.tenant_status_history TO control_rw;

-- LLD-R0-DB-004 control.approval_requests — two-person approvals [BP] §2.1. Class C.
CREATE TABLE control.approval_requests (
  id             uuid PRIMARY KEY,
  action_type    text NOT NULL CHECK (action_type IN ('TENANT_SECURITY_LOCK','TENANT_SECURITY_UNLOCK','EMERGENCY_LOCK_REVIEW','GRACE_EXTENSION')),
  target_tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  payload        jsonb NOT NULL DEFAULT '{}',
  reason         text NOT NULL,
  status         text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED','EXECUTED','EXECUTION_FAILED')),
  requested_by   uuid NOT NULL,                               -- control.platform_operators.id
  requested_at   timestamptz NOT NULL DEFAULT now(),
  decided_by     uuid,
  decided_at     timestamptz,
  expires_at     timestamptz NOT NULL,
  version        int NOT NULL DEFAULT 1,
  CONSTRAINT two_person CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CONSTRAINT decided_pair CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE INDEX approval_requests_pending_idx ON control.approval_requests (status, expires_at) WHERE status = 'PENDING';
GRANT SELECT ON control.approval_requests TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.approval_requests TO control_rw;

-- LLD-R0-DB-005 control.capability_matrix [BP] §2.2 — stored as data; seeded (§6.5). Class C.
CREATE TABLE control.capability_matrix (
  state      text NOT NULL,
  capability text NOT NULL CHECK (capability IN ('SIGN_IN_READ','WRITE','PAYSLIP_DOWNLOAD','DATA_EXPORT','PAYROLL_START',
               'PAYOUT_INFLIGHT','STATUTORY_DOWNLOAD','OFFLINE_PUNCH_INGEST','BOT_WEBHOOK_INBOUND','OUTBOUND_NOTIFY_NONCRITICAL')),
  mode       text NOT NULL CHECK (mode IN ('ALLOW','DENY','ADMINS_ONLY','QUARANTINE','CANNED_200','CONTINUE','COMPLETES_OR_PARKS',
               'PARKS','COMPLETES','BILLING_SECURITY_ONLY','OFFBOARDING_ONLY')),
  matrix_version int NOT NULL,
  PRIMARY KEY (state, capability)
);
GRANT SELECT ON control.capability_matrix TO platform_ro, control_rw;   -- INSERT/UPDATE only by migrator seeds

-- LLD-R0-DB-006 control.platform_audit_events — platform security audit, own hash chain [BP] §9.2 Class C, seed 7 years.
CREATE TABLE control.platform_audit_events (
  seq          bigint PRIMARY KEY,
  actor_type   text NOT NULL CHECK (actor_type IN ('PLATFORM_OPERATOR','SYSTEM')),
  actor_id     text NOT NULL,
  action       text NOT NULL,
  target_tenant_id uuid,
  resource_type text NOT NULL,
  resource_id  text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}',                   -- no Class A/B payloads [BP] §1.9
  correlation_id text NOT NULL,
  source_ip    inet,
  prev_hash    bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  hash         bytea NOT NULL CHECK (octet_length(hash) = 32),
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_tenant_idx ON control.platform_audit_events (target_tenant_id, seq) WHERE target_tenant_id IS NOT NULL;
GRANT SELECT ON control.platform_audit_events TO platform_ro;  GRANT SELECT, INSERT ON control.platform_audit_events TO control_rw;

-- LLD-R0-DB-024 control.platform_audit_head — single-row chain head
CREATE TABLE control.platform_audit_head (
  id        smallint PRIMARY KEY CHECK (id = 1),
  last_seq  bigint NOT NULL, last_hash bytea NOT NULL, last_exported_seq bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.platform_audit_head TO platform_ro;  GRANT SELECT, UPDATE ON control.platform_audit_head TO control_rw;

-- LLD-R0-DB-007 control.platform_operators — Super-Admins (platform realm subjects). Class C.
CREATE TABLE control.platform_operators (
  id            uuid PRIMARY KEY,
  idp_subject   text NOT NULL UNIQUE,                         -- platform realm 'sub'
  display_name  text NOT NULL,
  roles         text[] NOT NULL CHECK (roles <@ ARRAY['SUPER_ADMIN','PLATFORM_SRE','PLATFORM_READONLY']::text[] AND cardinality(roles) > 0),
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  version       int NOT NULL DEFAULT 1
);
GRANT SELECT ON control.platform_operators TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.platform_operators TO control_rw;

-- LLD-R0-DB-008 control.webhook_mappings — verified webhook mapping [BP] §1.1 (provider account → tenant). Class C.
CREATE TABLE control.webhook_mappings (
  provider     text NOT NULL CHECK (provider IN ('idp','razorpay','stripe','whatsapp','slack')),   -- R0 uses 'idp'
  external_id  text NOT NULL,                                 -- IdP org id, gateway account id, phone number id, workspace id
  tenant_id    uuid NOT NULL REFERENCES control.tenants(id),
  status       text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, external_id)
);
CREATE INDEX webhook_mappings_tenant_idx ON control.webhook_mappings (tenant_id);
GRANT SELECT ON control.webhook_mappings TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.webhook_mappings TO control_rw;

-- LLD-R0-DB-009 control.credential_mappings — verified credential → tenant (SCIM in R0; API keys R1; devices R3) LLD-R0-ADR-005. Class C.
CREATE TABLE control.credential_mappings (
  id             uuid PRIMARY KEY,
  credential_kind text NOT NULL CHECK (credential_kind IN ('SCIM_TOKEN','API_KEY','DEVICE','DEEP_LINK_KEY')),
  secret_sha256  bytea NOT NULL UNIQUE CHECK (octet_length(secret_sha256) = 32),   -- high-entropy secret ⇒ unkeyed hash is safe
  prefix         text NOT NULL CHECK (length(prefix) = 8),     -- shown in UI for identification
  tenant_id      uuid NOT NULL REFERENCES control.tenants(id),
  subject_ref    text,                                         -- e.g. SCIM client name
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  expires_at     timestamptz,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  last_used_at   timestamptz
);
CREATE INDEX credential_mappings_tenant_idx ON control.credential_mappings (tenant_id, credential_kind);
GRANT SELECT ON control.credential_mappings TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.credential_mappings TO control_rw;

-- LLD-R0-DB-012 control.tenant_entitlements [BP] §2.4. Class C.
CREATE TABLE control.tenant_entitlements (
  tenant_id    uuid NOT NULL REFERENCES control.tenants(id),
  module_code  text NOT NULL,                                  -- ref.modules.code (logical, same DB but ref is global)
  enabled      boolean NOT NULL,
  source       text NOT NULL CHECK (source IN ('PLAN','CONSOLE','TRIAL','BILLING')),
  valid_until  timestamptz,
  version      int NOT NULL DEFAULT 1,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module_code)
);
GRANT SELECT ON control.tenant_entitlements TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_entitlements TO control_rw;

-- LLD-R0-DB-013 control.tenant_quotas [BP] §2.4. Class C.
CREATE TABLE control.tenant_quotas (
  tenant_id   uuid NOT NULL REFERENCES control.tenants(id),
  quota_code  text NOT NULL,                                   -- ref.quotas.code
  limit_value numeric(20,4) NOT NULL CHECK (limit_value >= 0),
  version     int NOT NULL DEFAULT 1,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, quota_code)
);
GRANT SELECT ON control.tenant_quotas TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_quotas TO control_rw;

-- LLD-R0-DB-014 control.feature_flags — L0 flag registry (operational flags, not entitlements). Class C.
CREATE TABLE control.feature_flags (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.]{2,80}$'),
  description  text NOT NULL,
  value_type   text NOT NULL CHECK (value_type IN ('BOOLEAN','STRING','INTEGER')),
  default_value jsonb NOT NULL,
  owner_module text NOT NULL,
  expires_at   date,                                           -- release flags must expire; CI warns past expiry
  version      int NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.feature_flags TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.feature_flags TO control_rw;

-- LLD-R0-DB-015 control.feature_flag_overrides — per environment-wide or per tenant (L1 plan / ops)
CREATE TABLE control.feature_flag_overrides (
  flag_key   text NOT NULL REFERENCES control.feature_flags(key),
  scope      text NOT NULL CHECK (scope IN ('GLOBAL','PLAN_TIER','TENANT')),
  scope_ref  text NOT NULL,                                    -- '*', 'ENTERPRISE', or tenant uuid
  value      jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flag_key, scope, scope_ref)
);
GRANT SELECT ON control.feature_flag_overrides TO platform_ro;  GRANT SELECT, INSERT, UPDATE, DELETE ON control.feature_flag_overrides TO control_rw;

-- LLD-R0-DB-016 control.storage_providers — provider registry + capability probe [BP] §3.4.1, §3.4.7. Class C.
CREATE TABLE control.storage_providers (
  id              text PRIMARY KEY CHECK (id ~ '^(cf-r2|s3-aps1|minio)-[a-z0-9-]+$'),
  kind            text NOT NULL CHECK (kind IN ('CF_R2','S3','MINIO')),
  endpoint        text NOT NULL,
  region          text NOT NULL,
  force_path_style boolean NOT NULL,
  bucket_map      jsonb NOT NULL,          -- {"A":"ems-prod-a","B":"ems-prod-b","PUBLIC":"ems-prod-public","QUARANTINE":"ems-prod-quarantine","WORM":"ems-prod-worm"?}
  credentials_ref text NOT NULL,           -- secret-store path; never the secret
  india_region    boolean NOT NULL,
  capabilities    jsonb NOT NULL DEFAULT '{}',   -- last probe result {objectLock,versioning,lifecycle,multipart,presign,eventNotifications}
  probe_status    text NOT NULL DEFAULT 'UNPROBED' CHECK (probe_status IN ('UNPROBED','PASS','FAIL')),
  probed_at       timestamptz,
  worm_capable    boolean NOT NULL DEFAULT false,  -- true only after a PASS probe including Object Lock deny-delete test
  status          text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED'))
);
GRANT SELECT ON control.storage_providers TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.storage_providers TO control_rw;

-- LLD-R0-DB-017 control.tenant_storage_configs [BP] §3.4.8 signature; single provider in R0 (CONF-R0-08, LLD-R0-ADR-008). Class C.
CREATE TABLE control.tenant_storage_configs (
  tenant_id         uuid PRIMARY KEY REFERENCES control.tenants(id),
  residency_mode    text NOT NULL DEFAULT 'STANDARD' CHECK (residency_mode IN ('STANDARD','INDIA_STRICT')),
  primary_provider  text NOT NULL REFERENCES control.storage_providers(id),
  fallback_provider text REFERENCES control.storage_providers(id),
  worm_provider     text NOT NULL REFERENCES control.storage_providers(id),   -- India WORM target [BP] §3.4.1
  endpoint          text,                     -- override; NULL = provider endpoint
  bucket_map        jsonb,                    -- override; NULL = provider bucket_map
  credentials_ref   text,                     -- override; NULL = provider credentials
  migration_state   text NOT NULL DEFAULT 'NONE' CHECK (migration_state IN ('NONE','PLANNED','COPYING','VERIFYING','CUTOVER','DRAINING','COMPLETE','ROLLED_BACK')),
  active_since      timestamptz NOT NULL DEFAULT now(),
  legal_hold_default boolean NOT NULL DEFAULT false,
  version           int NOT NULL DEFAULT 1,
  CONSTRAINT r0_single_provider CHECK (fallback_provider IS NULL AND migration_state = 'NONE')   -- dropped by R2b expand migration (PA-22)
);
GRANT SELECT ON control.tenant_storage_configs TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_storage_configs TO control_rw;

-- LLD-R0-DB-018 control.tenant_keys — key inventory and wrapped HMAC/audit keys [BP] §1.9. Class C (metadata; wrapped material unusable without KMS).
CREATE TABLE control.tenant_keys (
  tenant_id      uuid NOT NULL REFERENCES control.tenants(id),
  purpose        text NOT NULL CHECK (purpose IN ('KEK_A','KEK_B','HMAC_A','HMAC_B','AUDIT_B')),
  key_version    smallint NOT NULL CHECK (key_version >= 1),
  kms_key_arn    text,                       -- KEK rows: the KMS key ARN; HMAC/AUDIT rows: wrapping KEK ARN
  wrapped_material bytea,                    -- HMAC/AUDIT rows only: ESDK message of the 32-byte key under the class KEK
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DECRYPT_ONLY','SCHEDULED_DELETION','DESTROYED')),
  deletion_scheduled_for timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, purpose, key_version),
  CONSTRAINT kek_has_arn CHECK (purpose NOT IN ('KEK_A','KEK_B') OR (kms_key_arn IS NOT NULL AND wrapped_material IS NULL)),
  CONSTRAINT secret_wrapped CHECK (purpose IN ('KEK_A','KEK_B') OR wrapped_material IS NOT NULL)
);
CREATE UNIQUE INDEX tenant_keys_one_active ON control.tenant_keys (tenant_id, purpose) WHERE status = 'ACTIVE';
GRANT SELECT ON control.tenant_keys TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_keys TO control_rw;

-- LLD-R0-DB-019 control.provisioning_jobs — saga state (§5.2.2). Class C.
CREATE TABLE control.provisioning_jobs (
  tenant_id   uuid PRIMARY KEY REFERENCES control.tenants(id),
  step        text NOT NULL CHECK (step IN ('PENDING','KEYS_CREATED','HMAC_CREATED','STORAGE_CONFIGURED','TENANT_SEEDED','IDP_ORG_CREATED','ADMIN_INVITED','COMPLETE','FAILED_NEEDS_OPERATOR')),
  attempts    int NOT NULL DEFAULT 0,
  last_error  text,
  admin_email_enc bytea,                     -- Class C platform key; cleared at COMPLETE
  updated_at  timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.provisioning_jobs TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.provisioning_jobs TO control_rw;

-- LLD-R0-DB-020 control.outbox_events — control-plane outbox (Phase 0 §F.2). Same shape as app.outbox_events, no RLS (allowlisted).
CREATE TABLE control.outbox_events (
  id            uuid PRIMARY KEY,
  tenant_id     uuid,                                   -- subject tenant (NULL for platform-wide events)
  aggregate_type text NOT NULL, aggregate_id text NOT NULL, seq bigint NOT NULL,
  event_type    text NOT NULL, event_version smallint NOT NULL,
  payload       jsonb NOT NULL, signed_envelope jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(), published_at timestamptz,
  lease_until   timestamptz, lease_owner text, attempts smallint NOT NULL DEFAULT 0, last_error text, dead_at timestamptz,
  UNIQUE (aggregate_type, aggregate_id, seq)
);
CREATE INDEX control_outbox_pending_idx ON control.outbox_events (aggregate_type, aggregate_id, seq) WHERE published_at IS NULL AND dead_at IS NULL;
GRANT SELECT ON control.outbox_events TO platform_ro;  GRANT SELECT, INSERT, UPDATE, DELETE ON control.outbox_events TO control_rw;
```

### 6.2.3 Global reference DDL (`ref`)

```sql
-- LLD-R0-DB-054 ref.permissions — permission catalog (PA-02)
CREATE TABLE ref.permissions (
  key              text PRIMARY KEY CHECK (key ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'),
  module           text NOT NULL,
  description      text NOT NULL,
  data_class_max   text NOT NULL CHECK (data_class_max IN ('NONE','C','A','B')),
  step_up          boolean NOT NULL DEFAULT false,
  assignable_scopes text[] NOT NULL CHECK (assignable_scopes <@ ARRAY['TENANT','LEGAL_ENTITY','ORG_UNIT','LOCATION','COST_CENTRE','SELF','REPORTS']::text[]),
  since_release    text NOT NULL
);
-- LLD-R0-DB-055 ref.system_roles / LLD-R0-DB-056 ref.system_role_permissions — role templates
CREATE TABLE ref.system_roles (code text PRIMARY KEY, name_i18n_key text NOT NULL, default_scope text NOT NULL, since_release text NOT NULL);
CREATE TABLE ref.system_role_permissions (role_code text REFERENCES ref.system_roles(code), permission_key text REFERENCES ref.permissions(key), PRIMARY KEY (role_code, permission_key));
-- LLD-R0-DB-057 ref.sod_rules
CREATE TABLE ref.sod_rules (id text PRIMARY KEY, permission_a text NOT NULL REFERENCES ref.permissions(key), permission_b text NOT NULL REFERENCES ref.permissions(key), description text NOT NULL, CHECK (permission_a < permission_b));
-- LLD-R0-DB-058 ref.modules — entitlement module codes [BP] §2.4
CREATE TABLE ref.modules (code text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'), bit_index smallint NOT NULL UNIQUE CHECK (bit_index BETWEEN 0 AND 255), first_release text NOT NULL);
-- LLD-R0-DB-059 ref.quotas [BP] §2.4
CREATE TABLE ref.quotas (code text PRIMARY KEY, unit text NOT NULL, period text NOT NULL CHECK (period IN ('INSTANT','MONTHLY')), alert_pcts smallint[] NOT NULL DEFAULT '{80,100}');
-- LLD-R0-DB-060 ref.data_dictionary [BP] §11.6 p47, §9.1
CREATE TABLE ref.data_dictionary (
  schema_name text NOT NULL, table_name text NOT NULL, column_name text NOT NULL,
  data_class  text NOT NULL CHECK (data_class IN ('A','B','C','PUBLIC')),
  pii         boolean NOT NULL,
  encrypted   boolean NOT NULL,
  retention_record_type text NOT NULL,          -- ref.retention_policies.record_type
  description text NOT NULL,
  PRIMARY KEY (schema_name, table_name, column_name)
);
-- LLD-R0-DB-061 ref.retention_policies [BP] §9.1 signature; seed values pending counsel (OPEN-R0-06)
CREATE TABLE ref.retention_policies (
  record_type       text PRIMARY KEY,
  class             text NOT NULL CHECK (class IN ('A','B','C','PUBLIC')),
  retention_basis   text NOT NULL CHECK (retention_basis IN ('AFTER_EVENT','AFTER_FY_END','AFTER_CLOSURE','EMPLOYMENT_DURATION','PURPOSE_SERVED','UNTIL_REPLACED','ROLLING')),
  retention_period  interval,                   -- NULL where basis is purpose/until-replaced
  legal_basis_ref   text,                       -- NULL until counsel review
  reviewed_by       text,                       -- NULL = SEED (not reviewed)  [BP] §9.1 "not legal conclusions"
  reviewed_at       timestamptz,
  is_seed           boolean GENERATED ALWAYS AS (reviewed_by IS NULL) STORED
);
-- LLD-R0-DB-062 ref.upload_purposes — storage policy per purpose (owning module declares)
CREATE TABLE ref.upload_purposes (
  code          text PRIMARY KEY CHECK (code ~ '^[a-z_]+\.[a-z_]+$'),
  owner_module  text NOT NULL,
  data_class    text NOT NULL CHECK (data_class IN ('A','B','PUBLIC')),
  max_bytes     bigint NOT NULL CHECK (max_bytes > 0),
  allowed_types text[] NOT NULL,                -- MIME types verified by magic bytes
  required_permission text NOT NULL REFERENCES ref.permissions(key),
  retention_record_type text NOT NULL REFERENCES ref.retention_policies(record_type)
);
-- LLD-R0-DB-063 ref.notification_templates — global defaults
CREATE TABLE ref.notification_templates (
  key text NOT NULL, version int NOT NULL, channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  locale text NOT NULL CHECK (locale IN ('en','hi')), subject text, body text NOT NULL,
  category text NOT NULL CHECK (category IN ('SECURITY','BILLING','OFFBOARDING','WORKFLOW','SYSTEM','GENERAL')),
  critical boolean NOT NULL DEFAULT false, variables text[] NOT NULL,
  PRIMARY KEY (key, version, channel, locale)
);
-- LLD-R0-DB-064 ref.event_registry — versioned event schemas [BP] §11.6
CREATE TABLE ref.event_registry (
  event_type text NOT NULL CHECK (event_type ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'), event_version smallint NOT NULL,
  producer_module text NOT NULL, json_schema jsonb NOT NULL, consumers text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('ACTIVE','DEPRECATED')), since_release text NOT NULL,
  PRIMARY KEY (event_type, event_version)
);
```

### 6.2.4 Tenant plane DDL (`app`)

```sql
-- LLD-R0-DB-021 app.persons — identity anchor (LLD-R0-ADR-006). Class A (stub survives as Class B identity stub after minimisation, R2b).
CREATE TABLE app.persons (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','MINIMISED')),
  display_name_enc bytea NOT NULL,           -- ESDK, KEK-A, context purpose 'persons.display_name'
  locale      text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','hi')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id)
);
ALTER TABLE app.persons ENABLE ROW LEVEL SECURITY; ALTER TABLE app.persons FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.persons USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.persons TO app_rw;  GRANT SELECT ON app.persons TO analytics_ro;

-- LLD-R0-DB-022 app.person_pii — encrypted identifiers, one row per field [BP] §1.4 p17, §1.9. Class A or B per field_key.
CREATE TABLE app.person_pii (
  tenant_id   uuid NOT NULL,
  person_id   uuid NOT NULL,
  field_key   text NOT NULL CHECK (field_key ~ '^[a-z_]{2,40}$'),     -- R0: email, phone. R1 adds pan, aadhaar, uan, bank_account, passport
  data_class  text NOT NULL CHECK (data_class IN ('A','B')),
  value_enc   bytea NOT NULL,                -- ESDK message, class KEK
  value_bidx  bytea CHECK (octet_length(value_bidx) = 32),            -- HMAC blind index, exact-match lookup
  bidx_key_version smallint,
  value_last4 text CHECK (value_last4 ~ '^[0-9A-Za-z]{4}$'),          -- display hint where policy allows (Aadhaar last-4 [BP] §1.9)
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, person_id, field_key),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  CHECK ((value_bidx IS NULL) = (bidx_key_version IS NULL))
);
CREATE INDEX person_pii_bidx_idx ON app.person_pii (tenant_id, field_key, value_bidx) WHERE value_bidx IS NOT NULL;
ALTER TABLE app.person_pii ENABLE ROW LEVEL SECURITY; ALTER TABLE app.person_pii FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.person_pii USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.person_pii TO app_rw;   -- no analytics_ro grant: ciphertext has no reporting use

-- LLD-R0-DB-010 app.user_accounts — login principal. Class A (email blind index), Class C status.
CREATE TABLE app.user_accounts (
  tenant_id     uuid NOT NULL,
  id            uuid NOT NULL,
  person_id     uuid,
  idp_subject   text,                         -- NULL while INVITED
  login_email_bidx bytea NOT NULL CHECK (octet_length(login_email_bidx) = 32),
  bidx_key_version smallint NOT NULL,
  status        text NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED','ACTIVE','SUSPENDED','DEACTIVATED')),
  source        text NOT NULL CHECK (source IN ('INVITE','SCIM','PROVISIONING')),
  scim_external_id text,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  version       int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  CHECK (status = 'INVITED' OR (idp_subject IS NOT NULL AND person_id IS NOT NULL))
);
CREATE UNIQUE INDEX user_accounts_subject_uq ON app.user_accounts (tenant_id, idp_subject) WHERE idp_subject IS NOT NULL;
CREATE UNIQUE INDEX user_accounts_email_uq   ON app.user_accounts (tenant_id, login_email_bidx) WHERE status <> 'DEACTIVATED';
CREATE UNIQUE INDEX user_accounts_scim_uq    ON app.user_accounts (tenant_id, scim_external_id) WHERE scim_external_id IS NOT NULL;
CREATE UNIQUE INDEX user_accounts_person_uq  ON app.user_accounts (tenant_id, person_id) WHERE person_id IS NOT NULL AND status <> 'DEACTIVATED';
CREATE INDEX user_accounts_list_idx ON app.user_accounts (tenant_id, status, id);       -- keyset list by status
ALTER TABLE app.user_accounts ENABLE ROW LEVEL SECURITY; ALTER TABLE app.user_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.user_accounts USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.user_accounts TO app_rw;  GRANT SELECT ON app.user_accounts TO analytics_ro;

-- LLD-R0-DB-011 app.scim_group_mappings — SCIM group → EMS role + scope
CREATE TABLE app.scim_group_mappings (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  scim_group_id text NOT NULL, display_name text NOT NULL,
  role_id uuid NOT NULL, scope_type text NOT NULL, scope_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, scim_group_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles (tenant_id, id)            -- app.roles created earlier in migration order
);
ALTER TABLE app.scim_group_mappings ENABLE ROW LEVEL SECURITY; ALTER TABLE app.scim_group_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.scim_group_mappings USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.scim_group_mappings TO app_rw;

-- LLD-R0-DB-028 app.roles
CREATE TABLE app.roles (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code      text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  name      text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,       -- copied from ref.system_roles; permissions immutable
  status    text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code)
);
ALTER TABLE app.roles ENABLE ROW LEVEL SECURITY; ALTER TABLE app.roles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.roles USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.roles TO app_rw;  GRANT SELECT ON app.roles TO analytics_ro;

-- LLD-R0-DB-029 app.role_permissions
CREATE TABLE app.role_permissions (
  tenant_id uuid NOT NULL, role_id uuid NOT NULL,
  permission_key text NOT NULL REFERENCES ref.permissions(key),
  PRIMARY KEY (tenant_id, role_id, permission_key),
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles (tenant_id, id)
);
ALTER TABLE app.role_permissions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.role_permissions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.role_permissions TO app_rw;  GRANT SELECT ON app.role_permissions TO analytics_ro;

-- LLD-R0-DB-030 app.role_assignments — effective-dated
CREATE TABLE app.role_assignments (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  user_account_id uuid NOT NULL, role_id uuid NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('TENANT','LEGAL_ENTITY','ORG_UNIT','LOCATION','COST_CENTRE','SELF','REPORTS')),
  scope_id   uuid,
  effective_from date NOT NULL, effective_to date,
  granted_by text NOT NULL,                       -- user_account id, 'SYSTEM', or 'SCIM'
  source     text NOT NULL CHECK (source IN ('ADMIN','SCIM','PROVISIONING')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles (tenant_id, id),
  CHECK ((scope_type IN ('TENANT','SELF','REPORTS')) = (scope_id IS NULL)),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (granted_by <> user_account_id::text),                                -- SoD: no self-grant
  EXCLUDE USING gist (tenant_id WITH =, user_account_id WITH =, role_id WITH =, scope_type WITH =,
                      (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
                      daterange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX role_assignments_user_idx ON app.role_assignments (tenant_id, user_account_id, effective_from);
ALTER TABLE app.role_assignments ENABLE ROW LEVEL SECURITY; ALTER TABLE app.role_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.role_assignments USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.role_assignments TO app_rw;  GRANT SELECT ON app.role_assignments TO analytics_ro;

-- LLD-R0-DB-031 app.legal_entities. Class C (business identifiers).
CREATE TABLE app.legal_entities (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL, legal_name text NOT NULL,
  pan text CHECK (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'), gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  fiscal_year_start_month smallint NOT NULL DEFAULT 4 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),   -- [BP] §6.7 April default
  registered_state_code text,
  effective_from date NOT NULL, effective_to date,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE app.legal_entities ENABLE ROW LEVEL SECURITY; ALTER TABLE app.legal_entities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.legal_entities USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.legal_entities TO app_rw;  GRANT SELECT ON app.legal_entities TO analytics_ro;

-- LLD-R0-DB-032 app.org_units — departments and teams
CREATE TABLE app.org_units (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  kind  text NOT NULL CHECK (kind IN ('DEPARTMENT','TEAM')),
  code  text NOT NULL, name text NOT NULL,
  head_person_id uuid,
  effective_from date NOT NULL, effective_to date,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  FOREIGN KEY (tenant_id, head_person_id) REFERENCES app.persons (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX org_units_entity_idx ON app.org_units (tenant_id, legal_entity_id, kind);
ALTER TABLE app.org_units ENABLE ROW LEVEL SECURITY; ALTER TABLE app.org_units FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.org_units USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.org_units TO app_rw;  GRANT SELECT ON app.org_units TO analytics_ro;

-- LLD-R0-DB-033 app.org_unit_parents — effective-dated hierarchy edges
CREATE TABLE app.org_unit_parents (
  tenant_id uuid NOT NULL, child_id uuid NOT NULL, parent_id uuid NOT NULL,
  effective_from date NOT NULL, effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, child_id, effective_from),
  FOREIGN KEY (tenant_id, child_id)  REFERENCES app.org_units (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES app.org_units (tenant_id, id),
  CHECK (child_id <> parent_id),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  EXCLUDE USING gist (tenant_id WITH =, child_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX org_unit_parents_parent_idx ON app.org_unit_parents (tenant_id, parent_id, effective_from);   -- subtree walk
ALTER TABLE app.org_unit_parents ENABLE ROW LEVEL SECURITY; ALTER TABLE app.org_unit_parents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.org_unit_parents USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.org_unit_parents TO app_rw;  GRANT SELECT ON app.org_unit_parents TO analytics_ro;

-- LLD-R0-DB-034 app.locations
CREATE TABLE app.locations (
  tenant_id uuid NOT NULL, id uuid NOT NULL, legal_entity_id uuid NOT NULL,
  code text NOT NULL, name text NOT NULL,
  time_zone text NOT NULL DEFAULT 'Asia/Kolkata',                -- [BP] §6.7, §11.11
  state_code text, country_code text NOT NULL DEFAULT 'IN' CHECK (country_code ~ '^[A-Z]{2}$'),
  address_enc bytea,                                             -- business address; KEK-A to be conservative (may be a home office)
  effective_from date NOT NULL, effective_to date,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE app.locations ENABLE ROW LEVEL SECURITY; ALTER TABLE app.locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.locations USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.locations TO app_rw;  GRANT SELECT ON app.locations TO analytics_ro;

-- LLD-R0-DB-035 app.cost_centres
CREATE TABLE app.cost_centres (
  tenant_id uuid NOT NULL, id uuid NOT NULL, legal_entity_id uuid NOT NULL,
  code text NOT NULL, name text NOT NULL,
  effective_from date NOT NULL, effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE app.cost_centres ENABLE ROW LEVEL SECURITY; ALTER TABLE app.cost_centres FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.cost_centres USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.cost_centres TO app_rw;  GRANT SELECT ON app.cost_centres TO analytics_ro;

-- LLD-R0-DB-036 app.config_values — L2 tenant/scope configuration (Section 6.6)
CREATE TABLE app.config_values (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  namespace text NOT NULL CHECK (namespace ~ '^[a-z][a-z0-9_]{1,40}$'),
  key       text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_.]{1,80}$'),
  scope_type text NOT NULL CHECK (scope_type IN ('TENANT','LEGAL_ENTITY','LOCATION','ORG_UNIT','USER')),
  scope_id  uuid,
  value     jsonb NOT NULL,
  schema_version int NOT NULL,
  effective_from date NOT NULL, effective_to date,
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  CHECK ((scope_type = 'TENANT') = (scope_id IS NULL)),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (octet_length(value::text) <= 16384),
  EXCLUDE USING gist (tenant_id WITH =, namespace WITH =, key WITH =, scope_type WITH =,
                      (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
                      daterange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX config_values_lookup_idx ON app.config_values (tenant_id, namespace, key, scope_type, scope_id, effective_from DESC);
ALTER TABLE app.config_values ENABLE ROW LEVEL SECURITY; ALTER TABLE app.config_values FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.config_values USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.config_values TO app_rw;

-- LLD-R0-DB-037 app.custom_field_definitions [BP] §3.3 signature
CREATE TABLE app.custom_field_definitions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  entity   text NOT NULL CHECK (entity IN ('employees','leave_requests','expense_claims','tickets','assets','legal_entities','org_units','locations')),
  key      text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  type     text NOT NULL CHECK (type IN ('TEXT','NUMBER','DATE','BOOLEAN','PICKLIST','MULTI_PICKLIST')),   -- NUMBER stored as string [BP]
  version  int NOT NULL DEFAULT 1,
  pii_class text CHECK (pii_class IN ('A','B')),               -- non-NULL ⇒ Law 9 encryption path
  reportable boolean NOT NULL DEFAULT false,
  required   boolean NOT NULL DEFAULT false,
  validation jsonb NOT NULL DEFAULT '{}',                      -- {maxLength, regex(RE2 subset), min, max, options[]}
  label_i18n jsonb NOT NULL,                                   -- {"en": "...", "hi": "..."}
  status   text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','RETIRED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, entity, key, version),
  CHECK (NOT (pii_class IS NOT NULL AND reportable))           -- encrypted fields are never projected for reporting [DERIVED] §3.3 + §1.9
);
CREATE UNIQUE INDEX custom_field_active_uq ON app.custom_field_definitions (tenant_id, entity, key) WHERE status = 'ACTIVE';
ALTER TABLE app.custom_field_definitions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.custom_field_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.custom_field_definitions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.custom_field_definitions TO app_rw;  GRANT SELECT ON app.custom_field_definitions TO analytics_ro;

-- LLD-R0-DB-023 app.quota_usage — instant quota counters maintained in TenantTx
CREATE TABLE app.quota_usage (
  tenant_id uuid NOT NULL, quota_code text NOT NULL,
  used numeric(20,4) NOT NULL DEFAULT 0 CHECK (used >= 0),
  last_alert_pct smallint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, quota_code)
);
ALTER TABLE app.quota_usage ENABLE ROW LEVEL SECURITY; ALTER TABLE app.quota_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.quota_usage USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.quota_usage TO app_rw;

-- LLD-R0-DB-025 app.outbox_events [BP] §1.2 signature + lease columns (ERRATA-R0-02, LLD-R0-ADR-004)
CREATE TABLE app.outbox_events (
  tenant_id      uuid NOT NULL,
  id             uuid NOT NULL,                       -- = event_id (UUIDv7)
  aggregate_type text NOT NULL,
  aggregate_id   uuid NOT NULL,
  seq            bigint NOT NULL CHECK (seq >= 1),
  event_type     text NOT NULL,
  event_version  smallint NOT NULL,
  payload        jsonb NOT NULL CHECK (octet_length(payload::text) <= 65536),   -- IDs and Class C facts only; no Class A/B values
  signed_envelope jsonb,                              -- filled by relay at publish (§9.2)
  correlation_id text NOT NULL,
  causation_id   uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz,
  lease_until    timestamptz,
  lease_owner    text,
  attempts       smallint NOT NULL DEFAULT 0,
  last_error     text,
  dead_at        timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, aggregate_type, aggregate_id, seq)
);
CREATE INDEX outbox_pending_idx ON app.outbox_events (tenant_id, aggregate_type, aggregate_id, seq)
  WHERE published_at IS NULL AND dead_at IS NULL;                                 -- claim query (§9.2)
CREATE INDEX outbox_published_idx ON app.outbox_events (tenant_id, published_at) WHERE published_at IS NOT NULL;   -- cleanup
ALTER TABLE app.outbox_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.outbox_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox_events TO app_rw;

-- LLD-R0-DB-026 app.inbox_events [BP] §1.2 p16
CREATE TABLE app.inbox_events (
  tenant_id     uuid NOT NULL,
  consumer_name text NOT NULL,
  event_id      uuid NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, consumer_name, event_id)     -- event_id is globally unique (UUIDv7), so this enforces the Blueprint's (consumer_name, event_id) uniqueness [DERIVED]
);
CREATE INDEX inbox_cleanup_idx ON app.inbox_events (tenant_id, processed_at);
ALTER TABLE app.inbox_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.inbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.inbox_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.inbox_events TO app_rw;

-- LLD-R0-DB-027 app.idempotency_keys [BP] §11.1 (24 h) + master prompt invariant 6 semantics
CREATE TABLE app.idempotency_keys (
  tenant_id     uuid NOT NULL,
  actor_id      text NOT NULL,
  idem_key      text NOT NULL CHECK (length(idem_key) BETWEEN 8 AND 128),
  method        text NOT NULL, route text NOT NULL,
  request_sha256 bytea NOT NULL CHECK (octet_length(request_sha256) = 32),
  state         text NOT NULL CHECK (state IN ('IN_PROGRESS','COMPLETED')),
  response_status smallint,
  response_body_enc bytea,                    -- ESDK KEK-A: responses may contain Class A data
  response_headers jsonb,
  locked_until  timestamptz NOT NULL,         -- IN_PROGRESS lease (request timeout + 5 s)
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,         -- created_at + 24 h
  PRIMARY KEY (tenant_id, actor_id, idem_key)
);
CREATE INDEX idempotency_expiry_idx ON app.idempotency_keys (tenant_id, expires_at);
ALTER TABLE app.idempotency_keys ENABLE ROW LEVEL SECURITY; ALTER TABLE app.idempotency_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.idempotency_keys USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.idempotency_keys TO app_rw;

-- LLD-R0-DB-038 app.audit_pending — staging queue for the chainer (LLD-R0-ADR-007). Not a ledger.
CREATE TABLE app.audit_pending (
  tenant_id   uuid NOT NULL, id uuid NOT NULL,
  actor_type  text NOT NULL CHECK (actor_type IN ('USER','SYSTEM','SCIM','WEBHOOK','PLATFORM_OPERATOR')),
  actor_id    text NOT NULL,
  action      text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'),
  resource_type text NOT NULL, resource_id text NOT NULL,
  before_hash bytea CHECK (octet_length(before_hash) = 32),
  after_hash  bytea CHECK (octet_length(after_hash)  = 32),
  sensitive_read boolean NOT NULL DEFAULT false,
  fields_read text[],                          -- names only, never values
  reason      text,
  correlation_id text NOT NULL, source_channel text NOT NULL CHECK (source_channel IN ('WEB','API','SCIM','WEBHOOK','WORKER','CONSOLE')),
  client_ip_enc bytea,                          -- ESDK KEK-B (Class B retention with the chain)
  user_agent_sha256 bytea,
  at          timestamptz NOT NULL DEFAULT now(),
  staged_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX audit_pending_order_idx ON app.audit_pending (tenant_id, staged_at, id);
ALTER TABLE app.audit_pending ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_pending FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_pending USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.audit_pending TO app_rw;          -- no UPDATE

-- LLD-R0-DB-039 app.audit_events — the chain [BP] §1.4 signature; monthly partitions [BP] §11.6; append-only.
CREATE TABLE app.audit_events (
  tenant_id   uuid NOT NULL,
  seq         bigint NOT NULL CHECK (seq >= 1),
  actor_type  text NOT NULL, actor_id text NOT NULL,                     -- "actor"
  action      text NOT NULL,
  resource_type text NOT NULL, resource_id text NOT NULL,                -- "resource"
  before_hash bytea, after_hash bytea,
  sensitive_read boolean NOT NULL, fields_read text[], reason text,
  correlation_id text NOT NULL, source_channel text NOT NULL,
  client_ip_enc bytea, user_agent_sha256 bytea,
  prev_hash   bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  hash        bytea NOT NULL CHECK (octet_length(hash) = 32),
  at          timestamptz NOT NULL,
  chained_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, seq, at)            -- partition key must be in PK; (tenant_id, seq) uniqueness guaranteed by the head lock (ADR-007)
) PARTITION BY RANGE (at);
CREATE INDEX audit_events_resource_idx ON app.audit_events (tenant_id, resource_type, resource_id, at);
CREATE INDEX audit_events_actor_idx    ON app.audit_events (tenant_id, actor_id, at);
CREATE INDEX audit_events_at_idx       ON app.audit_events (tenant_id, at, seq);
CREATE TABLE app.audit_events_default PARTITION OF app.audit_events DEFAULT;   -- alert if non-empty (JOB-022)
-- monthly partitions app.audit_events_yYYYYmMM created by partition-maintenance pipeline (§6.4); each child gets the same RLS block:
--   ALTER TABLE app.audit_events_y2027m01 ENABLE ROW LEVEL SECURITY; ... FORCE ...; CREATE POLICY tenant_isolation ...
ALTER TABLE app.audit_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
ALTER TABLE app.audit_events_default ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_events_default FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_events_default USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.audit_events TO app_rw;          -- parent only; no grants on partitions
REVOKE UPDATE, DELETE, TRUNCATE ON app.audit_events FROM app_rw;          -- [BP] §1.4
GRANT SELECT ON app.audit_events TO analytics_ro;
CREATE FUNCTION app.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_LEDGER_IMMUTABLE', DETAIL = TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
END $$;                                                       -- log-based alert on 'EMS_LEDGER_IMMUTABLE' [BP] §1.4 "raises an alert"
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON app.audit_events FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON app.audit_events FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- LLD-R0-DB-040 app.audit_chain_heads — per-tenant head = seq registry (ADR-007)
CREATE TABLE app.audit_chain_heads (
  tenant_id uuid PRIMARY KEY,
  last_seq  bigint NOT NULL DEFAULT 0,
  last_hash bytea NOT NULL DEFAULT '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea,   -- genesis
  last_chained_at timestamptz,
  last_exported_seq bigint NOT NULL DEFAULT 0,
  last_exported_at timestamptz
);
ALTER TABLE app.audit_chain_heads ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_chain_heads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_chain_heads USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.audit_chain_heads TO app_rw;

-- LLD-R0-DB-041 app.audit_exports — WORM export ledger (append-only)
CREATE TABLE app.audit_exports (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  from_seq bigint NOT NULL, to_seq bigint NOT NULL CHECK (to_seq >= from_seq),
  head_hash bytea NOT NULL, object_key text NOT NULL, worm_provider text NOT NULL,
  object_sha256 bytea NOT NULL, retain_until date NOT NULL,
  exported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, from_seq)
);
ALTER TABLE app.audit_exports ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_exports USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.audit_exports TO app_rw;
CREATE TRIGGER audit_exports_immutable BEFORE UPDATE OR DELETE ON app.audit_exports FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R0-DB-042 app.storage_objects [BP] §3.4.3 signature + lifecycle columns
CREATE TABLE app.storage_objects (
  tenant_id    uuid NOT NULL, id uuid NOT NULL,
  class        text NOT NULL CHECK (class IN ('A','B','PUBLIC')),
  purpose      text NOT NULL,                 -- ref.upload_purposes.code
  provider_id  text NOT NULL,                 -- control.storage_providers.id (logical; cross-plane)
  key          text,                          -- final key; NULL until PROMOTED. Never exposed to clients [BP]
  quarantine_key text,
  sha256       bytea NOT NULL CHECK (octet_length(sha256) = 32),            -- of plaintext, client-declared then server-verified
  size         bigint NOT NULL CHECK (size > 0),
  content_type text NOT NULL,
  status       text NOT NULL DEFAULT 'PENDING_UPLOAD' CHECK (status IN ('PENDING_UPLOAD','QUARANTINED','PROMOTED','REJECTED','EXPIRED','DELETED')),
  scan_status  text NOT NULL DEFAULT 'PENDING' CHECK (scan_status IN ('PENDING','VERIFIED','INFECTED','REJECTED','ERROR')),
  reject_reason text,
  encryption   jsonb,                         -- {format,kek_ref,dek_wrapped,iv} for A/B; NULL for PUBLIC  [BP] §3.4.3
  legal_hold   boolean NOT NULL DEFAULT false,
  owner_ref_type text, owner_ref_id uuid,     -- owning module record (logical)
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  uploaded_at  timestamptz, promoted_at timestamptz, deleted_at timestamptz,
  version      int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((class = 'PUBLIC') = (encryption IS NULL)),
  CHECK (status <> 'PROMOTED' OR (key IS NOT NULL AND scan_status = 'VERIFIED')),
  CHECK (NOT (status = 'DELETED' AND legal_hold))
);
CREATE INDEX storage_objects_owner_idx  ON app.storage_objects (tenant_id, owner_ref_type, owner_ref_id);
CREATE INDEX storage_objects_expiry_idx ON app.storage_objects (tenant_id, created_at) WHERE status = 'PENDING_UPLOAD';
ALTER TABLE app.storage_objects ENABLE ROW LEVEL SECURITY; ALTER TABLE app.storage_objects FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.storage_objects USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.storage_objects TO app_rw;   -- no DELETE: rows are retained with status DELETED

-- LLD-R0-DB-043 app.notification_channel_configs
CREATE TABLE app.notification_channel_configs (
  tenant_id uuid NOT NULL, channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  enabled boolean NOT NULL DEFAULT true,
  sender_name text, reply_to_enc bytea,
  version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, channel)
);
ALTER TABLE app.notification_channel_configs ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notification_channel_configs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notification_channel_configs USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.notification_channel_configs TO app_rw;

-- LLD-R0-DB-044 app.notification_template_overrides — tenant override; never mutates ref defaults
CREATE TABLE app.notification_template_overrides (
  tenant_id uuid NOT NULL, template_key text NOT NULL, channel text NOT NULL, locale text NOT NULL,
  subject text, body text NOT NULL CHECK (length(body) <= 20000),
  based_on_version int NOT NULL,              -- ref template version it was derived from
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, template_key, channel, locale)
);
ALTER TABLE app.notification_template_overrides ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notification_template_overrides FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notification_template_overrides USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.notification_template_overrides TO app_rw;

-- LLD-R0-DB-045 app.notifications — delivery log (one row per channel)
CREATE TABLE app.notifications (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  dedupe_key text NOT NULL CHECK (length(dedupe_key) <= 200),
  recipient_user_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  template_key text NOT NULL, template_version int NOT NULL, locale text NOT NULL,
  category text NOT NULL, critical boolean NOT NULL,
  variables_enc bytea NOT NULL,               -- ESDK KEK-A (names, links); purged per retention
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENDING','RETRY_WAIT','SENT','DELIVERED','BOUNCED','FAILED','SUPPRESSED')),
  suppress_reason text, attempts smallint NOT NULL DEFAULT 0, next_attempt_at timestamptz,
  provider text, provider_message_id text, last_error text,
  read_at timestamptz,                         -- IN_APP
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, dedupe_key, channel),
  FOREIGN KEY (tenant_id, recipient_user_id) REFERENCES app.user_accounts (tenant_id, id)
);
CREATE INDEX notifications_dispatch_idx ON app.notifications (tenant_id, status, next_attempt_at) WHERE status IN ('QUEUED','RETRY_WAIT');
CREATE INDEX notifications_feed_idx ON app.notifications (tenant_id, recipient_user_id, created_at DESC) WHERE channel = 'IN_APP';
ALTER TABLE app.notifications ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notifications USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.notifications TO app_rw;

-- LLD-R0-DB-046 app.push_subscriptions — Web Push endpoints
CREATE TABLE app.push_subscriptions (
  tenant_id uuid NOT NULL, id uuid NOT NULL, user_account_id uuid NOT NULL,
  endpoint_enc bytea NOT NULL, endpoint_sha256 bytea NOT NULL, keys_enc bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, endpoint_sha256),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id)
);
ALTER TABLE app.push_subscriptions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.push_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.push_subscriptions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.push_subscriptions TO app_rw;

-- LLD-R0-DB-047 app.workflow_definitions
CREATE TABLE app.workflow_definitions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[a-z_]+\.[a-z_]+$'),          -- e.g. leave.request_approval (owning module prefix)
  owner_module text NOT NULL, name text NOT NULL,
  subject_type text NOT NULL,                                  -- record type the workflow governs
  tenant_authored boolean NOT NULL,                            -- true ⇒ requires NOCODE_WORKFLOWS to publish
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, key)
);
ALTER TABLE app.workflow_definitions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_definitions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_definitions TO app_rw;

-- LLD-R0-DB-048 app.workflow_versions — graph JSON (§11.1)
CREATE TABLE app.workflow_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL, definition_id uuid NOT NULL,
  version_no int NOT NULL CHECK (version_no >= 1),
  graph jsonb NOT NULL CHECK (octet_length(graph::text) <= 262144),
  graph_sha256 bytea, schema_version int NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  validation_report jsonb,
  published_by uuid, published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, definition_id, version_no),
  FOREIGN KEY (tenant_id, definition_id) REFERENCES app.workflow_definitions (tenant_id, id),
  CHECK (status = 'DRAFT' OR (graph_sha256 IS NOT NULL AND published_at IS NOT NULL))
);
CREATE UNIQUE INDEX workflow_versions_one_published ON app.workflow_versions (tenant_id, definition_id) WHERE status = 'PUBLISHED';
ALTER TABLE app.workflow_versions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_versions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_versions TO app_rw;
CREATE FUNCTION app.workflow_version_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'DRAFT' AND (NEW.graph IS DISTINCT FROM OLD.graph OR NEW.graph_sha256 IS DISTINCT FROM OLD.graph_sha256) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_WORKFLOW_VERSION_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workflow_versions_freeze BEFORE UPDATE ON app.workflow_versions FOR EACH ROW EXECUTE FUNCTION app.workflow_version_freeze();

-- LLD-R0-DB-049 app.workflow_instances
CREATE TABLE app.workflow_instances (
  tenant_id uuid NOT NULL, id uuid NOT NULL, version_id uuid NOT NULL,     -- pinned [BP] §3.3
  definition_key text NOT NULL, subject_type text NOT NULL, subject_id uuid NOT NULL,
  requester_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','WAITING','COMPLETED','FAILED','CANCELLED')),
  outcome text CHECK (outcome IN ('APPROVED','REJECTED','CANCELLED','FAILED','COMPLETED')),
  context jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(context::text) <= 32768),   -- condition inputs: IDs, Class C facts, numbers as strings
  active_nodes text[] NOT NULL DEFAULT '{}',
  last_progress_at timestamptz NOT NULL DEFAULT now(),
  retry_no int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.workflow_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, requester_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((status IN ('COMPLETED','FAILED','CANCELLED')) = (completed_at IS NOT NULL))
);
CREATE UNIQUE INDEX workflow_instances_one_open ON app.workflow_instances (tenant_id, subject_type, subject_id, definition_key)
  WHERE status IN ('RUNNING','WAITING','FAILED');
CREATE INDEX workflow_instances_stuck_idx ON app.workflow_instances (tenant_id, last_progress_at) WHERE status IN ('RUNNING','WAITING');
ALTER TABLE app.workflow_instances ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_instances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_instances USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_instances TO app_rw;  GRANT SELECT ON app.workflow_instances TO analytics_ro;

-- LLD-R0-DB-050 app.workflow_tasks
CREATE TABLE app.workflow_tasks (
  tenant_id uuid NOT NULL, id uuid NOT NULL, instance_id uuid NOT NULL,
  node_id text NOT NULL, activation_no int NOT NULL DEFAULT 1,
  kind text NOT NULL CHECK (kind IN ('APPROVAL','ACTION')),
  assignee_user_id uuid, assignee_queue text CHECK (assignee_queue IN ('HR','TENANT_ADMIN')),
  resolution_trace jsonb NOT NULL,             -- [{rule:'PRIMARY',candidate,result:'ON_LEAVE'},{rule:'DELEGATE',...}] [BP] §3.3
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DECIDED','ESCALATED','CANCELLED')),
  decision text CHECK (decision IN ('APPROVE','REJECT')),
  decided_by uuid, decided_on_behalf_of uuid, comment text CHECK (length(comment) <= 2000),
  due_at timestamptz, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, instance_id, node_id, activation_no),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((assignee_user_id IS NULL) <> (assignee_queue IS NULL)),
  CHECK ((status = 'DECIDED') = (decision IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX workflow_tasks_assignee_idx ON app.workflow_tasks (tenant_id, assignee_user_id, status, due_at) WHERE status = 'OPEN';
CREATE INDEX workflow_tasks_queue_idx    ON app.workflow_tasks (tenant_id, assignee_queue, status) WHERE status = 'OPEN' AND assignee_queue IS NOT NULL;
ALTER TABLE app.workflow_tasks ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_tasks USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_tasks TO app_rw;  GRANT SELECT ON app.workflow_tasks TO analytics_ro;

-- LLD-R0-DB-051 app.workflow_timers — durable timers (due_at sweeper + BullMQ delayed jobs) [BP] §3.3
CREATE TABLE app.workflow_timers (
  tenant_id uuid NOT NULL, id uuid NOT NULL, instance_id uuid NOT NULL, task_id uuid,
  node_id text NOT NULL, purpose text NOT NULL CHECK (purpose IN ('SLA','WAIT','REMINDER')),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','FIRED','CANCELLED')),
  fired_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.workflow_tasks (tenant_id, id)
);
CREATE INDEX workflow_timers_due_idx ON app.workflow_timers (tenant_id, due_at) WHERE status = 'SCHEDULED';
ALTER TABLE app.workflow_timers ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_timers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_timers USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_timers TO app_rw;

-- LLD-R0-DB-052 app.workflow_instance_events — request timeline (append-only) [BP] §3.3, Class B "workflow history" §9.2
CREATE TABLE app.workflow_instance_events (
  tenant_id uuid NOT NULL, id uuid NOT NULL, instance_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('STARTED','NODE_ACTIVATED','APPROVER_RESOLVED','DECIDED','ESCALATED','TIMER_FIRED','ACTION_FAILED','RETRIED','CANCELLED','COMPLETED')),
  node_id text, actor_id text, detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES app.workflow_instances (tenant_id, id)
);
CREATE INDEX workflow_instance_events_idx ON app.workflow_instance_events (tenant_id, instance_id, at);
ALTER TABLE app.workflow_instance_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_instance_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_instance_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.workflow_instance_events TO app_rw;  GRANT SELECT ON app.workflow_instance_events TO analytics_ro;
CREATE TRIGGER workflow_instance_events_immutable BEFORE UPDATE OR DELETE ON app.workflow_instance_events FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R0-DB-053 app.delegations — approval delegation windows [BP] §6.3
CREATE TABLE app.delegations (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  delegator_user_id uuid NOT NULL, delegate_user_id uuid NOT NULL,
  definition_keys text[],                       -- NULL = all workflows
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, delegator_user_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, delegate_user_id)  REFERENCES app.user_accounts (tenant_id, id),
  CHECK (delegator_user_id <> delegate_user_id), CHECK (ends_at > starts_at)
);
CREATE INDEX delegations_active_idx ON app.delegations (tenant_id, delegator_user_id, starts_at, ends_at) WHERE status = 'ACTIVE';
ALTER TABLE app.delegations ENABLE ROW LEVEL SECURITY; ALTER TABLE app.delegations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.delegations USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.delegations TO app_rw;
```

Migration order note: `app.roles` (DB-028) is created before `app.scim_group_mappings` (DB-011); the DDL above is grouped by module, the migration files are ordered by dependency (§6.4).

### 6.2.5 Per-table applicability matrix

Legend: **T** = `tenant_id`, **V** = `version`, **SD** = soft delete, **ED** = effective dating, **R** = retention, **E** = encryption, **P** = partitioning. "N/A — global" means the table has no tenant rows.

| Table | T | V | SD | ED | R (record type) | E | P |
|---|---|---|---|---|---|---|---|
| control.tenants | N/A — is the tenant registry (PK = tenant id) | Applicable — `status_version` fences transitions | N/A — PURGED is a status; row kept for audit | N/A — status history in DB-003 | `platform_security_audit` (C) | N/A — Class C business data | N/A — low volume |
| control.tenant_routing | Applicable — PK | Applicable — `version` | N/A | N/A | C, tenant life | N/A | N/A |
| control.tenant_status_history | Applicable | N/A — append-only | N/A | N/A — event log | C 7 y seed | N/A | N/A — low volume |
| control.approval_requests | Applicable — target | Applicable | N/A — terminal states | N/A | C 7 y seed | N/A | N/A |
| control.capability_matrix | N/A — global | Applicable — `matrix_version` | N/A | N/A — versioned seed | until replaced | N/A | N/A |
| control.platform_audit_events | Applicable — optional target | N/A — chain | N/A | N/A | `platform_security_audit` C 7 y seed | N/A — no A/B payloads [BP] §1.9 | N/A in R0 — volume low; revisit at 10 M rows |
| control.platform_audit_head | N/A — singleton | N/A | N/A | N/A | N/A | N/A | N/A |
| control.platform_operators | N/A — platform | Applicable | N/A — DISABLED | N/A | C | N/A | N/A |
| control.webhook_mappings | Applicable | N/A — insert/revoke | N/A — REVOKED | N/A | C | N/A | N/A |
| control.credential_mappings | Applicable | N/A | N/A — REVOKED | N/A — `expires_at` | C | Applicable — SHA-256 of 256-bit secret; plaintext never stored | N/A |
| control.tenant_entitlements / tenant_quotas | Applicable | Applicable | N/A | N/A — `valid_until` only | C 8 y seed (billing evidence) | N/A | N/A |
| control.feature_flags / overrides | N/A / Applicable (TENANT scope ref) | Applicable / N/A | N/A — DELETE of override = revert | N/A | until replaced | N/A | N/A |
| control.storage_providers | N/A — global | N/A | N/A — DISABLED | N/A | until replaced | N/A — `credentials_ref` only | N/A |
| control.tenant_storage_configs | Applicable — PK | Applicable | N/A | N/A — `active_since` | C | N/A | N/A |
| control.tenant_keys | Applicable | N/A — versioned by `key_version` | N/A — status | N/A | C, until DESTROYED + audit | Applicable — wrapped material under class KEK | N/A |
| control.provisioning_jobs | Applicable — PK | N/A | N/A | N/A | C | Applicable — `admin_email_enc` Class C key, cleared at COMPLETE | N/A |
| control.outbox_events | Applicable — subject | N/A | N/A — cleanup delete after 7 d | N/A | 7 days [ASSUMPTION] | N/A — Class C payloads | N/A |
| ref.* (11 tables) | N/A — global | N/A — versioned by seed migration | N/A | N/A except `notification_templates.version` | until replaced | N/A | N/A |
| app.persons | Applicable | Applicable | N/A — MINIMISED status (R2b erasure) | N/A | `profile_contact` A | Applicable — `display_name_enc` KEK-A | N/A |
| app.person_pii | Applicable | Applicable | N/A — row deleted on erasure of Class A (R2b) | N/A | per field: A `profile_contact` / `identity_kyc`; B identifiers (R1) | Applicable — ESDK class KEK + blind index + last4 | N/A |
| app.user_accounts | Applicable | Applicable | N/A — DEACTIVATED | N/A | `profile_contact` A | Applicable — email via blind index only (plaintext in `person_pii`) | N/A |
| app.scim_group_mappings | Applicable | Applicable | N/A — hard delete (config) | N/A | C | N/A | N/A |
| app.roles / role_permissions | Applicable | Applicable / N/A | N/A — ARCHIVED / delete row | N/A | C | N/A | N/A |
| app.role_assignments | Applicable | Applicable | N/A — end-dated | Applicable — `daterange` exclusion prevents overlap | C | N/A | N/A |
| app.legal_entities / org_units / locations / cost_centres | Applicable | Applicable | N/A — closed via `effective_to` | Applicable — existence period; hierarchy in DB-033 | C (location address A) | N/A except `locations.address_enc` KEK-A | N/A |
| app.org_unit_parents | Applicable | N/A — edges replaced by new period | N/A | Applicable — exclusion constraint | C | N/A | N/A |
| app.config_values | Applicable | Applicable | N/A — end-dated | Applicable — exclusion constraint | C | N/A — config must not hold PII (validated by namespace schema) | N/A |
| app.custom_field_definitions | Applicable | Applicable — `version` = definition version (row per version) | N/A — RETIRED | N/A | C | N/A | N/A |
| app.quota_usage | Applicable | N/A — counter | N/A | N/A | C | N/A | N/A |
| app.outbox_events | Applicable | N/A | N/A — cleanup after 7 d | N/A | 7 days [ASSUMPTION] | N/A — payload rule: IDs and Class C only | N/A — cleanup keeps it small |
| app.inbox_events | Applicable | N/A | N/A | N/A | 30 days [ASSUMPTION] | N/A | N/A |
| app.idempotency_keys | Applicable | N/A — state lease | N/A | N/A | 24 h [BP] §11.1 | Applicable — response body KEK-A | N/A |
| app.audit_pending | Applicable | N/A | N/A — deleted when chained | N/A | until chained (seconds) | Applicable — `client_ip_enc` KEK-B | N/A |
| app.audit_events | Applicable | N/A — immutable | N/A | N/A | `tenant_audit_chain` B 8 y seed | Applicable — `client_ip_enc` KEK-B; hashes keyed | Applicable — RANGE(`at`) monthly [BP] §11.6 |
| app.audit_chain_heads | Applicable — PK | N/A — locked row | N/A | N/A | B | N/A | N/A |
| app.audit_exports | Applicable | N/A — immutable | N/A | N/A | B | N/A — object encrypted KEK-B | N/A |
| app.storage_objects | Applicable | Applicable | Applicable — `status=DELETED`, `deleted_at`; legal hold blocks | N/A | per purpose `retention_record_type` | Applicable — objects A/B ESDK; metadata C | N/A |
| app.notification_* | Applicable | Applicable (configs) / N/A (log) | N/A | N/A | `notification_log` 90 d [ASSUMPTION, OPEN-R0-06] | Applicable — variables, reply-to, push endpoints KEK-A | N/A |
| app.workflow_definitions / versions | Applicable | Applicable | N/A — RETIRED | N/A — versions | `workflow_history` B 8 y seed | N/A | N/A |
| app.workflow_instances / tasks / timers / instance_events | Applicable | Applicable (instances, tasks) | N/A | N/A | `workflow_history` B 8 y seed | N/A — context holds IDs and Class C facts only | N/A in R0 (revisit with R1 volume; candidate for monthly partitioning of `instance_events`) |
| app.delegations | Applicable | Applicable | N/A — REVOKED | Applicable — `starts_at/ends_at` window | C | N/A | N/A |

### 6.2.6 Index rationale (key indexes)

| Index | Access pattern | Predicate | Columns/order | Selectivity |
|---|---|---|---|---|
| `outbox_pending_idx` | Relay finds head unpublished row per aggregate | `published_at IS NULL AND dead_at IS NULL` | tenant, aggregate_type, aggregate_id, seq | Partial; only in-flight rows (small) |
| `audit_pending_order_idx` | Chainer reads oldest pending | none | tenant, staged_at, id | Small queue |
| `audit_events_resource_idx` | "History of resource X" | tenant + resource | tenant, resource_type, resource_id, at | High |
| `person_pii_bidx_idx` | Exact-match lookup by blind index (e.g. login email, PAN in R1) | `value_bidx IS NOT NULL` | tenant, field_key, value_bidx | Unique-ish |
| `workflow_tasks_assignee_idx` | "My open tasks by due date" (inbox source) | `status='OPEN'` | tenant, assignee, status, due_at | High |
| `workflow_timers_due_idx` | Sweeper: due timers | `status='SCHEDULED'` | tenant, due_at | Partial |
| `notifications_dispatch_idx` | Dispatcher retry scan | QUEUED/RETRY_WAIT | tenant, status, next_attempt_at | Partial |
| `config_values_lookup_idx` | Resolve value for (namespace,key,scope) as of date | — | tenant, ns, key, scope_type, scope_id, effective_from DESC | High |
| `role_assignments_user_idx` | Permission set build for a user | — | tenant, user, effective_from | High |

All composite indexes lead with `tenant_id`; control-plane indexes have no tenant leading requirement (allowlisted schema).

### 6.2.7 DDL object count reconciliation

Counting convention: one physical object per explicit `CREATE` statement in the DDL of §6.2 (template examples excluded). Constraints (PK, UNIQUE, EXCLUDE, FK, CHECK) and the indexes PostgreSQL creates implicitly for PK/UNIQUE/EXCLUDE are not counted separately; GRANT/REVOKE/ALTER statements (incl. P3-PATCH-01) create no objects.

| Category | Count | Notes |
|---|---:|---|
| DB-xxx catalog entries | 65 | `LLD-R0-DB-000` (roles, schemas, extension, functions, policy template) + `LLD-R0-DB-001..064` (one per logical table) |
| Logical tables (DB-001..064) | 64 | control 19, ref 11, app 34 |
| — of which regular tables | 63 | |
| — of which partitioned tables | 1 | `app.audit_events` |
| Partitions in the DDL text | 1 | `app.audit_events_default`; 13 monthly partitions are created by migration 0005 and the partition-maintenance pipeline (§6.4), not listed as DDL |
| Views / materialized views | 0 / 0 | |
| Functions | 3 | `app.current_tenant`, `app.reject_mutation`, `app.workflow_version_freeze` |
| Triggers | 5 | |
| Sequences / enums-types | 0 / 0 | enumerations are `text` + `CHECK` |
| Explicit indexes | 39 | `CREATE [UNIQUE] INDEX` statements |
| Extensions | 1 | `btree_gist` |
| Schemas | 3 | `control`, `app`, `ref` |
| Roles | 5 | `migrator`, `app_rw`, `platform_ro`, `analytics_ro`, `control_rw` |
| RLS policies | 35 | 34 `app` tables + the default partition |
| **Physical DDL objects** | **157** | 64 logical tables + 1 partition + 3 functions + 5 triggers + 39 indexes + 1 extension + 3 schemas + 5 roles + 35 policies |

## 6.3 Tenant Isolation Proof

Fail-closed chain on every path: **(1)** tenant id from a verified source only → **(2)** `TenantTx` sets `app.current_tenant` transaction-locally → **(3)** forced RLS returns zero rows / rejects writes when unset or different → **(4)** composite FKs make cross-tenant references impossible → **(5)** per-tenant keys make foreign ciphertext undecryptable (encryption context mismatch).

| Path | Tenant source [BP] §1.1 | Verification | Unset/invalid behaviour | Proof test |
|---|---|---|---|---|
| HTTP (web/API) | JWT `tid` | Signature (JWKS), `iss`, `aud`, `exp` ≤ 5 min, `tid` UUID, `tid` ↔ `org_id` consistent with `webhook_mappings(provider='idp')`, then TenantGuard status | 401 `AUTH_TOKEN_INVALID`; header/body/query `tenantId` ignored and logged | TEST-015 |
| SCIM | Verified credential mapping (ADR-005) | Bearer secret SHA-256 lookup on `platform_ro`; status ACTIVE; not expired; tenant flag `identity.enterprise_sso` | 401 SCIM error; no tenant context created | TEST-016 |
| Workers (all queues) | Signed job envelope | HMAC (kid), `iat` ≤ 24 h, `payloadHash` match, minted only by `EnqueueService` / relay | Job fails permanently → DLQ + alert `SYSTEM_ENVELOPE_INVALID` | TEST-017 |
| Scheduled jobs | Platform scheduler iterates `control.tenants` (`platform_ro`) and mints one envelope per tenant | as workers | Scheduler never opens TenantTx itself | TEST-018 |
| Outbox relay / audit chainer | Scheduler envelope per tenant (ADR-004) | as workers | as workers | TEST-062 |
| Inbound webhooks (`idp` in R0) | `webhook_mappings` on `platform_ro` after provider signature check | signature first, then mapping | Unknown mapping → 200 + discard + metric (no tenant work) | TEST-019 |
| Events/consumers | Envelope minted by relay carries the outbox row's `tenant_id` | as workers + `event.tenantId == envelope.tenantId` | DLQ | TEST-064 |
| Files | Object row lookup inside TenantTx (`storage_objects` RLS) → key; keys never client-supplied [BP] §3.4.3 | RLS + encryption context `ems:tenant` | 404 `NOT_FOUND_OBJECT` | TEST-050 |
| Imports / exports / reports | Not in R0 scope (R1+); contract: same envelope rule; exports read through TenantTx on replica (`analytics_ro`) | — | — | Gate 1 replica path TEST-014 |
| Search | Not in R0 (PostgreSQL FTS in R1 runs inside TenantTx) | — | — | — |
| AI | Not in R0 (R3/R5; Gate 11) | — | — | — |
| Mobile | Not in R0 (R3); uses HTTP path | — | — | — |
| Platform console | No tenant context; control schema only; tenant data unreachable (no grants, no break-glass in R0) | Platform realm JWT + `platform_operators` | 403 | TEST-007 |
| Replica reads | TenantTx on replica pool (`analytics_ro`), same GUC | RLS enforced (NOBYPASSRLS) | zero rows | TEST-014 |
| Partition children | No grants to `app_rw` on children; RLS also enabled on each child | Gate 1 scans children | permission denied | TEST-013 |

Cache isolation: every Redis key `t:{tenantId}:…` [BP] §5.3; in-process caches are keyed by tenant id; cache reads never fall back to another tenant's key (Section 10).

## 6.4 Migration Strategy

Tooling `[LLD-DECISION]`: plain SQL migration files in `packages/db/migrations/NNNN_<slug>.sql` (canonical), applied by `node-pg-migrate`-style runner pinned in repo, as `migrator`, over a **direct** (non-PgBouncer) connection (CONF-R0-14). Prisma schema is regenerated from the database (`prisma db pull`) and diff-checked in CI; Prisma Migrate is not used.

Rules [BP] §11.6 p46: expand → backfill → switch → contract; every migration backward compatible with the previous app version (N/N-1 rolling deploy); rehearsed on production-shaped anonymised data in `staging`; each migration file declares `-- ems:phase expand|contract`, `-- ems:reversible yes|no` and its rollback file.

R0 migration sequence (vertical-slice order, Section 17):

| # | Migration | Slice | Rollback |
|---|---|---|---|
| 0001 | roles, schemas, extension, `app.current_tenant()`, `reject_mutation()` | S01 | drop objects (empty DB) |
| 0002 | `ref` tables (permissions, roles, sod, modules, quotas, data dictionary, retention, upload purposes, templates, event registry) + seeds | S01 | drop tables |
| 0003 | control tenants, routing, history, capability matrix + seed, operators, approvals, platform audit + head, control outbox | S02 | drop |
| 0004 | idempotency, outbox, inbox | S03 | drop |
| 0005 | audit pending, events (partitioned, 13 monthly partitions + default), heads, exports | S04 | drop |
| 0006 | tenant keys, provisioning jobs | S05 | drop |
| 0007 | entitlements, quotas, flags, overrides, `app.config_values`, `app.quota_usage`, custom field definitions | S06 | drop |
| 0008 | persons, person_pii, user_accounts, credential & webhook mappings | S07 | drop |
| 0009 | roles, role permissions, role assignments, scim group mappings | S08 | drop |
| 0010 | legal entities, org units, parents, locations, cost centres | S09 | drop |
| 0011 | storage providers, tenant storage configs, storage objects | S10 | drop |
| 0012 | notification tables | S11 | drop |
| 0013 | workflow tables, delegations | S12 | drop |

Partition maintenance: a scheduled CI pipeline (`partition-maintenance`, monthly, as `migrator`) creates partitions 12 months ahead with the RLS block; JOB-022 alerts when fewer than 3 future partitions exist or `audit_events_default` has rows. Partitions are never dropped in R0 (retention execution is PA-24, R2b).

Verification per migration: Gate 1 scanner, data-dictionary coverage check, `prisma db pull` diff, migration rehearsal timing on staging (no lock held > `lock_timeout` 3 s: migrations use `CREATE INDEX CONCURRENTLY` once tables have data, `NOT VALID` + `VALIDATE CONSTRAINT` for new FKs/CHECKs on populated tables).

## 6.5 Seed & Reference Data Lifecycle

| Dataset | Classification | Source | Owner | Version | Tenant override | Effective date | Migration / rollback | Audit | Env differences |
|---|---|---|---|---|---|---|---|---|---|
| `control.capability_matrix` | global platform-owned | [BP] §2.2 p20-21 | control-plane | `matrix_version` = 1 | none | release | seed migration 0003; rollback = previous version rows | platform audit on change | none |
| `ref.modules` (16 codes) | global | [BP] §2.4 | config | release tag | none | release | 0002 | — | none |
| `ref.quotas` (6 codes) | global | [BP] §2.4 | config | release | per-tenant limits in `control.tenant_quotas` | release | 0002 | — | none |
| `ref.permissions`, `system_roles`, `sod_rules` | global | this LLD §13.1 | authz | `since_release` | custom roles in `app.roles` (tenant-owned) | release | 0002; additive only after freeze | — | none |
| `ref.retention_policies` | global, counsel-governed | [BP] §9.2 seed values | crypto + Compliance Owner | `reviewed_at` | none [BP] §9.1 | release | 0002; counsel review updates `reviewed_by/at` via migration | migration PR approved by Compliance Owner | none |
| `ref.data_dictionary` | global | each migration | owning module | migration number | none | release | same migration as the column | CI | none |
| `ref.upload_purposes` | global | owning modules | storage | release | none | release | 0002 (+ module migrations) | — | `platform.selftest` purpose only in non-prod |
| `ref.notification_templates` | global, tenant-overridable | notification module | notification | `version` | `app.notification_template_overrides` | release | 0002 | override changes audited | none |
| `ref.event_registry` | global | `packages/contracts/events` (generated) | eventing | `event_version` | none | release | 0002 | CI contract test | none |
| System roles copy in `app.roles` | tenant-owned copy | `ref.system_roles` | authz | release | tenant may not edit `is_system` roles | provisioning | provisioning step PV-04; new system permissions added by data migration per tenant (idempotent) | audit `authz.role.seeded` | none |
| Storage providers | environment-specific | Terraform outputs | storage | — | none | deploy | seeded by deployment job, not migration | platform audit | endpoints/buckets/credential refs per env (never hard-coded) |
| Feature flags | environment-specific | flag registry in code | config | — | `feature_flag_overrides` | deploy | registry sync on deploy | platform audit | per env defaults |

Capability matrix seed (`matrix_version = 1`) [BP] §2.2; TRIAL uses the ACTIVE column [BP]; PROVISIONED, ARCHIVED, PURGED have no rows and therefore deny (CONF-R0-17):

| capability | ACTIVE, TRIAL | PAST_DUE | RESTRICTED | SECURITY_LOCK | OFFBOARDING |
|---|---|---|---|---|---|
| SIGN_IN_READ | ALLOW | ALLOW | ALLOW | DENY | ADMINS_ONLY |
| WRITE | ALLOW | ALLOW | DENY | DENY | DENY |
| PAYSLIP_DOWNLOAD | ALLOW | ALLOW | ALLOW | DENY | ALLOW |
| DATA_EXPORT | ALLOW | ALLOW | ALLOW | DENY | ALLOW |
| PAYROLL_START | ALLOW | ALLOW | DENY | DENY | DENY |
| PAYOUT_INFLIGHT | CONTINUE | CONTINUE | COMPLETES_OR_PARKS | PARKS | COMPLETES |
| STATUTORY_DOWNLOAD | ALLOW | ALLOW | ALLOW | DENY | ALLOW |
| OFFLINE_PUNCH_INGEST | ALLOW | ALLOW | QUARANTINE | QUARANTINE | DENY |
| BOT_WEBHOOK_INBOUND | ALLOW | ALLOW | CANNED_200 | CANNED_200 | CANNED_200 |
| OUTBOUND_NOTIFY_NONCRITICAL | ALLOW | ALLOW | BILLING_SECURITY_ONLY | DENY | OFFBOARDING_ONLY |

Note [DERIVED]: in RESTRICTED, inbound *billing and security* webhooks (payment received, IdP security events) must still be processed so that TL-04/TL-06 can restore ACTIVE; `CANNED_200` applies to bot/conversational inbound. The webhook adapter therefore classifies provider events as `BILLING_SECURITY` (processed) or `CONVERSATIONAL` (canned). In SECURITY_LOCK, IdP security events are still processed.

Retention seeds (`ref.retention_policies`, all `reviewed_by = NULL`, OPEN-R0-06) [BP] §9.2: `profile_contact` A EMPLOYMENT_DURATION; `identity_kyc` A PURPOSE_SERVED; `personal_documents` A EMPLOYMENT_DURATION; `medical_bgv` A PURPOSE_SERVED; `biometric` A exit + 90 days; `attendance_punches` A 3 years AFTER_EVENT; `derived_attendance_leave` B 8 years AFTER_FY_END; `payroll` B 8 years AFTER_FY_END; `statutory_returns` B 8 years AFTER_FY_END; `loans` B 8 years AFTER_CLOSURE; `fnf` B 8 years; `tax_declarations` B 8 years AFTER_FY_END; `expenses` B 8 years; `payout_attempts` B 8 years; `tenant_audit_chain` B 8 years; `workflow_history` B 8 years; `operational_tickets` A 3 years AFTER_CLOSURE; `billing` C 8 years; `usage_metering` C 8 years; `platform_security_audit` C 7 years; `public_assets` PUBLIC UNTIL_REPLACED. `[ASSUMPTION]` additions not in §9.2: `notification_log` A 90 days ROLLING; `idempotency` A 24 h [BP §11.1]; `outbox_inbox` C 30 days ROLLING.

## 6.6 Configuration Hierarchy

`[LLD-DECISION — PROVISIONAL]` (master prompt §6.6). **Blueprint relationship: BLUEPRINT SILENT** — §3.1 defines only customization Tiers 1–3 (Tier 1 versioned, effective-dated tenant configuration; Tier 2 bounded no-code engine; Tier 3 strategy plugins); it defines neither L0–L5 nor a scope-precedence order. Not frozen until the Architecture Owner approves it.

Two separate concepts are defined below and must not be merged: **(1) the configuration layer model L0–L5** (which kind of artifact a setting lives in), and **(2) the value-resolution precedence** for a `(namespace, key)` setting, which walks the organizational scopes inside L2 and then falls back to L1 and L0. L3–L5 hold other artifact types (custom fields, workflow versions, plugins) and are not part of value resolution.

| Level | Source | Storage | Who writes | Example |
|---|---|---|---|---|
| L0 Code defaults | Typed Zod schema per namespace in `packages/contracts/config` | code | engineers (PR) | `workflow.default_sla_hours = 48` |
| L1 Plan / entitlement | `control.tenant_entitlements`, `tenant_quotas`, `feature_flag_overrides(scope=PLAN_TIER\|TENANT)`, `control.tenants.plan_tier` | control | Super-Admin console, billing (R1) | `identity.enterprise_sso = true` |
| L2 Tenant / entity / location / org unit / user | `app.config_values` (scope_type) | app | Tenant admin (`config.value.write`) | `locale.default = hi` for a location |
| L3 Custom fields / picklists / labels | `app.custom_field_definitions` | app | Tenant admin (`config.custom_field.write`) | `employees.blood_group` |
| L4 Workflow / rule templates | `app.workflow_versions` | app | Workflow designer | leave approval graph |
| L5 Extensions | Strategy plugins (R2b, PA-18) | — | — | not in R0 |

**Precedence:** resolve `(namespace, key)` as of a date: USER → ORG_UNIT (nearest ancestor first, using `org_unit_parents` as of date) → LOCATION → LEGAL_ENTITY → TENANT → L1 → L0. L1 acts as a **ceiling** where a key is entitlement-bound: a lower level can never enable a capability the plan does not grant (`ConfigFacade` intersects with entitlements).

**Typed schemas:** each namespace registers `{ key, schema (Zod), allowedScopes[], entitlement?, piiAllowed: false }`. Writes validate against the schema for `schema_version`; values containing PII are rejected (`piiAllowed` is always false in R0).

**Scope validation:** `scope_id` must reference an existing, effective unit of the declared type in the same tenant (checked in the TenantTx).

**Audit:** every write → `config.value.write` audit with before/after keyed hashes; EVT-013 `config.value.changed.v1` invalidates caches.

**Feature flags:** operational flags (`control.feature_flags`) are evaluated L0 → GLOBAL → PLAN_TIER → TENANT override; they gate rollout, not commercial entitlement. Release flags carry `expires_at`; CI warns when expired flags remain in code.

**Entitlement evaluation:** `@RequireFeature` → bitmap; quotas → `QuotaService` (Section 5.4.8).

**Cache invalidation:** resolved config per `(tenant, namespace)` cached in process ≤ 30 s and in `redis-cache` key `t:{tid}:cfg:{namespace}:v{cfgver}`; EVT-013 bumps `t:{tid}:cfgver` in `redis-control`.

**Downgrade behaviour:** when an entitlement is removed, values that depend on it stay stored but resolve to L0 defaults (no deletion; re-enable restores them). Custom fields are not deleted on downgrade.

**Custom fields** [BP] §3.3: max 50 ACTIVE definitions per entity, enforced in the TenantTx under `pg_advisory_xact_lock(hashtext(tenant_id::text || ':cf:' || entity))`; `pii_class` fields use Law 9 encryption (stored in the owning table's JSONB as an ESDK ciphertext string, base64) and can never be `reportable`; publishing (DRAFT → ACTIVE) creates a new `version` row; EVT-021 lets R1 build `custom_field_values` projections for `reportable` fields (b-tree indexes, never querying JSONB) [BP]. No default GIN index; a `jsonb_path_ops` GIN index is allowed only on the R1 directory search table [BP].

**Safe querying:** custom-field filters in R1 read `custom_field_values` only; the JSONB column is never filtered or sorted by user input.

---

# 7. API Design, Versioning & Errors

Standards [BP-CONSTRAINT] §11.1 p45: `/api/v1/` URL major version; RFC 9457 `application/problem+json`; cursor/keyset pagination only (`?cursor=&limit=`, max 200, default 50); every non-GET command accepts `Idempotency-Key` (stored 24 h, replayed); resources expose `ETag`, updates require `If-Match`, mismatch → 412; money is `MoneyString`; timestamps ISO-8601 with offset; IDs UUIDv7; OpenAPI 3.1 generated from Zod in `packages/contracts` is the source of truth. Partial updates use JSON Merge Patch (RFC 7396, `application/merge-patch+json`).

**Protocol-boundary exception (CONF-R0-20, ERRATA-R0-04):** generic EMS APIs use cursor pagination as above. SCIM protocol endpoints (`/scim/v2/*`, API-009..011) follow RFC 7644 instead: list requests take `startIndex` (1-based) and `count`; responses are `ListResponse` with `totalResults`, `itemsPerPage`, `startIndex` and `Resources`; errors use the SCIM error schema (`urn:ietf:params:scim:api:messages:2.0:Error`, RFC 7644 §3.12) rather than RFC 9457. EMS cursor semantics are not applied to SCIM.

## 7.1 Complete API Catalog

Legend — **AuthN:** `JWT` tenant-realm access token; `PJWT` platform-realm token with `amr∋mfa`; `SCIM` SCIM bearer credential; `SIG` provider signature; `CK` refresh cookie + CSRF header; `—` none. **Tenant:** `tid` (JWT claim), `cred` (credential mapping), `map` (webhook mapping), `none`. **Ent.:** `—` no module code (platform API). **Idem:** `IK` Idempotency-Key required; `nat` naturally idempotent (PUT/DELETE by id); `—` GET. **Page:** `C` cursor. **ETag:** `R` returned, `IM` If-Match required. **RL:** `U+T` per-user + per-tenant tier [BP] §11.2; `AUTH` per-IP auth tier; `BULK` concurrent bulk tier; `WH` webhook tier; `SCIM` = `T` tier. **Audit:** `W` write audit; `SR` sensitive read audit when unmasked; `—`. **Obs:** every route emits `http.server.duration{route,status,tenant_tier}` span + metric; extra metrics listed.

| ID | Method | Route | Purpose | AuthN | AuthZ (permission) | Tenant | Ent. | Request | Response | Validation | Idem | Page | Filter/Sort | ETag | RL | Audit | Events | Obs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R0-API-001 | POST | /api/v1/auth/session | Exchange OIDC code (PKCE) | — | public | from token after exchange | — | `{code, codeVerifier, redirectUri}` | `{accessToken, expiresIn, user: MeDto}` + `__Host-ems_rt`, `__Host-ems_csrf` cookies | redirectUri allowlist; token claims (§5.4.2) | — (one-time code) | — | — | — | AUTH | W `identity.session.create` | EVT-006 on first login | `auth.login.result` |
| LLD-R0-API-002 | POST | /api/v1/auth/refresh | Rotate refresh, new access token | CK | session owner | tid | — | `{}` | `{accessToken, expiresIn}` | CSRF double-submit; status ACTIVE | — | — | — | — | AUTH | — | — | `auth.refresh.result` |
| LLD-R0-API-003 | POST | /api/v1/auth/logout | Revoke refresh token | CK | session owner | tid | — | `{}` | 204 | — | nat | — | — | — | AUTH | W | — | — |
| LLD-R0-API-004 | GET | /api/v1/me | Principal, tenant status, effective permissions, capability state | JWT | authenticated | tid | — | — | `MeDto {user, person (masked), tenant {id, status, capabilities}, permissions[], entitlements[]}` | — | — | — | — | R | U+T | — | — | — |
| LLD-R0-API-005 | GET | /api/v1/users | List users | JWT | `identity.user.read` (scope) | tid | — | `?status&cursor&limit` | `Page<UserDto>` (email masked unless `data.class_a.read`) | status enum | — | C | status; sort `id` | — | U+T | SR if unmasked | — | — |
| LLD-R0-API-006 | POST | /api/v1/users/invitations | Invite user | JWT | `identity.user.invite` | tid | — | `{email, displayName, locale, roleAssignments[]}` | 201 `UserDto` | email RFC 5322; roles exist; scopes valid | IK | — | — | R | U+T | W | EVT-005 | `identity.invite.count` |
| LLD-R0-API-007 | GET | /api/v1/users/{id} | User detail | JWT | `identity.user.read` | tid | — | — | `UserDto` | uuid | — | — | — | R | U+T | SR | — | — |
| LLD-R0-API-008 | PATCH | /api/v1/users/{id} | Suspend / reactivate / deactivate / locale | JWT | `identity.user.manage` (step-up for DEACTIVATED) | tid | — | merge-patch `{status?, locale?}` | `UserDto` | transitions §5.2.8; cannot deactivate last TENANT_ADMIN | IK | — | — | IM | U+T | W | EVT-007 | — |
| LLD-R0-API-009 | GET, POST | /scim/v2/Users | SCIM list/filter, create | SCIM | credential | cred | flag `identity.enterprise_sso` | SCIM User (RFC 7643) | SCIM ListResponse / User | SCIM schema; `filter=userName eq` only | POST: `externalId` dedupe | SCIM `startIndex` (1-based) + `count` (default 50; EMS implementation limit 200); response `totalResults`, `itemsPerPage`, `startIndex`, `Resources` (RFC 7644 §3.4.2.4) | `userName`, `externalId` | R (`meta.version`) | T | W | EVT-005/006 | `scim.request.count` |
| LLD-R0-API-010 | GET, PUT, PATCH, DELETE | /scim/v2/Users/{id} | SCIM read/replace/patch/deactivate | SCIM | credential | cred | flag | SCIM PatchOp | User / 204 | PatchOp ops add/replace/remove on supported attrs | nat | — | — | IM (`If-Match` honoured) | T | W | EVT-007 | — |
| LLD-R0-API-011 | GET, POST, PATCH, DELETE | /scim/v2/Groups[/{id}] | Group ↔ role mapping membership | SCIM | credential | cred | flag | SCIM Group | Group | group must map to role via `scim_group_mappings` | nat | as 009 | `displayName` | R | T | W | EVT-008 | — |
| LLD-R0-API-012 | POST, DELETE | /api/v1/identity/scim-tokens[/{id}] | Issue (secret shown once) / revoke SCIM token | JWT | `identity.scim.manage` (step-up) | tid | flag | `{name, expiresAt?}` | `{id, prefix, secret}` once | expiresAt ≤ 1 y | IK / nat | — | — | — | U+T | W | — | — |
| LLD-R0-API-013 | PUT | /api/v1/identity/sso | SAML federation + MFA policy | JWT | `identity.sso.manage` (step-up) | tid | flag | `{samlMetadataUrl?, samlMetadataXml?, enforceSso, mfaRequired}` | `SsoConfigDto` | URL https + egress allowlist (SSRF) | nat | — | — | IM | U+T | W | — | — |
| LLD-R0-API-014 | GET | /api/v1/authz/permissions | Permission catalog | JWT | `authz.role.read` | tid | — | — | `PermissionDto[]` | — | — | — | `module` | — | U+T | — | — | — |
| LLD-R0-API-015 | GET, POST | /api/v1/authz/roles | List / create custom role | JWT | read `authz.role.read`; create `authz.role.write` | tid | — | `{code, name, permissions[]}` | `RoleDto` | permissions exist; SoD rules | IK (POST) | C | status | R | U+T | W | — | — |
| LLD-R0-API-016 | GET, PATCH, DELETE | /api/v1/authz/roles/{id} | Read / edit / archive custom role | JWT | `authz.role.write` | tid | — | merge-patch `{name?, permissions?}` | `RoleDto` | system roles immutable; archive blocked while assigned | IK / nat | — | — | IM | U+T | W | EVT-008 | — |
| LLD-R0-API-017 | GET | /api/v1/authz/role-assignments | List assignments | JWT | `authz.assignment.read` | tid | — | `?userId&roleId&activeOn&cursor` | `Page<AssignmentDto>` | — | — | C | user, role, activeOn | — | U+T | — | — | — |
| LLD-R0-API-018 | POST | /api/v1/authz/role-assignments | Grant role in scope | JWT | `authz.assignment.write` in target scope (step-up for TENANT_ADMIN) | tid | — | `{userId, roleId, scopeType, scopeId?, effectiveFrom, effectiveTo?}` | 201 `AssignmentDto` | no self-grant; scope exists; permission `assignable_scopes`; SoD | IK | — | — | R | U+T | W | EVT-008 | `authz.cache.invalidate` |
| LLD-R0-API-019 | POST | /api/v1/authz/role-assignments/{id}/end | End-date assignment | JWT | `authz.assignment.write` | tid | — | `{effectiveTo}` | `AssignmentDto` | ≥ effectiveFrom; cannot remove last TENANT_ADMIN | IK | — | — | IM | U+T | W | EVT-008 | — |
| LLD-R0-API-020 | GET, POST | /api/v1/org/legal-entities | List / create | JWT | `org.entity.read` / `org.entity.write` | tid | — | `LegalEntityCreate` | `LegalEntityDto` | PAN/GSTIN regex; code unique | IK | C | status, code | R | U+T | W | EVT-009 | — |
| LLD-R0-API-021 | GET, PATCH | /api/v1/org/legal-entities/{id} | Read / update | JWT | read / write | tid | — | merge-patch | `LegalEntityDto` | custom fields per registry | IK | — | — | IM | U+T | W | EVT-009 | — |
| LLD-R0-API-022 | GET, POST | /api/v1/org/units | List / create unit | JWT | `org.unit.read` / `org.unit.write` (scope) | tid | — | `{legalEntityId, kind, code, name, parentId?, effectiveFrom}` | `OrgUnitDto` | parent kind rule; no cycle | IK | C | kind, legalEntityId, asOf | R | U+T | W | EVT-010 | — |
| LLD-R0-API-023 | GET, PATCH | /api/v1/org/units/{id} | Read / rename / close (`effectiveTo`) | JWT | read / write | tid | — | merge-patch | `OrgUnitDto` | close blocked with open children | IK | — | — | IM | U+T | W | EVT-010 | — |
| LLD-R0-API-024 | POST | /api/v1/org/units/{id}/moves | Effective-dated re-parent | JWT | `org.unit.write` on source and target | tid | — | `{newParentId, effectiveFrom}` | `OrgUnitDto` | no cycle as of date; not before unit start | IK | — | — | IM | U+T | W | EVT-010 | — |
| LLD-R0-API-025 | GET | /api/v1/org/units/tree | Hierarchy as of date | JWT | `org.unit.read` | tid | — | `?asOf&rootId&depth≤10` | `OrgTreeNode[]` | — | — | C (per level) | asOf | — | U+T | — | — | `org.tree.nodes` |
| LLD-R0-API-026 | GET, POST | /api/v1/org/locations | List / create | JWT | `org.location.read` / `.write` | tid | — | `{legalEntityId, code, name, timeZone, stateCode, address?}` | `LocationDto` | IANA tz; address encrypted | IK | C | legalEntityId | R | U+T | W | EVT-011 | — |
| LLD-R0-API-027 | GET, PATCH | /api/v1/org/locations/{id} | Read / update | JWT | read / write | tid | — | merge-patch | `LocationDto` (address masked w/o class A) | — | IK | — | — | IM | U+T | W / SR | EVT-011 | — |
| LLD-R0-API-028 | GET, POST, PATCH | /api/v1/org/cost-centres[/{id}] | Cost centres | JWT | `org.cost_centre.read` / `.write` | tid | — | `{legalEntityId, code, name, effectiveFrom}` | `CostCentreDto` | code unique | IK | C | legalEntityId | R/IM | U+T | W | EVT-012 | — |
| LLD-R0-API-029 | GET | /api/v1/entitlements | Tenant's modules and quota usage | JWT | `config.entitlement.read` | tid | — | — | `{modules[], quotas[{code, limit, used, pct}]}` | — | — | — | — | — | U+T | — | — | — |
| LLD-R0-API-030 | GET | /api/v1/config/{namespace} | Resolved config for a scope | JWT | `config.value.read` | tid | per namespace | `?scopeType&scopeId&asOf` | `{namespace, values{key: {value, source: L0..L4}}}` | namespace registered | — | — | — | R | U+T | — | — | `config.resolve.ms` |
| LLD-R0-API-031 | PUT | /api/v1/config/{namespace}/{key} | Set scoped value | JWT | `config.value.write` | tid | per namespace | `{scopeType, scopeId?, value, effectiveFrom}` | `ConfigValueDto` | Zod schema; scope allowed; no PII | nat + IK | — | — | IM | U+T | W | EVT-013 | — |
| LLD-R0-API-032 | GET, POST, PATCH, POST | /api/v1/config/custom-fields[/{id}][/{id}/publish\|retire] | Custom-field registry | JWT | `config.custom_field.write` | tid | — | `CustomFieldDefinitionCreate` | `CustomFieldDefinitionDto` | ≤ 50 active/entity; pii⇒!reportable; regex RE2 | IK | C | entity, status | R/IM | U+T | W | EVT-021 (publish) | — |
| LLD-R0-API-033 | GET, POST | /api/v1/workflow/definitions | List / create definition | JWT | `workflow.definition.read` / `.write` | tid | `NOCODE_WORKFLOWS` for tenant-authored create | `{key, name, subjectType}` | `WorkflowDefinitionDto` | key prefix = owner module or `custom.` | IK | C | ownerModule | R | U+T | W | — | — |
| LLD-R0-API-034 | POST | /api/v1/workflow/definitions/{id}/versions | Create draft (copy of latest or empty) | JWT | `workflow.definition.write` | tid | as 033 | `{copyFromVersionId?}` | `WorkflowVersionDto` | — | IK | — | — | R | U+T | W | — | — |
| LLD-R0-API-035 | PUT | /api/v1/workflow/versions/{id} | Replace draft graph | JWT | `workflow.definition.write` | tid | as 033 | `WorkflowGraph` (§7.2) | `WorkflowVersionDto` | DRAFT only; size ≤ 256 KiB; schema | nat | — | — | IM | U+T | W | — | — |
| LLD-R0-API-036 | POST | /api/v1/workflow/versions/{id}/validate | Publish-time validation without publishing | JWT | `workflow.definition.write` | tid | — | `{}` | `ValidationReport` | §11.1 rules | — | — | — | — | U+T | — | — | `workflow.validate.ms` |
| LLD-R0-API-037 | POST | /api/v1/workflow/versions/{id}/publish \| /retire | Publish (retires previous) / retire | JWT | `workflow.definition.publish` (step-up) | tid | `NOCODE_WORKFLOWS` if tenant-authored | `{}` | `WorkflowVersionDto` | validation passes; hash stored | IK | — | — | IM | U+T | W | — | — |
| LLD-R0-API-038 | POST | /api/v1/workflow/versions/{id}/simulate | Dry-run simulator [BP] §3.3 | JWT | `workflow.definition.write` | tid | — | `{context, decisions[]}` (synthetic) | `SimulationTrace` | no DB writes; max 200 steps | — | — | — | — | BULK | — | — | `workflow.simulate.ms` |
| LLD-R0-API-039 | GET, POST, POST | /api/v1/workflow/instances/{id}[/cancel\|/retry] | Instance + timeline; cancel; retry | JWT | read: subject read permission via owning module facade or `workflow.instance.read`; cancel `workflow.instance.cancel`; retry `workflow.instance.retry` | tid | — | `{reason}` | `WorkflowInstanceDto` (+ `events[]`) | state machine §5.2.5 | IK | C (events) | — | R/IM | U+T | W | EVT-018 | — |
| LLD-R0-API-040 | GET | /api/v1/workflow/tasks | My open tasks / queue tasks | JWT | self; queue tasks need `workflow.queue.read` | tid | — | `?assignee=me\|queue:HR&status&cursor` | `Page<WorkflowTaskDto>` | — | — | C | due_at asc | — | U+T | — | — | — |
| LLD-R0-API-041 | POST | /api/v1/workflow/tasks/{id}/decisions | Approve / reject | JWT | assignee, active delegate, or queue member; SoD requester≠approver; step-up if node flag | tid | — | `{decision, comment?}` | `WorkflowTaskDto` | task OPEN; version | IK | — | — | IM | U+T | W | EVT-016 | `workflow.decision.ms` |
| LLD-R0-API-042 | GET, PUT, POST | /api/v1/notifications/templates[/{key}/overrides/{channel}/{locale}][/preview] | Templates: list effective, override, preview | JWT | `notification.template.read` / `.write` | tid | — | `{subject?, body}` | `TemplateDto` / rendered preview | Mustache only, declared variables only, body ≤ 20 000 | nat | C | key, channel | R/IM | U+T | W | — | — |
| LLD-R0-API-043 | GET, PUT, POST, DELETE | /api/v1/notifications/channel-config, /api/v1/notifications/push-subscriptions[/{id}] | Channel enablement; Web Push subscribe/unsubscribe | JWT | config: `notification.channel.write`; push: self | tid | — | `{channel, enabled, senderName, replyTo}` / PushSubscription JSON | DTO | https endpoint; allowlisted push services | nat / IK | — | — | IM | U+T | W | — | — |
| LLD-R0-API-044 | GET | /api/v1/notifications | Delivery log (admin) / in-app feed (self) | JWT | admin `notification.log.read`; feed self | tid | — | `?recipient=me&channel&status&cursor` | `Page<NotificationDto>` (variables never returned to admin; feed renders own) | — | — | C | status, channel; sort created_at desc | — | U+T | — | — | — |
| LLD-R0-API-045 | GET | /api/v1/audit/events | Tenant audit search | JWT | `audit.event.read` (step-up) | tid | — | `?resourceType&resourceId&actorId&from&to&cursor` | `Page<AuditEventDto>` (hashes hex; IP masked unless `audit.event.read_ip`) | range ≤ 92 days | — | C (`seq`) | resource, actor, time | — | U+T | SR (`audit.event.read` itself audited) | — | — |
| LLD-R0-API-046 | POST, GET | /api/v1/audit/verifications[/{id}] | Chain verification job | JWT | `audit.event.verify` | tid | — | `{fromSeq, toSeq}` | 202 `{id}` / `VerificationResult` | toSeq-fromSeq ≤ 1 000 000 | IK | — | — | — | BULK | W | — | `audit.verify.rows` |
| LLD-R0-API-047 | POST | /api/v1/files/uploads | Initiate upload | JWT | purpose `required_permission` | tid | owning module code if purpose belongs to a paid pack | `{purpose, fileName, contentType, size, sha256}` | `{objectId, upload: {method, url, headers, expiresAt}}` | purpose rules; quota `storage_gb` | IK | — | — | — | U+T | W | — | `storage.initiate.count` |
| LLD-R0-API-048 | PUT | /api/v1/files/uploads/{objectId}/content | Streaming encrypted upload (Class A/B) | JWT | creator | tid | — | binary body, `Content-Length`, `Content-Type` | 204 | length = declared; ≤ purpose max; stream encrypt → quarantine | nat (overwrites quarantine before complete) | — | — | — | BULK | — | — | `storage.upload.bytes` |
| LLD-R0-API-049 | POST | /api/v1/files/uploads/{objectId}/complete | UploadCompleted callback | JWT | creator | tid | — | `{}` | `FileDto {status: QUARANTINED}` | provider head size match | nat | — | — | R | U+T | W | EVT-019 | — |
| LLD-R0-API-050 | GET | /api/v1/files/{objectId} | Metadata | JWT | owning module read permission (via `StorageFacade.authorize`) | tid | — | — | `FileDto` | — | — | — | — | R | U+T | — | — | — |
| LLD-R0-API-051 | GET | /api/v1/files/{objectId}/content | Download | JWT | as 050; class A/B also `data.class_x.read` or owner-self | tid | — | `Range` optional | A/B: streamed decrypt `Cache-Control: private, no-store`; PUBLIC: 302 to presigned GET ≤ 5 min | status PROMOTED only | — | — | — | — | U+T | SR (A/B) | — | `storage.download.bytes` |
| LLD-R0-API-052 | DELETE | /api/v1/files/{objectId} | Delete (soft) | JWT | owner module permission `storage.object.delete` | tid | — | — | 204 | no legal hold | nat | — | — | IM | U+T | W | — | — |
| LLD-R0-API-053 | GET, POST, DELETE | /api/v1/workflow/delegations[/{id}] | Delegation windows | JWT | self (delegator); admin `workflow.delegation.manage` | tid | — | `{delegateUserId, startsAt, endsAt, definitionKeys?}` | `DelegationDto` | delegate active; window ≤ 90 days `[ASSUMPTION]` | IK / nat | C | active | R | U+T | W | — | — |
| LLD-R0-API-054 | GET | /healthz, /readyz | Liveness / readiness (DB, Redis, KMS reachability) | — | network-restricted | none | — | — | 200/503 | — | — | — | — | — | — | — | — | — |
| LLD-R0-API-055 | POST | /api/v1/webhooks/{provider} | Inbound webhook (R0 provider `idp`) | SIG | provider signature | map | — | provider payload | 200 always after signature check (canned) | signature, timestamp ±5 min, event id dedupe | event id (`webhook:{provider}:{eventId}` in redis-cache 24 h + inbox) | — | — | — | WH | W | EVT-007 (user disabled at IdP) | `webhook.received{provider,result}` |
| LLD-R0-API-056 | POST | /api/v1/platform/tenants | Provision tenant (PROVISIONED + saga) | PJWT | `SUPER_ADMIN` | none (control) | — | `{slug, legalName, verifiedEntity{type, ref}, planTier, residencyMode, adminEmail, locale}` | 202 `TenantDto` | slug unique; entity unique | IK | — | — | R | AUTH-tier per operator 60/min `[ASSUMPTION]` | platform W | EVT-002 (at COMPLETE) | `control.provision.duration` |
| LLD-R0-API-057 | GET | /api/v1/platform/tenants[/{id}] | List / detail (no tenant data) | PJWT | `SUPER_ADMIN`, `PLATFORM_SRE`, `PLATFORM_READONLY` | none | — | `?status&cursor` | `Page<TenantDto>` | — | — | C | status | R | operator | — | — | — |
| LLD-R0-API-058 | POST | /api/v1/platform/tenants/{id}/transitions | Request status transition | PJWT | `SUPER_ADMIN` | none | — | `{target, reason, emergency?, expectedStatusVersion}` | 200 `TenantDto` (immediate) or 202 `ApprovalRequestDto` | §5.2.1 table; `If-Match` = status_version | IK | — | — | IM | operator | platform W + tenant audit | EVT-001 | `control.transition.count`, kill-switch timing |
| LLD-R0-API-059 | GET | /api/v1/platform/approvals | Pending approvals | PJWT | `SUPER_ADMIN` | none | — | `?status&cursor` | `Page<ApprovalRequestDto>` | — | — | C | status | — | operator | — | — | — |
| LLD-R0-API-060 | POST | /api/v1/platform/approvals/{id}/decision | Approve / reject (second person) | PJWT | `SUPER_ADMIN` ≠ requester | none | — | `{decision, comment}` | `ApprovalRequestDto` | PENDING, not expired, decider ≠ requester (DB CHECK) | IK | — | — | IM | operator | platform W | EVT-001 when executed | — |
| LLD-R0-API-061 | PUT | /api/v1/platform/tenants/{id}/entitlements/{module} | Enable/disable module | PJWT | `SUPER_ADMIN` | none | — | `{enabled, source, validUntil?}` | `EntitlementDto` | module in `ref.modules` | nat | — | — | IM | operator | platform W [BP] §2.4 | EVT-003 | — |
| LLD-R0-API-062 | PUT | /api/v1/platform/tenants/{id}/quotas/{quota} | Set quota limit | PJWT | `SUPER_ADMIN` | none | — | `{limit: MoneyString-style decimal string}` | `QuotaDto` | ≥ 0 | nat | — | — | IM | operator | platform W | EVT-003 | — |
| LLD-R0-API-063 | GET, PUT | /api/v1/platform/feature-flags[/{key}[/overrides/{scope}/{ref}]] | Flag registry and overrides | PJWT | read: all operator roles; write: `SUPER_ADMIN`, `PLATFORM_SRE` | none | — | `{value}` | `FeatureFlagDto` | value matches `value_type` | nat | — | — | IM | operator | platform W | — | — |
| LLD-R0-API-064 | GET | /api/v1/platform/storage-providers | Provider registry and probe status | PJWT | operator | none | — | — | `StorageProviderDto[]` (no secrets) | — | — | — | — | — | operator | — | — | — |
| LLD-R0-API-065 | POST | /api/v1/platform/storage-providers/{id}/probe | Run capability probe | PJWT | `PLATFORM_SRE`, `SUPER_ADMIN` | none | — | `{}` | 202 → probe result | — | IK | — | — | — | operator | platform W | — | `storage.probe.result` |
| LLD-R0-API-066 | GET | /api/v1/platform/kms/telemetry | Key count, quota use, throttles, cost estimate | PJWT | operator | none | — | `?month` | `KmsTelemetryDto` | — | — | — | — | — | operator | — | — | — |
| LLD-R0-API-067 | GET | /api/v1/platform/dlq | DLQ items (metadata only: queue, job name, tenant id, error class, age) | PJWT | `PLATFORM_SRE`, `SUPER_ADMIN` | none | — | `?queue&cursor` | `Page<DlqItemDto>` — payloads never shown | — | — | C | queue, age | — | operator | — | — | `dlq.size{queue}` |
| LLD-R0-API-068 | POST | /api/v1/platform/dlq/{queue}/{jobId}/replay | Re-enqueue with freshly minted envelope | PJWT | `PLATFORM_SRE` | none (envelope re-minted for the job's tenant by EnqueueService) | — | `{reason}` | 202 | job exists; replay count ≤ 3 | IK | — | — | — | operator | platform W | — | `dlq.replay.count` |
| LLD-R0-API-069 | GET | /api/v1/platform/audit/events | Platform security audit search | PJWT | `SUPER_ADMIN`, `PLATFORM_READONLY` | none | — | `?tenantId&action&from&to&cursor` | `Page<PlatformAuditDto>` | range ≤ 92 days | — | C | as filters | — | operator | platform SR | — | — |

Common response headers: `X-Request-Id`, `X-Correlation-Id` (echo or generated), `ETag` where `R`, `Deprecation`/`Sunset` where deprecated [BP] §11.1, `RateLimit-Policy`/`RateLimit` + `Retry-After` on 429 [BP] §11.2.

## 7.2 API Contracts

**Shared primitives** (`packages/contracts/common.ts`):

```ts
export const Uuid7 = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const MoneyString = z.string().regex(/^-?\d{1,16}(\.\d{1,4})?$/).brand<'MoneyString'>();   // [BP] §1.3; NUMERIC(20,4) range
export const IsoDateTime = z.string().datetime({ offset: true });
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const Cursor = z.string().max(512);        // opaque base64url of {sortKey..., id}, HMAC-signed to prevent tampering
export const PageQuery = z.object({ cursor: Cursor.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });
export const Page = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item), nextCursor: Cursor.nullable() });
```

**Cursor rule:** cursors encode the last row's sort key + id and an HMAC (platform key) so clients cannot forge keyset positions; sorting is only on indexed keys listed in "Filter/Sort".

**Field policy:** response DTOs pass through `FieldPolicyInterceptor`: each DTO field is annotated with its data class; fields of class A/B are replaced by `{"masked": true, "last4"?: string}` unless the principal holds `data.class_a.read`/`data.class_b.read` in a scope covering the subject; unmasked reads of A/B fields emit a sensitive-read audit (REQ-R0-030).

**Expansion:** `?expand=` is not supported in R0 (no cross-module expansion; clients call facades' own endpoints). `[LLD-DECISION]`

**Workflow graph** (API-035) — Zod (abbreviated to the normative fields):

```ts
const NodeBase = z.object({ id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), label: z.record(z.enum(['en','hi']), z.string()).optional() });
const Approval = NodeBase.extend({ type: z.literal('approval'),
  approver: z.discriminatedUnion('rule', [
    z.object({ rule: z.literal('ROLE_IN_SCOPE'), roleCode: z.string(), scopeFrom: z.enum(['SUBJECT_ORG_UNIT','SUBJECT_LEGAL_ENTITY','TENANT']) }),
    z.object({ rule: z.literal('MANAGER'), levels: z.number().int().min(1).max(3) }),           // via ApproverResolverPort (R1)
    z.object({ rule: z.literal('USER'), userId: Uuid7 }),
    z.object({ rule: z.literal('QUEUE'), queue: z.enum(['HR','TENANT_ADMIN']) }) ]),
  slaHours: z.number().int().min(1).max(720).optional(),
  onTimeout: z.enum(['ESCALATE','AUTO_APPROVE','AUTO_REJECT','NONE']).default('ESCALATE'),
  requiresStepUp: z.boolean().default(false) });
const Condition = NodeBase.extend({ type: z.literal('condition'), language: z.enum(['CEL','JSONLOGIC']), expression: z.string().max(4000) });
const ParallelSplit = NodeBase.extend({ type: z.literal('parallel_split') });
const Join = NodeBase.extend({ type: z.literal('join'), mode: z.enum(['ALL','ANY']) });
const Notify = NodeBase.extend({ type: z.literal('notify'), templateKey: z.string(), to: z.enum(['REQUESTER','LAST_APPROVER','QUEUE_HR']) });
const WaitTimer = NodeBase.extend({ type: z.literal('wait_timer'), durationHours: z.number().int().min(1).max(720) });
const Action = NodeBase.extend({ type: z.literal('action'), handler: z.string().regex(/^[a-z_]+\.[a-z_]+$/), params: z.record(z.string(), z.string()).default({}) });
const End = NodeBase.extend({ type: z.literal('end'), outcome: z.enum(['APPROVED','REJECTED','COMPLETED']) });
export const WorkflowGraph = z.object({
  schemaVersion: z.literal(1), start: z.string(),
  nodes: z.array(z.discriminatedUnion('type', [Approval, Condition, ParallelSplit, Join, Notify, WaitTimer, Action, End])).min(2).max(100),
  edges: z.array(z.object({ from: z.string(), to: z.string(), when: z.enum(['TRUE','FALSE','APPROVE','REJECT','ALWAYS']).default('ALWAYS') })).max(200) });
```

**Upload initiate** (API-047) example:

```json
POST /api/v1/files/uploads
Idempotency-Key: 01J9Z8M4V8M1T8Q2J6XGQK2C7B
{ "purpose": "org.entity_document", "fileName": "gst-certificate.pdf", "contentType": "application/pdf",
  "size": 482113, "sha256": "9f2b0c…64 hex…" }

201 Created
{ "objectId": "01938f2e-7a1c-7b3e-9c0d-5a1e2f3b4c5d",
  "upload": { "method": "PUT", "url": "https://api.ems.example/api/v1/files/uploads/01938f2e-…/content",
              "headers": { "Content-Type": "application/pdf", "Content-Length": "482113" },
              "expiresAt": "2026-12-01T10:05:00+05:30" } }
```

For `PUBLIC` purposes `url` is a provider presigned PUT (TTL ≤ 300 s, `Content-Length` and `Content-Type` pinned, `x-amz-checksum-sha256` required) [BP] §3.4.4.

**Status transition** (API-058) OpenAPI fragment:

```yaml
/api/v1/platform/tenants/{id}/transitions:
  post:
    security: [{ platformBearer: [] }]
    parameters:
      - { name: id, in: path, required: true, schema: { type: string, format: uuid } }
      - { name: Idempotency-Key, in: header, required: true, schema: { type: string, minLength: 8, maxLength: 128 } }
      - { name: If-Match, in: header, required: true, schema: { type: string }, description: 'W/"<status_version>"' }
    requestBody:
      content:
        application/json:
          schema:
            type: object
            required: [target, reason]
            properties:
              target: { type: string, enum: [TRIAL, ACTIVE, PAST_DUE, RESTRICTED, SECURITY_LOCK, OFFBOARDING, UNLOCK] }
              reason: { type: string, minLength: 3, maxLength: 2000 }
              emergency: { type: boolean, default: false }
    responses:
      '200': { description: Transition applied, content: { application/json: { schema: { $ref: '#/components/schemas/TenantDto' } } } }
      '202': { description: Two-person approval created, content: { application/json: { schema: { $ref: '#/components/schemas/ApprovalRequestDto' } } } }
      '409': { $ref: '#/components/responses/Problem' }
      '412': { $ref: '#/components/responses/Problem' }
```

**Merge Patch** example (API-008): `PATCH /api/v1/users/{id}` with `If-Match: W/"7"` and body `{"status":"SUSPENDED"}`; `null` removes optional fields; unknown fields → 422 `VALIDATION_UNKNOWN_FIELD`.

## 7.3 API Versioning

- URL major version `/api/v1`; additive changes (new optional field, new endpoint, new enum value only where the field is documented as open) are non-breaking; removing/renaming fields, tightening validation, changing semantics or closed enums is breaking → `/api/v2` [BP] §11.1.
- Deprecation: `Deprecation` + `Sunset` headers, ≥ 6 months overlap, changelog and tenant notice [BP] §11.1.
- Rolling deploys run N and N-1 `api` side by side: the DB is expanded before code that uses it; responses never depend on columns added in the same deploy until the contract phase.
- Event and job payloads follow the same rule with `event_version` (Section 9).
- Generated clients (`packages/contracts/clients/{web,mobile,bot}`) are published per release; contract tests (Pact-style consumer tests against the OpenAPI document) gate CI.
- `oasdiff`-style breaking-change check against the frozen OpenAPI snapshot (`contracts/openapi/r0.json`) fails CI on unapproved breaks (Gate: API compatibility, §15.3).

## 7.4 RFC 9457 Error Taxonomy

Envelope [BP] §11.1: `{type: "https://api.ems.example/problems/<kebab-code>", title, status, code, detail, instance, correlationId, errors?: [{path, code, message}]}`. Never includes SQL, stack traces, secrets, other tenants' identifiers or Class A/B values. Logged with code and correlation id.

| Code | HTTP | Title (message) | Retryable | Log level | Audit | Client behaviour |
|---|---|---|---|---|---|---|
| AUTH_TOKEN_MISSING | 401 | Authentication required | no | info | — | start login |
| AUTH_TOKEN_INVALID | 401 | Invalid or expired token | after refresh | info | — | refresh once, then login |
| AUTH_STEP_UP_REQUIRED | 401 | Recent multi-factor sign-in required | after re-auth | info | — | re-auth with `max_age` |
| AUTH_SESSION_REVOKED | 401 | Session revoked | no | warn | W | login |
| AUTH_CSRF_FAILED | 403 | Request verification failed | no | warn | — | reload app |
| AUTHZ_FORBIDDEN | 403 | You do not have permission for this action | no | info | — (denials counted as metric) | hide action |
| AUTHZ_SOD_VIOLATION | 403 | Separation-of-duties rule prevents this action | no | warn | W | show rule |
| TENANT_CAPABILITY_DENIED | 403 | This action is unavailable while the account is {status} | no | info | — | show banner with status |
| TENANT_LOCKED | 423 | Account is locked | no | warn | — | logout |
| TENANT_STATUS_UNAVAILABLE | 503 | Account status temporarily unavailable | yes (`Retry-After`) | error | — | retry with backoff (writes fail closed) |
| ENTITLEMENT_MODULE_DISABLED | 403 | Module not enabled for this account | no | info | — | upsell / hide |
| QUOTA_EXCEEDED | 403 | Quota {code} exhausted | no | warn | W | contact admin |
| VALIDATION_FAILED | 422 | Request validation failed (`errors[]`) | no | info | — | fix fields |
| VALIDATION_UNKNOWN_FIELD | 422 | Unknown field | no | info | — | fix client |
| VALIDATION_PRECONDITION_REQUIRED | 428 | If-Match header required | no | info | — | refetch then retry |
| DOMAIN_INVARIANT_VIOLATED | 422 | Business rule violated: {rule} | no | info | — | show message |
| DOMAIN_LAST_ADMIN | 422 | At least one active Tenant Admin is required | no | info | — | — |
| DOMAIN_ORG_CYCLE | 422 | Org hierarchy cycle | no | info | — | — |
| DOMAIN_WORKFLOW_INVALID | 422 | Workflow graph invalid (`errors[]` from validator) | no | info | — | fix graph |
| CONFLICT_VERSION_MISMATCH | 412 | Resource changed; reload | after refetch | info | — | refetch, merge, retry |
| CONFLICT_STATE | 409 | Action not allowed in current state | no | info | — | refresh |
| CONTROL_TRANSITION_INVALID | 409 | Status transition not allowed | no | warn | platform W | — |
| CONTROL_TRANSITION_NOT_AVAILABLE | 409 | Transition not available in this release | no | warn | — | — |
| CONFLICT_DUPLICATE | 409 | Duplicate (unique key) | no | info | — | — |
| NOT_FOUND_RESOURCE | 404 | Not found (also returned for other-tenant ids) | no | info | — | — |
| NOT_FOUND_OBJECT | 404 | File not found or not available | no | info | — | — |
| IDEMPOTENCY_KEY_REQUIRED | 428 | Idempotency-Key header required | no | info | — | add key |
| IDEMPOTENCY_IN_PROGRESS | 409 | Same request is still being processed | yes (`Retry-After: 1`) | info | — | retry same key |
| IDEMPOTENCY_BODY_MISMATCH | 422 | Idempotency key reused with a different request | no | warn | — | new key |
| INTEGRATION_PROVIDER_UNAVAILABLE | 503 | Upstream provider unavailable ({provider}) | yes | error | — | retry |
| INTEGRATION_SIGNATURE_INVALID | 401 (webhooks: logged, client sees 401) | Signature invalid | no | warn | — | — |
| RATE_LIMIT_EXCEEDED | 429 | Too many requests | yes (`Retry-After`) | info | — | backoff |
| SYSTEM_INTERNAL | 500 | Unexpected error (correlation id) | maybe | error | — | retry once |
| SYSTEM_TIMEOUT | 503 | Operation timed out | yes | error | — | retry |
| SYSTEM_IO_IN_TRANSACTION | 500 | Internal guard violation | no | error (pages) | — | — (defect) |
| SYSTEM_ENVELOPE_INVALID | n/a (worker) | Job envelope invalid | no → DLQ | error | platform W | — |
| CRYPTO_UNAVAILABLE | 503 | Encryption service unavailable | yes | error | — | retry |
| CRYPTO_SHRED_NOT_AVAILABLE | 501 | Not available in this release | no | warn | — | — |
| STORAGE_UPLOAD_INCOMPLETE | 409 | Upload not received | after upload | info | — | upload then complete |
| STORAGE_OBJECT_NOT_READY | 409 | File is still being scanned | yes | info | — | poll |
| STORAGE_OBJECT_REJECTED | 422 | File rejected ({reason}) | no | warn | W | upload another |

Cross-tenant IDs always yield `NOT_FOUND_*` (RLS returns zero rows) — never 403, to avoid existence disclosure.

---

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R0-REM-03

```text
CHECKPOINT

Checkpoint ID: CKPT-R0-P1
Current Release: R0
Completed Sections: 1, 2, 3, 4, 5, 6, 7
Pending Sections: 8–20
Pre-allocated IDs: none reserved; allocated so far — REQ-R0-015..062, TRC-R0-001..048, LLD-R0-DOM-001..014,
  LLD-R0-DB-000..064, LLD-R0-API-001..069, LLD-R0-EVT-001..022, LLD-R0-ADR-001..009 (titles), CONF-R0-19 (referenced, registered in 16.2)
Frozen Decisions: decision register CURRENT_STATE.md (CONF-R0-01..18, CONF-R1-01..02, CONF-R5-01, OPEN-R0-04/05 closed); ERRATA-R0-01/02
Open Decisions: OPEN-R0-01, -02 (vendor), -03, -06, -07; OPEN-R1-01..03; OPEN-R2a-01..02
Conflicts: CONF-R0-19 (KMS root-key nesting) new
Next Exact Section: 8. Concurrency, Transactions & Locking
```


---

# 8. Concurrency, Transactions & Locking

## 8.1 Global rules

- Default isolation READ COMMITTED; every TenantTx ≤ 5 s (LLD-R0-ADR-001); `lock_timeout` 3 s, `statement_timeout` 15 s role default, 5 s inside TenantTx [BP] §1.1.
- No external I/O (KMS, storage, IdP, Redis, HTTP, BullMQ) inside any transaction — enforced by the runtime guard (§5.4.1). KMS decryption of DEKs needed for a write happens **before** the TenantTx (ESDK cache), encryption of values before the transaction opens.
- Only `pg_advisory_xact_lock` / `pg_try_advisory_xact_lock` (transaction-scoped, PgBouncer-safe); session advisory locks, `LISTEN/NOTIFY`, session `SET` and SQL `PREPARE` are prohibited (master prompt invariant 2).
- **Lock order** (deadlock avoidance): (1) advisory locks, acquired in ascending key order; (2) the aggregate root row (`SELECT … FOR UPDATE` or versioned `UPDATE`); (3) child rows in primary-key order; (4) append-only inserts (`audit_pending`, `outbox_events`, `workflow_instance_events`) last. A transaction never touches both `control` and `app` schemas (different roles and pools).
- **Deadlock / serialization retry:** SQLSTATE `40P01` or `40001` → retry the whole unit up to 3 times with 50–200 ms jitter; `55P03` (lock_timeout) → 503 `SYSTEM_TIMEOUT` with `Retry-After: 1` on HTTP, BullMQ retry in workers.
- **Optimistic concurrency:** user-mutable aggregates carry `version`; `UPDATE … SET version = version + 1 WHERE tenant_id = $1 AND id = $2 AND version = $3`; 0 rows → 412 `CONFLICT_VERSION_MISMATCH` (HTTP `If-Match` = `W/"{version}"`).

## 8.2 High-contention aggregates

| Aggregate | Concurrency control | Transaction | Isolation | Lock ordering | Idempotency | Deadlock / retry |
|---|---|---|---|---|---|---|
| Tenant status (control) | `status_version` compare-and-set; approvals by `approval_requests.version` | one `control_rw` tx: tenant row, history row, control outbox row, platform audit staging | RC | tenant row → history → outbox | `Idempotency-Key` (control idempotency in `redis-control` 24 h `[LLD-DECISION]` since control has no `app.idempotency_keys`) | 409 on CAS miss; no retry |
| Approval decision | `UPDATE … WHERE status='PENDING' AND version=$v` + CHECK two-person | control tx | RC | approval → tenant | approval id | 409 |
| Role assignments | exclusion constraint (overlap) + last-admin guard: `pg_advisory_xact_lock(hash(tenant,'authz:admins'))` when touching TENANT_ADMIN | TenantTx | RC | advisory → assignment rows | `Idempotency-Key` | 409 `CONFLICT_DUPLICATE` on exclusion violation (SQLSTATE 23P01) |
| Org hierarchy move | `pg_advisory_xact_lock(hash(tenant,'org'))` then recursive cycle check | TenantTx | RC | advisory → unit → parent edges | key | retry on 40P01 |
| Config values | exclusion constraint per (ns,key,scope); version on row | TenantTx | RC | row | key | 23P01 → 409 |
| Custom-field publish | `pg_advisory_xact_lock(hash(tenant,'cf:'||entity))` + count ≤ 50 | TenantTx | RC | advisory → definitions | key | — |
| Workflow instance advance | `SELECT … FOR UPDATE` on `workflow_instances` row; task `version` CAS | TenantTx per step | RC | instance → tasks (PK order) → timers → events | `Idempotency-Key` on decisions; (instance,node,activation_no) unique | 40P01 retry ×3 |
| Parallel join | join evaluated under instance row lock; activation counters in `active_nodes` | same | RC | same | same | same |
| Audit chainer | `pg_try_advisory_xact_lock(hash(tenant,'audit'))` + head row `FOR UPDATE` | TenantTx per batch of ≤ 500 | RC | advisory → head → inserts → deletes | seq assigned under lock; pending ids deleted in same tx | skipped if lock busy (another chainer active) |
| Outbox claim | `pg_try_advisory_xact_lock(hash(tenant,'outbox'))`; lease columns | claim TenantTx ≤ 1 s budget | RC | advisory → rows | lease + inbox at consumer | busy → reschedule |
| Idempotency reservation | `INSERT … ON CONFLICT DO NOTHING` | own short TenantTx before handler | RC | — | — | — |
| Quota usage | `UPDATE app.quota_usage SET used = used + $d WHERE … AND used + $d <= $limit RETURNING` | inside caller TenantTx | RC | quota row last before audit | caller's key | 0 rows ⇒ `QUOTA_EXCEEDED` |
| Storage complete / scan result | status predicate `UPDATE … WHERE status = 'PENDING_UPLOAD'` / `'QUARANTINED'` | TenantTx | RC | object row | status predicate + inbox | 0 rows ⇒ replay no-op |
| Notification dispatch | claim `UPDATE … SET status='SENDING' WHERE id=$1 AND status IN ('QUEUED','RETRY_WAIT') RETURNING` | claim tx → send (no tx) → result tx | RC | row | provider idempotency key = notification id | lost result ⇒ re-send risk documented (email at-least-once) |
| Provisioning saga | `provisioning_jobs.step` CAS per step | control tx per step | RC | job row | per-step natural keys (KMS alias, IdP external id) | JOB-016 retry |

Payroll, attendance, leave, approvals of business records, financials, assets and mobile sync are not in R0; they inherit these rules and ADR-001 in their releases.

## 8.3 Idempotency store algorithm (REQ-R0-027) [BP] §11.1 + master prompt invariant 6

```text
on non-GET request with Idempotency-Key K (required on POST; optional on PUT/PATCH/DELETE; 428 if missing where required):
  h = SHA-256(method || route || canonical-JSON(body) || selected headers)
  tx1 (TenantTx): INSERT INTO app.idempotency_keys (tenant_id, actor_id, idem_key, method, route, request_sha256, state,
                   locked_until, expires_at) VALUES (…, 'IN_PROGRESS', now() + request_timeout + 5s, now() + 24h)
                  ON CONFLICT DO NOTHING RETURNING 1
  if inserted: run handler (its own TenantTx); tx2: UPDATE … SET state='COMPLETED', response_status, response_body_enc (encrypted before tx2), response_headers
              on handler failure with 5xx: DELETE the key (client may retry); on 4xx: store as COMPLETED (deterministic)
  else: SELECT row
        request_sha256 ≠ h            → 422 IDEMPOTENCY_BODY_MISMATCH
        state = IN_PROGRESS, locked_until > now()  → 409 IDEMPOTENCY_IN_PROGRESS (Retry-After: 1)
        state = IN_PROGRESS, lease expired          → takeover: UPDATE … SET locked_until = … WHERE locked_until = old; run handler
        state = COMPLETED             → replay stored status, headers, decrypted body (exact replay)
cleanup: JOB-004 deletes rows with expires_at < now() per tenant.
```

Keys are scoped by `(tenant, actor)`; the same key from another actor is a different request.

---

# 9. Events, Outbox & BullMQ

## 9.1 Event Catalog

Naming `module.entity.verb.vN` (registry key = `event_type` + `event_version`). Payloads carry IDs and Class C facts only — never Class A/B values (consumers fetch through facades under their own authorization). All events: tenant = envelope `tenantId` = outbox `tenant_id`; correlation = originating request id; causation = triggering event id; idempotency = consumer inbox `(consumer_name, event_id)`; ordering = publish order per aggregate (`seq`); retry = §9.2 policy; DLQ = `{queue}.dlq`; replay = API-068 or re-publish from outbox by operator.

| ID | Event | Producer | Consumers (R0 / later) | Payload (v1) | Version | Tenant | Correlation | Causation | Idempotency | Ordering | Retry | DLQ | Replay |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R0-EVT-001 | `control.tenant.status_changed.v1` (Blueprint `TenantStatusChanged`) | control-plane (control outbox) | kill-switch republisher (R0); identity session revoker (R0); billing (R1); payroll parking (R2a) | `{tenantId, fromStatus, toStatus, statusVersion, transitionId, emergency, at}` | 1 | subject tenant | request | approval id | inbox | per tenant (`aggregate_id = tenantId`) | std | platform.dlq | yes |
| LLD-R0-EVT-002 | `control.tenant.provisioned.v1` | control-plane | notification (welcome, R0); billing (R1) | `{tenantId, planTier, residencyMode, at}` | 1 | subject | provisioning | — | inbox | per tenant | std | platform.dlq | yes |
| LLD-R0-EVT-003 | `config.entitlements.changed.v1` | config (control outbox) | entitlement bitmap rebuild (R0); billing (R1) | `{tenantId, modules[{code, enabled}], quotas[{code, limit}], version}` | 1 | subject | request | — | inbox | per tenant | std | platform.dlq | yes |
| LLD-R0-EVT-004 | `config.quota.threshold_reached.v1` | config | notification (admin alert, R0) | `{tenantId, quotaCode, pct, limit, used}` | 1 | tid | request | — | inbox | per (tenant, quota) | std | notifications.dlq | yes |
| LLD-R0-EVT-005 | `identity.user.invited.v1` | identity | notification (invite email via IdP, R0) | `{userId, source, at}` | 1 | tid | request | — | inbox | per user | std | notifications.dlq | yes |
| LLD-R0-EVT-006 | `identity.user.activated.v1` | identity | core-hr link (R1) | `{userId, personId, at}` | 1 | tid | request | — | inbox | per user | std | platform.dlq | yes |
| LLD-R0-EVT-007 | `identity.user.deactivated.v1` | identity | workflow task re-resolution (R0); session revoker (R0); authz cache (R0) | `{userId, newStatus: SUSPENDED\|DEACTIVATED, at}` | 1 | tid | request/webhook | IdP event id | inbox | per user | std | platform.dlq | yes |
| LLD-R0-EVT-008 | `authz.role_assignment.changed.v1` | authz | authz cache invalidation (R0); inbox projection ACL (R1) | `{userId, assignmentId, change: GRANTED\|ENDED\|ROLE_CHANGED, roleId}` | 1 | tid | request | — | inbox | per user | std | platform.dlq | yes |
| LLD-R0-EVT-009 | `org.legal_entity.changed.v1` | org | config cache (R0); payroll (R2a) | `{legalEntityId, change, fields[]}` | 1 | tid | request | — | inbox | per entity | std | platform.dlq | yes |
| LLD-R0-EVT-010 | `org.unit.changed.v1` | org | authz scope cache (R0); directory projection (R1) | `{orgUnitId, change: CREATED\|UPDATED\|MOVED\|CLOSED, effectiveFrom}` | 1 | tid | request | — | inbox | per unit | std | platform.dlq | yes |
| LLD-R0-EVT-011 | `org.location.changed.v1` | org | attendance geofence (R1) | `{locationId, change}` | 1 | tid | request | — | inbox | per location | std | platform.dlq | yes |
| LLD-R0-EVT-012 | `org.cost_centre.changed.v1` | org | finance (R2a+) | `{costCentreId, change}` | 1 | tid | request | — | inbox | per cost centre | std | platform.dlq | yes |
| LLD-R0-EVT-013 | `config.value.changed.v1` | config | config cache invalidation (R0) | `{namespace, key, scopeType, scopeId, effectiveFrom}` | 1 | tid | request | — | inbox | per namespace | std | platform.dlq | yes |
| LLD-R0-EVT-014 | `workflow.instance.started.v1` | workflow | owning module (R1+) | `{instanceId, definitionKey, versionId, subjectType, subjectId, requesterUserId}` | 1 | tid | request | — | inbox | per instance | std | platform.dlq | yes |
| LLD-R0-EVT-015 | `workflow.task.created.v1` | workflow | notification (R0); `inbox_items` projection (R1 ES-11) | `{taskId, instanceId, assigneeUserId?, assigneeQueue?, dueAt, subjectType, subjectId, summaryKey}` | 1 | tid | request | instance event | inbox | per instance | std | platform.dlq | yes |
| LLD-R0-EVT-016 | `workflow.task.completed.v1` | workflow | inbox projection (R1); notification (R0) | `{taskId, instanceId, decision, decidedBy, onBehalfOf?}` | 1 | tid | request | — | inbox | per instance | std | platform.dlq | yes |
| LLD-R0-EVT-017 | `workflow.task.escalated.v1` | workflow | notification (R0); inbox projection (R1) | `{taskId, instanceId, reason: SLA\|APPROVER_UNAVAILABLE\|USER_DEACTIVATED, newAssigneeUserId?, newQueue?}` | 1 | tid | timer/event | — | inbox | per instance | std | platform.dlq | yes |
| LLD-R0-EVT-018 | `workflow.instance.completed.v1` | workflow | owning module (R1+), notification (R0) | `{instanceId, subjectType, subjectId, outcome}` | 1 | tid | request | — | inbox | per instance | std | platform.dlq | yes |
| LLD-R0-EVT-019 | `storage.document.uploaded.v1` (Blueprint `DocumentUploadedEvent`) | storage | scan dispatcher (R0); OCR/RAG (R3/R5) | [BP] §6.4: `{tenantId, objectId, sha256, size, contentType, docVersion, classification (A\|B\|public), piiFlags[], aclRoles[], ownerPersonId, source, uploadedAt}` | 1 | tid | request | — | inbox | per object | std | documents.dlq | yes |
| LLD-R0-EVT-020 | `storage.document.verified.v1` | storage | owning module (R1+) | `{objectId, purpose, ownerRefType, ownerRefId}` | 1 | tid | scan | EVT-019 | inbox | per object | std | platform.dlq | yes |
| LLD-R0-EVT-021 | `config.custom_field.published.v1` | config | custom-field projection (R1) | `{definitionId, entity, key, version, reportable, piiClass}` | 1 | tid | request | — | inbox | per (entity,key) | std | platform.dlq | yes |
| LLD-R0-EVT-022 | `storage.document.rejected.v1` | storage | owning module (R1+); security alerting (R0, INFECTED) | `{objectId, purpose, reason: INFECTED\|SHA_MISMATCH\|TYPE_MISMATCH}` | 1 | tid | scan | EVT-019 | inbox | per object | std | platform.dlq | yes |

Schema registry [BP] §11.6: JSON Schemas generated from Zod into `ref.event_registry`; consumers parse with `.passthrough()` (tolerate unknown fields); producers never remove fields within a version; a breaking change is a new `event_version`, published alongside the old one until all consumers migrate.

## 9.2 Outbox → Relay → BullMQ → Inbox

**Producer** (`OutboxFacade.append(tx, {aggregateType, aggregateId, eventType, eventVersion, payload, causationId})`): inside the business TenantTx, `seq = (SELECT coalesce(max(seq),0)+1 FROM app.outbox_events WHERE tenant_id=… AND aggregate_type=… AND aggregate_id=…)` — safe because the producer already holds the aggregate row lock (§8.1 order); the unique constraint backs it. Registers `tx.afterCommit(() => workSignal.mark(tenantId))`.

**Tenant work signal** (LLD-R0-ADR-004): `ZADD q:outbox:dirty <now_ms> <tenantId>` and `ZADD q:audit:dirty …` on `redis-queue` after commit (best effort). The relay scheduler (JOB-002, every 1 s) pops up to 500 dirty tenants (`ZPOPMIN`) and enqueues `eventing.relay.tenant` jobs with job id `relay:{tenantId}` (BullMQ de-duplicates while one is waiting/active). Safety net: JOB-002 also runs a full sweep every 30 s `[ASSUMPTION]` over non-PURGED tenants from `control.tenants` (`platform_ro`) and enqueues a relay job for tenants whose last relay run is older than 30 s (tracked in `redis-queue` hash `q:relay:last`). A lost signal therefore delays delivery by ≤ 30 s; the notification-lag SLO (60 s p95) holds.

**Relay job** (JOB-001), per tenant, inside the `platform` worker, envelope minted by the scheduler:

```text
loop up to 10 batches or 2 s:
  claim tx (TenantTx):
    if not pg_try_advisory_xact_lock(hash(tenant,'outbox')) → exit (another relay active)
    WITH heads AS (
      SELECT DISTINCT ON (aggregate_type, aggregate_id) id, lease_until
      FROM app.outbox_events
      WHERE published_at IS NULL AND dead_at IS NULL
      ORDER BY aggregate_type, aggregate_id, seq)
    UPDATE app.outbox_events o SET lease_until = now() + interval '30 seconds', lease_owner = $worker
    FROM heads h WHERE o.tenant_id = app.current_tenant() AND o.id = h.id
      AND (h.lease_until IS NULL OR h.lease_until < now())
    RETURNING o.*            -- LIMIT applied via heads subquery ORDER BY … LIMIT 100
  commit
  publish (no transaction): for each row → consumers = registry(event_type, version)
      for each consumer: queue.add(consumer.jobName, {event, envelope}, {jobId: `${consumer}:${row.id}`, attempts: 8, backoff})
      envelope = sign({v:1, kid, tenantId, actorId:'system:outbox-relay', actorType:'SYSTEM', iat, nonce, jobName, payloadHash})
  ack tx (TenantTx):
      published ids → UPDATE … SET published_at = now(), lease_until = NULL, signed_envelope = $env
      failed ids    → UPDATE … SET attempts = attempts+1, last_error = $e, lease_until = now() + backoff(attempts),
                      dead_at = CASE WHEN attempts+1 >= 8 THEN now() END
  if batch empty → exit
```

Because only the head row of each aggregate is claimable and the next row becomes the head only after the previous one is published, per-aggregate publish order equals `seq` order [BP] §1.2. Duplicate publication (crash between publish and ack) is absorbed by BullMQ job-id de-duplication and consumer inbox.

**Consumer** (`InboxFacade.consume(consumerName, job, handler)`):

```text
verify envelope (HMAC with kid; iat ≤ 24 h; payloadHash; envelope.tenantId == event.tenantId) else → permanent failure (DLQ)
TenantTx: INSERT INTO app.inbox_events (tenant_id, consumer_name, event_id) ON CONFLICT DO NOTHING RETURNING 1
          if no row → commit, ack job (duplicate)
          handler(tx, event)           -- DB-only work; external I/O handlers write a work row and do I/O afterwards
commit
```

**Envelope** [BP] §1.1 + `[LLD-DECISION]` additions (`v`, `kid`, `actorType`, `jobName`, `payloadHash`):

```ts
export const JobEnvelope = z.object({ v: z.literal(1), kid: z.string(), tenantId: Uuid7, actorId: z.string(), actorType: z.enum(['USER','SYSTEM','PLATFORM_OPERATOR','SCIM','WEBHOOK']),
  iat: z.number().int(), nonce: z.string().length(22), jobName: z.string(), payloadHash: z.string().length(64), hmac: z.string().length(64) });
// hmac = HMAC-SHA256(envelopeKey[kid], JCS(envelope without hmac)); keys in secret store, 2 active kids, rotation every 90 days [BP] §5.5, overlap 48 h (> 24 h expiry)
```

Minting is restricted to `EnqueueService` (`packages/kernel/enqueue`) and the relay; an ESLint rule forbids `queue.add` elsewhere. Retries reuse the same envelope (nonce is not a replay token; replay protection is job-id de-duplication + inbox).

**Retry policy** [BP] §1.2: exponential, base 5 s, factor 2, ±20 % jitter, max 8 attempts, then `{queue}.dlq` + alert. Implemented as BullMQ custom backoff `delay = 5000 * 2^(n-1) * (0.8 + 0.4*rand)`.

**Worker catalog**

| Job ID | Name | Queue | Producer | Consumer deployable | Timeout | Concurrency (per process / per tenant) `[ASSUMPTION]` | Priority | Retry | DLQ | Idempotency | Replay |
|---|---|---|---|---|---|---|---|---|---|---|---|
| LLD-R0-JOB-001 | `eventing.relay.tenant` | platform | JOB-002 | worker | 10 s | 20 / 1 | high | std | platform.dlq | advisory lock + leases | safe |
| LLD-R0-JOB-002 | `eventing.relay.scheduler` (repeat 1 s; sweep 30 s) | platform | scheduler | worker | 5 s | 1 / — | high | none (next tick) | — | stateless | n/a |
| LLD-R0-JOB-003 | `eventing.relay.control` | platform | scheduler (repeat 1 s) | worker (`control_rw`) | 10 s | 1 / — | high | std | platform.dlq | leases | safe |
| LLD-R0-JOB-004 | `eventing.cleanup` (outbox > 7 d, inbox > 30 d, idempotency expired) | platform | scheduler daily per tenant | worker | 30 s | 4 / 1 | low | std | platform.dlq | predicate deletes in batches of 1 000 | safe |
| LLD-R0-JOB-005 | `eventing.dlq.monitor` | platform | scheduler 60 s | worker | 10 s | 1 | high | none | — | read-only | n/a |
| LLD-R0-JOB-006 | `audit.chain.scheduler` (dirty tenants, sweep) | platform | scheduler 1 s | worker | 5 s | 1 | high | none | — | stateless | n/a |
| LLD-R0-JOB-007 | `audit.chain.tenant` | platform | JOB-006 | worker | 10 s | 10 / 1 | high | std | platform.dlq | head lock | safe |
| LLD-R0-JOB-008 | `audit.export.tenant` (daily 02:00 IST) | exports | scheduler | worker | 120 s per 50 000 rows chunk | 4 / 1 | low | std | exports.dlq | `audit_exports UNIQUE(tenant, from_seq)` + WORM key per range | safe |
| LLD-R0-JOB-009 | `audit.platform.chain_export` | platform | scheduler 5 s / daily | worker (`control_rw`) | 30 s | 1 | normal | std | platform.dlq | head row | safe |
| LLD-R0-JOB-010 | `storage.scan` | documents | consumer of EVT-019 | doc-worker | 120 s | 4 per pod / 2 per tenant | normal | std | documents.dlq | status predicate | safe |
| LLD-R0-JOB-011 | `workflow.timer.fire` (BullMQ delayed, jobId = timer id) | platform | workflow runtime post-commit | worker | 10 s | 20 / 4 | normal | std | platform.dlq | timer status predicate | safe |
| LLD-R0-JOB-012 | `workflow.sweep` (timers due but not fired; stuck instances `last_progress_at` > SLA) | platform | scheduler 60 s per tenant | worker | 10 s | 4 / 1 | low | std | platform.dlq | predicate | safe |
| LLD-R0-JOB-013 | `notification.dispatch` | notifications | consumers / NotificationFacade post-commit | worker | 30 s | 50 / 10 | normal (critical=high) | std | notifications.dlq | row claim; provider idempotency key | safe for IN_APP/PUSH; EMAIL at-least-once |
| LLD-R0-JOB-014 | `notification.cleanup` (retention) | notifications | scheduler daily | worker | 30 s | 2 / 1 | low | std | notifications.dlq | predicate | safe |
| LLD-R0-JOB-015 | `storage.expire_sweep` | platform | scheduler hourly per tenant | worker | 30 s | 2 / 1 | low | std | platform.dlq | predicate | safe |
| LLD-R0-JOB-016 | `control.provisioning.step` / `control.transition.deferred` / `control.reconcile` | platform | control-plane | worker (`control_rw` + envelope for tenant step) | 60 s | 2 / 1 | normal | std | platform.dlq | step CAS | safe |
| LLD-R0-JOB-017 | `control.killswitch.probe` | platform | scheduler 10 s `[ASSUMPTION]` | worker | 10 s | 1 | high | none | — | probe tenant only | n/a |
| LLD-R0-JOB-018 | `crypto.hmac.reindex` | platform | operator | worker | 60 s per 1 000 rows | 1 / 1 | low | std | platform.dlq | version column | safe |
| LLD-R0-JOB-019 | `crypto.kms.telemetry` | platform | scheduler hourly | worker | 30 s | 1 | low | std | platform.dlq | read-only | safe |
| LLD-R0-JOB-020 | `identity.revoke_sessions` | platform | EVT-001 (SECURITY_LOCK), EVT-007 | worker | 30 s | 4 | high | std | platform.dlq | IdP revoke is idempotent | safe |
| LLD-R0-JOB-021 | `storage.provider.probe` | platform | scheduler daily, API-065 | worker | 60 s | 1 | low | std | platform.dlq | probe object key per run | safe |
| LLD-R0-JOB-022 | `db.partition.check` | platform | scheduler daily | worker (`platform_ro` catalog read) | 10 s | 1 | low | none | — | read-only | n/a |
| LLD-R0-JOB-023 | `workflow.on_user_deactivated` (re-resolve OPEN tasks) | platform | EVT-007 | worker | 30 s | 4 / 1 | normal | std | platform.dlq | inbox | safe |
| LLD-R0-JOB-024 | `authz.cache.invalidate` | platform | EVT-007, EVT-008, EVT-010 | worker | 5 s | 10 | high | std | platform.dlq | inbox; bumps version key | safe |
| LLD-R0-JOB-025 | `storage.object.delete_provider` | documents | SO-06 | doc-worker | 30 s | 4 | low | std | documents.dlq | provider delete idempotent | safe |

Per-tenant concurrency caps are enforced with BullMQ group/rate keys `t:{tenantId}` on `exports`, `imports`, `payroll` [BP] §5.4 (R0 uses `exports` for JOB-008).

**Operation classification**

| Class | Operations |
|---|---|
| MUST be synchronous | authentication, authorization, TenantGuard, idempotency reservation, entitlement/quota checks, business writes + outbox append + audit staging (same TenantTx), status transition commit, upload initiate/complete bookkeeping |
| MAY be asynchronous | event delivery, audit chaining and export, notifications, malware scan and promotion, IdP session revocation, cache invalidation fan-out, provisioning steps, telemetry |
| MUST NOT be duplicated | outbox publication per consumer (job id), inbox handling (unique), audit `seq` assignment (head lock), tenant status transitions (CAS), approval execution (status predicate), object promotion (status predicate), provisioning steps (CAS + natural keys) |

---

# 10. Cache

| Cache Key | Payload | Encryption | TTL | Invalidation | Consistency | Stampede Protection | Negative Cache | Fallback |
|---|---|---|---|---|---|---|---|---|
| process LRU `status:{tid}` | `{status, statusVersion}` | n/a (Class C) | 2 s [BP] §2.3 | pub/sub `ctl:tenant-status` evicts | ≤ 2 s stale | single-flight per tid | no | `redis-control` |
| `t:{tid}:status` (redis-control) | `{status}:{version}` | no | none (written on change) | overwritten on commit | source = DB | — | no | DB via `platform_ro`; reads may use ≤ 30 s stale copy; writes fail closed [BP] |
| `t:{tid}:ent` (redis-control) | entitlement bitmap + version | no | none; rebuilt on EVT-003 and on miss | EVT-003 | eventual (seconds) | single-flight rebuild | no | DB (`platform_ro`); if both fail → deny paid modules (fail closed) |
| process LRU `authz:{tid}:{uid}` | permission set with scopes | in-memory only | 60 s `[ASSUMPTION]` | version key `t:{tid}:authzver` bump (JOB-024) checked per request (redis-cache GET) | ≤ 1 request after bump | single-flight | no | DB |
| `t:{tid}:authzver` (redis-cache) | integer | no | none | INCR on EVT-007/008/010 | — | — | — | if Redis down: process TTL 60 s bounds staleness |
| `t:{tid}:cfg:{ns}:v{n}` (redis-cache) | resolved config map | no (config has no PII) | 300 s | version `t:{tid}:cfgver` (redis-control) INCR on EVT-013 | versioned keys ⇒ no stale read after bump seen | single-flight | no | DB |
| `t:{tid}:storagecfg` (process) | storage config | no | 30 s [BP] §3.4.2 | EVT on config change (R2b) | ≤ 30 s | single-flight | no | DB (`platform_ro`) |
| process `crypto:dek` (ESDK caching CMM) | plaintext DEKs | in memory only, never Redis | ≤ 300 s, message/byte limits | expiry | — | ESDK internal | no | KMS |
| process `crypto:hmac:{tid}:{class}:{ver}` | unwrapped HMAC key | memory only, zeroized on eviction | 300 s | expiry; key status change | — | single-flight | no | KMS Decrypt |
| process `jwks:{issuer}` | JWKS | no | 10 min; refetch on unknown `kid` (≤ 1 per 30 s) | rotation | — | single-flight refresh | unknown kid negative 30 s | stale JWKS up to 1 h if IdP down |
| `rl:{scope}:{id}:{window}` (redis-cache) | sliding-window counters [BP] §11.2 | no | window | n/a | approximate | — | — | reads degrade open, auth endpoints closed [BP] |
| `webhook:{provider}:{eventId}` (redis-cache) | seen marker | no | 24 h | n/a | — | — | — | inbox unique constraint is authoritative |
| `ctl:idem:{operatorId}:{key}` (redis-control) | control-plane idempotency record | no (Class C) | 24 h | n/a | — | — | — | if unavailable: control writes rejected (fail closed) |

Rules: all Redis keys tenant-prefixed `t:{tenantId}:` except platform keys (`ctl:`, `q:`, `rl:` which embed the tenant id where applicable) [BP] §5.3; no Class A/B value is ever cached in Redis; caches are never authoritative for correctness (status writes fail closed; quota and payroll correctness come from DB rows [BP] §1.5).

---

# 11. Workflows, Notifications, Files, Search & Integrations

## 11.1 Workflow (PA-06)

```text
Trigger (module calls WorkflowFacade.start in its TenantTx / user decision API-041 / timer JOB-011)
→ Validation (state, version, SoD) → AuthZ (assignee/delegate/queue) → State Transition (§5.2.5, instance row lock)
→ Persistence (tasks, timers, instance events) → Event (EVT-014..018 via outbox) → Notification (NotificationFacade in same tx)
→ Audit (AuditFacade in same tx)
```

**Publish-time validation** [BP] §3.3 (API-036/037): (1) Zod schema; (2) every edge endpoint exists; `start` exists; (3) **cycle detection** — Tarjan SCC on the graph; any SCC of size > 1 or self-loop → error; (4) **depth** — longest path from `start` in hops ≤ 10; (5) **reachability** — every node reachable from `start`; (6) **terminal** — every node can reach an `end` node, and ≥ 1 `end` exists; (7) condition nodes have exactly one TRUE and one FALSE edge; approval nodes have APPROVE and REJECT edges; `parallel_split` has ≥ 2 outgoing edges and a matching `join` dominating all branches; (8) CEL/JSONLogic expressions compile against the subject's declared context schema; (9) `action.handler` registered in `WorkflowActionRegistry`; (10) `notify.templateKey` exists. The report is stored in `validation_report`; publish stores `graph_sha256`.

**Conditions:** CEL via `cel-js` (no host functions except `size`, `has`, string/number comparison, `timestamp`/`duration` helpers) or JSONLogic (`json-logic-js` with custom operations disabled); evaluation budget 10 ms and 1 000 steps; `eval`/`Function()` prohibited by ESLint + CSP [BP] §3.3. Numbers from context are decimal strings compared via a `decimal()` helper (no float money).

**Approver resolution** at activation [BP] §3.3: candidate from node rule (`ROLE_IN_SCOPE` → users holding the role in the scope resolved from the subject; `MANAGER` → `ApproverResolverPort.manager(subjectPersonId, levels)` (R1 implementation; R0 returns none → fallback); `USER`; `QUEUE`). For each candidate: skip if DEACTIVATED/SUSPENDED, if on leave or out of office (`AvailabilityPort`, R1; R0 always available), or if candidate = requester (SoD). Fallback chain: **active delegation** (`app.delegations`) → **manager's manager** (`ApproverResolverPort`) → **HR queue**. Each step is appended to `resolution_trace` and a `APPROVER_RESOLVED` instance event [BP] "records the resolution in the request timeline".

**Delegation:** a delegate acting on a task records `decided_by = delegate`, `decided_on_behalf_of = delegator`; delegation never grants other permissions.

**SoD:** requester ≠ approver on every approval node; the same user cannot decide two sequential approval nodes of the same instance when the node declares `distinctFromPrevious: true` (graph flag, default false) `[LLD-DECISION]`.

**Timers:** on task creation with `slaHours`, insert `workflow_timers(SLA, due_at)` in the TenantTx and, post-commit, `queue.add('workflow.timer.fire', …, {delay, jobId: timerId})`. JOB-012 sweeps `status='SCHEDULED' AND due_at < now() - 60 s` (lost delayed jobs) and stuck instances (`last_progress_at` older than the largest SLA on the path, default 72 h `[ASSUMPTION]`) → alert `workflow_stuck_total` [BP] "stuck-request sweeper alerts".

**Retry/compensation:** action-node failures retry with the std policy; after 8 failures the instance becomes FAILED (WF-07) and an admin can retry (WF-08). R0 workflows do not orchestrate cross-module sagas; compensation is the owning module's responsibility on `workflow.instance.completed(outcome=FAILED|CANCELLED)`.

**Idempotency:** decisions use `Idempotency-Key` + task `version`; timers fire at most once (status predicate); activation uses the `(instance, node, activation_no)` unique key.

**Dry-run simulator** (API-038): executes the graph in memory against synthetic `context` and scripted `decisions[]`, using the real validator and condition engine, no DB writes, no notifications; returns a step trace.

## 11.2 Notifications (PA-07)

| Aspect | Design |
|---|---|
| Channels | `EMAIL` (provider port `EmailPort`, vendor OPEN-R0-03), `PUSH_WEB` (VAPID; keys in secret store), `IN_APP` (rows only) |
| Templates | `ref.notification_templates` defaults (EN/HI) + tenant overrides; logic-less Mustache; variables whitelisted per template; HTML email is escaped by default |
| Localization | recipient `persons.locale` → tenant default → `en` |
| Preferences | `NotificationPreferencePort` (R0 default: all on; `critical` templates ignore preferences); PA-08 in R1 |
| Deduplication | `UNIQUE (tenant_id, dedupe_key, channel)`; producers derive `dedupe_key` from the causing event/task id |
| Retry | std policy per row (`attempts`, `next_attempt_at`); provider 4xx (invalid address) → FAILED without retry |
| Status | §5.2.6; provider delivery/bounce callbacks are R1 (webhook adapter) — R0 records SENT |
| Rate limit | per tenant per channel token bucket in `redis-cache` (`t:{tid}:rl:notify:{channel}`), defaults 600/min EMAIL `[ASSUMPTION]`; excess stays QUEUED |
| Capability | `OUTBOUND_NOTIFY_NONCRITICAL` mode applied at dispatch (status may change between request and send) |
| Failure | FAILED → metric + DLQ only for systemic errors; per-message failures visible in API-044 |
| Audit | template override changes and channel config changes audited; individual sends are operational logs, not audit |
| PII | variables encrypted at rest (KEK-A); emails never contain Class B values (payslips are links, [BP] §6.5 rule applies from R2a) |

## 11.3 Files (PA-21)

```text
Initiate (API-047) → Validation (purpose, size, declared type, quota) → Upload
  PUBLIC: client PUT to presigned quarantine URL
  A/B:    client PUT to API-048 → api streams through ESDK encrypt (KEK-class, context {tenant, class, purpose:'object', objectId}) → provider multipart PUT to quarantine
→ Complete (API-049) → DocumentUploadedEvent (EVT-019) → Malware Scan (JOB-010, doc-worker)
→ Verify (decrypt stream in memory; SHA-256 of plaintext = declared; magic-byte type ∈ purpose allowlist; ClamAV clamd INSTREAM clean)
→ Object Storage (copyObject quarantine → final key, deleteObject quarantine) → Metadata (status PROMOTED, scan VERIFIED)
→ Processing / OCR / Extraction (R3+, consumers of EVT-019/020) → Persistence (owning module links object id) → Audit
```

| Control | Rule |
|---|---|
| MIME validation | declared `contentType` must be in `ref.upload_purposes.allowed_types`; verified again by magic bytes (`file-type` library) on plaintext in doc-worker; mismatch → REJECTED `TYPE_MISMATCH` |
| Size | `size ≤ max_bytes` (purpose); PUBLIC presign pins `content-length-range`; A/B stream aborts at declared length + 1 |
| Checksum | client SHA-256 of plaintext required at initiate [BP] §3.4.4; verified server-side on plaintext; platform stores its own SHA-256, never relies on ETags [BP] §3.4.2 |
| Quarantine | separate bucket, lifecycle 7 days, not downloadable; INFECTED objects deleted after metadata update; security alert |
| Signed URLs | presigned PUT/GET TTL ≤ 300 s, type and length pinned [BP]; A/B downloads only via authenticated streaming endpoint API-051 [BP] §3.4.4 rule 3 |
| Object keys | `{tenant_id}/{yyyy}/{mm}/{object_id}`; server-generated; write-once; never exposed [BP] §3.4.3 |
| Caching | `Cache-Control: private, no-store` on every private response; CDN only for the public bucket [BP] §3.4.4 rule 4 |
| Retention | per purpose `retention_record_type`; deletion execution of expired classes is R2b (PA-24); R0 deletes only on owner request (SO-06) and quarantine expiry |
| Deletion | soft (status DELETED) then provider delete (JOB-025); legal hold blocks both |
| Retries | scan std policy; scanner unavailable → job retries, object stays QUARANTINED (never auto-promoted) |
| Provider credentials | per bucket, secret store, rotated ≤ 90 days [BP] §3.4.4 rule 5 |
| Malware scanner | `IMalwareScanner` port, ClamAV implementation in `doc-worker`, signatures refreshed by `freshclam` sidecar hourly; signature age > 24 h → readiness fails and alert (CONF-R0-18) |

## 11.4 Search

`N/A — R0 has no searchable business entity.` Contract for R1 [BP] §5.1, §3.3: PostgreSQL full-text search inside TenantTx (RLS), ABAC trimming applied in the query (scope predicates), keyset pagination, `jsonb_path_ops` GIN only on the directory table. Org-unit and user lists in R0 use b-tree prefix filters on `code`/status.

## 11.5 Integrations / Webhooks

| Integration | Port / adapter | Direction | Auth / security | Retry & limits |
|---|---|---|---|---|
| Managed IdP (OPEN-R0-02) | `IdentityProviderPort` / `adapters/idp-<vendor>` | out (management API), in (OIDC tokens, webhook) | management credentials in secret store; OIDC per §5.4.2 | std retry for management calls (JOB-020); honour `Retry-After`; 429 → backoff |
| IdP event webhook | `WebhookIngress` provider `idp` | in | vendor signature (HMAC or JWS) verified first; timestamp tolerance ±300 s; event id replay protection (redis 24 h + inbox) | always 200 after verification; processing async |
| SCIM | `/scim/v2` | in | credential mapping (ADR-005) | `T` rate tier; bulk ops not supported (`/Bulk` 501) |
| AWS KMS | `KmsPort` / `adapters/kms-aws` | out | IAM role per deployable; key policy denies platform human principals Decrypt [BP] §2.7 | SDK retry (standard mode, 3) + ESDK cache; `ThrottlingException` metric + alert [BP] §11.5 |
| Object storage | `IStorageProvider` / `adapters/storage-s3compat` | out | per-bucket credentials | SDK retry 3; multipart resume for > 16 MiB |
| ClamAV | `IMalwareScanner` / `adapters/clamav` | local socket | no network egress | job retry |
| Email / push | `EmailPort`, `WebPushPort` (vendor OPEN-R0-03) | out | API key in secret store; India-region-capable vendor | std retry; provider 429 → `Retry-After` |
| OTel backend | `otel-exporter` (OTLP) | out | mTLS / token | exporter queue; drop-oldest on overflow (telemetry is not a record) |

**Outbound egress (SSRF-safe)** `[DERIVED]` from §3.2 rule 3: all outbound HTTP goes through `EgressClient` with a per-integration host allowlist, DNS resolution pinned and re-checked, private/link-local/metadata ranges blocked (RFC 1918, 169.254.0.0/16, ::1, fc00::/7), redirects not followed across hosts, timeouts (connect 3 s, total 10 s), response size limit 10 MiB. SAML metadata URLs (API-013) use it.

**Token vault:** provider secrets in the managed secret store; per-tenant secrets (R1+) keyed `tenants/{tenantId}/{integration}`; access tokens cached in memory with **single-flight refresh** (one refresh per key per process; others await).

**Outbound tenant webhooks:** R1 (PA-10) — not in R0.

---

# 12. Domain-Specific Deep Dives

## 12.1 Frontend (R0 surface)

R0 ships only the screens needed to operate R0 features [DERIVED from §8.3 scope]: Tenant Admin setup and the Super-Admin console. Employee self-service, inbox and the PWA are R1.

| Aspect | Design |
|---|---|
| Structure | `apps/web` (Vite, React 19, TypeScript 5); feature folders `features/{identity,authz,org,config,workflow,notification,files,audit}` + `console/*`; shared `packages/ui` (shadcn/ui, Tailwind) |
| Routes | `/login/callback`; `/admin/users`, `/admin/roles`, `/admin/org/{entities,units,locations,cost-centres}`, `/admin/config/{namespace}`, `/admin/custom-fields`, `/admin/workflows/:id` (designer: form-based node editor + graph preview, validation report, simulator), `/admin/notifications/templates`, `/admin/audit`; `/console/tenants`, `/console/tenants/:id`, `/console/approvals`, `/console/flags`, `/console/storage`, `/console/kms`, `/console/dlq` (separate login with platform realm) |
| Server state | TanStack Query; query keys `[tenantId, resource, params]`; cache cleared on tenant/session change |
| UI state | Zustand (shell, theme, locale); no server data in Zustand |
| Form state | React Hook Form + Zod schemas imported from `packages/contracts` (same validation as API) |
| Session | access token in memory only; refresh via cookie (API-002); idle 30 min `[ASSUMPTION]` → refresh stops; on 401 `AUTH_STEP_UP_REQUIRED` → re-auth flow |
| Optimistic updates | none for audited admin writes; only for non-ledger UI state [BP] §5.1 |
| Permission-aware UI | menu and actions rendered from `/api/v1/me.permissions`; hidden actions are convenience only — the server enforces [master prompt invariant 11] |
| Capability banner | tenant status from `/me`; RESTRICTED/LOCKED banners; write buttons disabled when capability WRITE ≠ ALLOW |
| Accessibility | WCAG 2.2 AA (axe checks in CI) [BP] §11.9; keyboard-complete designer (form editor; graph canvas is a visual aid) |
| i18n | all strings as keys (EN, HI) from Day 1; key-coverage CI check [BP] §6.7, §11.9 |
| Loading/empty/error | standard `QueryBoundary` showing problem `title`/`detail` and `correlationId`; retry for retryable codes only |
| Performance | route-level code splitting; lists use cursor pagination; ≤ 3 clicks for primary admin tasks [BP] §5.1 |
| Security | CSP `default-src 'self'`; no `eval`; Trusted Types; SameSite=Strict cookies; no tokens in localStorage |

### Mobile

`N/A — R0`. Mobile (React Native, encrypted SQLite, offline punch) starts in R3 [BP] §5.1, §8.3.

## 12.2 Payroll & Financial Precision

`N/A — no payroll feature in R0.` Contracts R0 freezes for R2a: TenantTx ≤ 5 s and the long-work pattern (ADR-001); `MoneyString` type and the ESLint `no-money-number` rule (CONF-R0-02) active from R0; `NUMERIC(15,4)` / `NUMERIC(20,4)` / `NUMERIC(10,4)` column conventions; `PeriodStateFacade.stateFor(tenant, entityId, period)` returning `OPEN` until R2a; queue class `payroll` reserved with per-tenant caps; `PayrollRunStateFacade.hasRunInFlight(tenant)` returning `false` until R2a (used by TL-05 deferral).

## 12.3 AI / LLM / RAG

`N/A — R0.` `[FUTURE — R3/R5]` reserved contracts only: EVT-019 carries `classification`, `piiFlags`, `aclRoles`, `ownerPersonId` for future indexing [BP] §6.4; queue class `ai` reserved; Gate 11 applies from the first AI feature. No LLM call exists in R0.

---

# 13. Security, Authorization, Classification & Audit

## 13.1 RBAC/ABAC

Permission catalog (R0, `ref.permissions`; scopes: T=TENANT, E=LEGAL_ENTITY, U=ORG_UNIT, L=LOCATION, C=COST_CENTRE, S=SELF):

| Permission | Class max | Step-up | Scopes | TENANT_ADMIN | HR_ADMIN | HR_VIEWER | MANAGER | EMPLOYEE | AUDITOR | WORKFLOW_DESIGNER |
|---|---|---|---|---|---|---|---|---|---|---|
| identity.user.read | C | no | T,E,U,L | ✓ | ✓ | ✓ | — | — | ✓ | — |
| identity.user.invite | C | no | T,E,U | ✓ | ✓ | — | — | — | — | — |
| identity.user.manage | C | yes | T,E,U | ✓ | ✓ | — | — | — | — | — |
| identity.scim.manage | C | yes | T | ✓ | — | — | — | — | — | — |
| identity.sso.manage | C | yes | T | ✓ | — | — | — | — | — | — |
| authz.role.read | C | no | T | ✓ | ✓ | — | — | — | ✓ | — |
| authz.role.write | C | yes | T | ✓ | — | — | — | — | — | — |
| authz.assignment.read | C | no | T,E,U | ✓ | ✓ | — | — | — | ✓ | — |
| authz.assignment.write | C | yes | T,E,U | ✓ | ✓ (non-admin roles only, enforced by `assignable_by`) | — | — | — | — | — |
| org.entity.read / org.unit.read / org.location.read / org.cost_centre.read | C | no | T,E,U,L | ✓ | ✓ | ✓ | ✓ (S scope: own unit) | ✓ (read own unit/location) | ✓ | ✓ |
| org.entity.write / org.unit.write / org.location.write / org.cost_centre.write | C | no | T,E,U,L | ✓ | ✓ | — | — | — | — | — |
| config.entitlement.read | C | no | T | ✓ | ✓ | — | — | — | ✓ | — |
| config.value.read | C | no | T,E,L,U | ✓ | ✓ | ✓ | — | — | ✓ | ✓ |
| config.value.write | C | no | T,E,L,U | ✓ | — | — | — | — | — | — |
| config.custom_field.write | C | no | T | ✓ | ✓ | — | — | — | — | — |
| workflow.definition.read | C | no | T | ✓ | ✓ | — | — | — | ✓ | ✓ |
| workflow.definition.write | C | no | T | ✓ | — | — | — | — | — | ✓ |
| workflow.definition.publish | C | yes | T | ✓ | — | — | — | — | — | ✓ |
| workflow.instance.read | C | no | T,E,U | ✓ | ✓ | ✓ | — | — | ✓ | — |
| workflow.instance.cancel / workflow.instance.retry | C | no | T,E,U | ✓ | ✓ | — | — | — | — | — |
| workflow.queue.read | C | no | T,E,U | ✓ | ✓ | — | — | — | — | — |
| workflow.delegation.manage | C | no | T,E,U | ✓ | ✓ | — | — | — | — | — |
| notification.template.read / notification.template.write / notification.channel.write | C | no | T | ✓ | ✓ / ✓ / — | — | — | — | — | — |
| notification.log.read | C | no | T | ✓ | ✓ | — | — | — | ✓ | — |
| audit.event.read | B | yes | T | ✓ | — | — | — | — | ✓ | — |
| audit.event.read_ip | B | yes | T | — | — | — | — | — | ✓ | — |
| audit.event.verify | C | no | T | ✓ | — | — | — | — | ✓ | — |
| storage.object.delete | A | no | T,E,U | ✓ | ✓ | — | — | — | — | — |
| data.class_a.read | A | no | T,E,U,L,S | ✓ | ✓ | — | — | ✓ (S) | — | — |
| data.class_b.read | B | yes | T,E,U,S | — | — | — | — | ✓ (S) | — | — |

Self-service permissions (own profile, own tasks, own delegations, own notifications, push subscriptions) are implicit for every ACTIVE user with scope SELF.

SoD seeds (`ref.sod_rules`): **SOD-001** `authz.assignment.write` × `audit.event.read_ip` — role administration and forensic IP access are separated (AUDITOR holds the latter, TENANT_ADMIN the former) `[LLD-DECISION]`; **SOD-002** `workflow.definition.publish` × `audit.event.verify` may be held together only by `TENANT_ADMIN`. Custom roles violating a rule are rejected (`AUTHZ_SOD_VIOLATION`). Runtime SoD: requester ≠ approver (§11.1); no self-grant (DB CHECK).

Field access: DTO field annotations + `data.class_*` permissions (§7.2). Break-glass: none in R0 [BP] §2.7 (PA-16, R2b). Platform operators have no `app` grants.

## 13.2 Data Classification

| Element | Class | Storage | Encryption/KMS | Rotation | Access | Retention | Deletion | Logging | Analytics | Cache | AI | External Transfer |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Person display name, email, phone (`persons`, `person_pii`) | A | PostgreSQL | ESDK, KEK-A, per-record context; blind index HMAC-A | KMS annual; HMAC versioned | `data.class_a.read` or self | `profile_contact` (seed: employment duration) | crypto-shred KEK-A at offboarding+30 d (R2b) | masked by logger | never (ciphertext) | never in Redis | none in R0 | IdP holds login email (subprocessor register) |
| Login email blind index (`user_accounts`) | A | PostgreSQL | HMAC-A | versioned + reindex | system only | as above | shred with HMAC-A | never logged | no | no | no | no |
| Location address | A | PostgreSQL | KEK-A | as above | `data.class_a.read` | C entity life | with entity | masked | no | no | no | no |
| Class A/B objects | A/B | object storage | ESDK client-side, class KEK | KMS annual | owner module + class permission | per purpose | R2b | metadata only | no | no edge cache | no | provider holds ciphertext only [BP] |
| Audit chain rows | B | PostgreSQL (partitioned) + WORM S3 | IP encrypted KEK-B; export file KEK-B | — | `audit.event.read` (step-up) | 8 y seed | KEK-B shred at expiry (R2b) | audit stream separate from logs | no | no | no | WORM mirror India only |
| Workflow history | B | PostgreSQL | none (IDs/Class C facts only by rule) | — | workflow permissions | 8 y seed | R2b | — | replica read models (R1) | no | no | no |
| Notification variables | A | PostgreSQL | KEK-A | — | system; recipient sees rendered | 90 d [ASSUMPTION] | JOB-014 | never | no | no | no | email provider receives rendered content (subprocessor) |
| Idempotent responses | A | PostgreSQL | KEK-A | — | same actor | 24 h | JOB-004 | no | no | no | no | no |
| Tenant registry, entitlements, quotas, flags, platform audit, routing, provider registry, key inventory | C | PostgreSQL control | none / wrapped secrets | — | operators by role | 7–8 y seed | platform policy | yes (no PII) | yes | redis-control (status, bitmap) | no | no |
| Org structure, roles, config, custom-field definitions | C | PostgreSQL app | none | — | permissions | tenant life | with tenant purge | yes | yes (replica) | yes | no | no |
| Secrets (envelope HMAC keys, provider credentials, IdP management credentials) | C (secret) | managed secret store | KMS-backed store | ≤ 90 d [BP] §5.5 | deployable IAM roles only | until replaced | rotation | never | no | memory only | no | no |

Sensitive fields never appear in filters, sort keys, `expand`, logs, metrics labels, traces, analytics or error messages; blind indexes are the only searchable form (exact match).

## 13.3 Threat Model

| ID | Threat | Asset | Trust boundary | Attack path | Control | Detection | Response | Residual risk |
|---|---|---|---|---|---|---|---|---|
| LLD-R0-SEC-001 | Tenant escape | All tenant data | api/worker → DB | forged `tenantId` in body/header; missing tenant filter; job without context | tenant only from verified sources; forced RLS; composite FKs; envelope HMAC; Gate 1/13 | RLS denial metric; envelope-invalid alerts; isolation suite in CI | Sev 1 data-exposure runbook [BP] §11.10 | Low |
| LLD-R0-SEC-002 | Privilege escalation | Roles, assignments | user → authz | self-grant; custom role with admin perms; stale cache | no self-grant CHECK; SoD; step-up on assignment; cache versioning; last-admin guard | audit on every grant; anomaly alert on admin grants | revoke + session revoke | Low |
| LLD-R0-SEC-003 | CSRF | Session refresh, state changes | browser → api | cross-site POST using cookie | access token in memory (Bearer, not cookie) for APIs; refresh cookie SameSite=Strict + double-submit CSRF | `AUTH_CSRF_FAILED` metric | block | Low |
| LLD-R0-SEC-004 | XSS | Tokens, admin UI | browser | template/custom-field label injection | React escaping; CSP + Trusted Types; Mustache escaping; label length limits | CSP report endpoint | patch | Low |
| LLD-R0-SEC-005 | SSRF | Internal network, cloud metadata | api → internet | SAML metadata URL; future webhooks | `EgressClient` allowlist, private ranges blocked, DNS re-check | egress deny metric | block + review | Low |
| LLD-R0-SEC-006 | SQL injection | DB | api → DB | raw SQL | Prisma bound params; `$queryRaw` tagged templates only; `$queryRawUnsafe` banned by lint except constant literals | SAST | patch | Low |
| LLD-R0-SEC-007 | Command injection | doc-worker | worker → OS | file names/types passed to scanner | clamd socket protocol (no shell); no `child_process` in api/worker (lint) | SAST | patch | Low |
| LLD-R0-SEC-008 | Malicious files | Users, storage | client → storage | malware, polyglot, oversized | quarantine; ClamAV; magic-byte check; size pin; never served before VERIFIED; `Content-Disposition: attachment` for downloads | INFECTED alert | delete + notify uploader admin | Medium (zero-day malware) |
| LLD-R0-SEC-009 | Webhook replay / forgery | Identity state | IdP → api | replayed or forged event | signature, ±300 s timestamp, event-id dedupe, mapping lookup after signature | signature-failure metric | block source | Low |
| LLD-R0-SEC-010 | Credential leakage | SCIM tokens, envelope keys, provider secrets | CI/logs/repo | secrets in code/logs | secret store; secret detection in CI; logger masking; SCIM tokens hashed; shown once | secret-scan alerts; CloudTrail | rotate | Low |
| LLD-R0-SEC-011 | Rate abuse / brute force | Auth, APIs | internet → api | credential stuffing via IdP flows; API floods | WAF; §11.2 tiers; auth endpoints fail closed if limiter down | 429 metrics | block IP/tenant | Low |
| LLD-R0-SEC-012 | Prompt injection | — | — | — | `N/A — no AI in R0` | — | — | n/a |
| LLD-R0-SEC-013 | Exfiltration by insider/platform staff | Tenant data | operator → DB/KMS | standing access, console abuse | no `app` grants for platform roles; KMS policy denies platform principals Decrypt; no break-glass in R0; platform audit chained + WORM | CloudTrail alerts on KMS grants [BP] §2.7 | Sev 1 | Low |
| LLD-R0-SEC-014 | Kill-switch bypass | Locked tenants | api/worker | stale cache; Redis outage | 2 s TTL; writes fail closed; refresh-token revocation; 5-min access tokens | synthetic probe SLO | page on-call | Low |
| LLD-R0-SEC-015 | Audit tampering | Audit chain | app_rw → DB | update/delete rows; delete pending rows before chaining | REVOKE + trigger; hash chain; WORM export; chain verification; pending lag alert | `EMS_LEDGER_IMMUTABLE` alert; verification failures | Sev 1 | Medium (compromised app could drop pending rows within seconds) |

## 13.4 Audit

| Field | Source |
|---|---|
| actor | `actor_type` + `actor_id` (user account id, `system:<job>`, `scim:<credential prefix>`, `webhook:<provider>`, operator id) |
| tenant | `tenant_id` |
| action | `module.resource.verb` (e.g. `authz.assignment.grant`, `org.unit.move`, `identity.user.read_sensitive`) |
| entity / entity ID | `resource_type`, `resource_id` |
| before / after | `before_hash`, `after_hash` (HMAC-SHA256 with AUDIT-B key over JCS state; values stay in the owning module) — CONF-R0-12 |
| timestamp | `at` (event time), `chained_at` |
| correlation | `correlation_id` |
| source | `source_channel` |
| IP / device | `client_ip_enc` (KEK-B), `user_agent_sha256` |
| reason | `reason` (required for status transitions, admin overrides, deactivations, sensitive exports) |

**Immutability:** REVOKE UPDATE/DELETE/TRUNCATE + triggers [BP] §1.4; hash chain `hash = SHA-256(prev_hash ‖ JCS(row without hash/prev_hash/chained_at))`; genesis `prev_hash = 0^32`. **Export:** daily NDJSON to WORM (JOB-008) with manifest and head hash; Object Lock COMPLIANCE; verification job (API-046) recomputes the chain and compares with the last export head. **Retention:** `tenant_audit_chain` 8 y seed (OPEN-R0-06). **Access:** `audit.event.read` (step-up) — and reading audit is itself audited. **Querying:** by resource, actor, time (indexes §6.2.6), max 92-day window, keyset on `seq`. **Redaction:** none needed — no payload values are stored; IP is encrypted and masked unless `audit.event.read_ip`. **Erasure strategy:** audit rows reference ids only; Class A erasure (R2b) does not touch the chain; at retention expiry KEK-B shred makes IPs unreadable and partitions are dropped by the retention job (R2b). **Sensitive reads** [BP] §1.4: unmasked reads of Class A/B fields, `audit.event.read`, file downloads of class A/B — recorded via `recordSensitiveRead` in a separate primary TenantTx (never in read-only/replica transactions). **Platform audit** (Class C, `control.platform_audit_events`): console actions, approvals, transitions, flag/entitlement edits, DLQ replays, probe runs; own chain + daily WORM export (JOB-009).

---

# 14. Observability, Performance, Resilience, DR & Deployment

## 14.1 Observability

| Signal | Design |
|---|---|
| Traces | OpenTelemetry SDK in api/worker/doc-worker; W3C `traceparent` propagated HTTP → outbox payload metadata → BullMQ job data → consumer spans; attributes `tenant_id`, `request_id`, `actor_id` [BP] §11.5 (actor as opaque id), never PII |
| Metrics | OTel metrics → collector (India region, OPEN-R0-03 backend) [BP] §11.4. Key names: `http_server_duration_seconds{route,method,status}`, `tenant_guard_decisions_total{capability,mode}`, `killswitch_propagation_seconds` (probe), `outbox_unpublished_rows{age_bucket}`, `outbox_publish_total{result}`, `relay_lag_seconds`, `queue_depth{queue}`, `queue_lag_seconds{queue}`, `dlq_jobs{queue}`, `dlq_oldest_age_seconds{queue}`, `inbox_duplicates_total{consumer}`, `audit_pending_rows`, `audit_chain_lag_seconds`, `audit_export_last_success_timestamp`, `kms_requests_total{op,result}`, `kms_throttled_total`, `kms_keys_total{class,env}`, `esdk_cache_hit_ratio`, `storage_scan_total{result}`, `storage_quarantine_age_seconds`, `notification_dispatch_total{channel,result}`, `notification_lag_seconds`, `workflow_stuck_total`, `rls_violation_total` (SQLSTATE 42501), `ledger_mutation_attempt_total`, `rate_limited_total{scope}`, `idempotency_replay_total{result}`. Labels never include user ids, emails or tenant names; `tenant_id` appears only on low-cardinality-safe metrics behind exemplars |
| Logs | structured JSON: `{ts, level, msg, service, env, tenant_id, request_id, correlation_id, actor_id, trace_id, span_id, code}`; PII-masking wrapper (patterns: email, phone, PAN, Aadhaar, IFSC/account, JWT) [BP] §1.9; build-failing leak test (TEST-055) |
| Audit stream | separate from application logs (DB chain + WORM) [BP] §5.5 |
| Dashboards | SLO overview; Kill-switch; Eventing (outbox/relay/queues/DLQ); Audit chain; KMS & crypto; Storage pipeline; Notifications; Workflow; Auth & rate limiting |
| SLIs/SLOs | [BP] §11.5 values applicable to R0: API availability ≥ 99.9 %/month; read p95 ≤ 300 ms; write p95 ≤ 500 ms; notification queue lag p95 ≤ 60 s; kill-switch propagation p99 ≤ 5 s; DLQ items older than 1 h = 0 (alert at first). Others (inbox, payroll, payslips, offline sync, billing webhook) start in their releases |
| Alerts | SLO burn (multi-window), DLQ first item, KMS throttling, queue starvation (lag > SLO 5 min), storage-migration failures (R2b) [BP] §11.5; plus R0: audit chain lag > 60 s, audit export missed 26 h, partition runway < 3, `EMS_LEDGER_IMMUTABLE`, `rls_violation_total > 0` in prod, envelope-invalid, INFECTED upload, freshclam signature age > 24 h, provider probe FAIL |
| Synthetic probe | JOB-017: dedicated probe tenant per env; flips status ACTIVE↔RESTRICTED via control-plane service every 10 s `[ASSUMPTION]` on staging/prod, issues signed probe requests (HTTP write, worker job, webhook) and measures commit → first denial; alerts when p99 > 5 s [BP] §2.3 rule 6 |

## 14.2 Performance

| Area | Expectation / mechanism |
|---|---|
| DB queries | every list/query path uses a listed index; query-count assertions in tests (Gate 8 pattern); no N+1 (facades batch by ids) |
| Pagination | keyset only, ≤ 200 [BP] |
| Cache | status/permissions/config cached (Section 10) so the per-request overhead is O(1) Redis round trip in the steady state |
| Async boundaries | everything > 50 ms CPU in workers [BP] §1.7 (scan, export, verification, reindex) |
| Worker scaling | autoscale on CPU and queue depth [BP] §5.2; relay concurrency bounded per tenant (1) |
| KMS | ESDK cache keeps KMS calls per request near zero; bulk jobs warm the cache |
| Benchmarks | none invented; R0 load test validates read p95 ≤ 300 ms, write p95 ≤ 500 ms, kill-switch p99 ≤ 5 s at a load profile defined by the QA squad `[ASSUMPTION — to be set in the R0 test plan]` |

## 14.3 Resilience Matrix

| Failure | Detect | Retry | Fail Fast | Fallback | DLQ | Manual Intervention | Recovery |
|---|---|---|---|---|---|---|---|
| PostgreSQL primary down | readiness probe, connection errors | client retry once; workers std | writes 503 `SYSTEM_TIMEOUT` | Multi-AZ failover; reads on replica only for explicitly read-only endpoints | jobs retry, then DLQ | if failover > RTO | automatic Multi-AZ; replay DLQ |
| redis-control down | client errors | reconnect | **writes fail closed** when status unknown and DB unreachable; with DB reachable, TenantGuard reads DB | DB via `platform_ro`; reads use ≤ 30 s stale status | — | restore | reconnect; republish status keys from DB (startup job) |
| redis-cache down | errors | reconnect | auth endpoints rate limit fail closed | rate limits open for reads; caches bypass to DB | — | — | auto |
| redis-queue down | BullMQ errors | relay keeps rows unpublished (no loss) | enqueue in post-commit fails silently → sweep covers | outbox persists events | — | restore | relay drains backlog |
| Object storage down | adapter errors, probe | SDK retry 3 | upload initiate returns 503 | none (no secondary in R0) | scan jobs retry → DLQ | provider incident | retry/DLQ replay |
| KMS throttled/down | `ThrottlingException`, errors | SDK retry + ESDK cache | 503 `CRYPTO_UNAVAILABLE` for operations needing new DEKs | cached DEKs continue ≤ 5 min | jobs retry | — | auto |
| IdP down | token exchange errors, JWKS fetch fail | retry | login 503 | existing access tokens valid until expiry (≤ 5 min); JWKS stale ≤ 1 h | revoke jobs retry | vendor incident | auto |
| Email/push provider down | 5xx | std retry per notification | — | IN_APP still delivered | after 8 → FAILED + DLQ for systemic | switch vendor (OPEN-R0-03) | replay |
| Worker crash | missing heartbeats, stalled jobs | BullMQ stalled-job recovery | — | leases expire (outbox 30 s, idempotency) | after 8 | — | auto |
| Duplicate events | inbox conflict | — | — | inbox skip | — | — | — |
| Partial failure (post-commit hook) | metrics | sweep | — | outbox sweep / timer sweep / provisioning reconcile | — | — | auto |
| Timeout (TenantTx > 5 s) | Prisma timeout error | caller retry once (HTTP) / std (jobs) | 503 | — | yes | investigate (ADR-001 defect) | fix |
| Network partition api↔DB | errors | retry | 503 | — | — | — | auto |
| Deployment rollback | canary SLO breach | — | — | previous version runs on expanded schema (N-1 compatible) | — | approve rollback | redeploy previous image |
| ClamAV unavailable / stale signatures | readiness, signature age | job retry | — | objects remain QUARANTINED | after 8 | restore scanner | replay |

## 14.4 Disaster Recovery

| Item | Design |
|---|---|
| RPO / RTO | **Blueprint targets (PROPOSED, not approved):** payroll/ledger 5 min / 1 h; general transactional 15 min / 4 h; control plane 5 min / 1 h; Class B objects near zero / 4 h; Class A + public objects 24 h / 8 h; reporting replica 1 h / 24 h [BP] §11.3. Approval: OPEN-R0-01 (business owner, before R0 exit). No other number is used |
| Backups / PITR | managed PostgreSQL automated backups + PITR (window up to 35 days [BP] §2.6) in ap-south-1; cross-region snapshot copy to ap-south-2 [BP] §5.2 |
| Failover | Multi-AZ automatic; regional failover = restore latest copied snapshot + PITR logs in ap-south-2 (runbook RB-DR-02) |
| Cross-region | object storage: Class B mirrored to India WORM target [BP]; audit WORM in ap-south-1 S3 with replication to ap-south-2 bucket `[LLD-DECISION]` |
| Consistency | after restore: control plane first; `tenant_routing` validation; outbox rows unpublished since the restore point are re-published (consumers idempotent); audit chain verification per tenant against last WORM export head; Redis rebuilt from DB (status keys, bitmaps) |
| Verification | quarterly restore drill and twice-yearly regional failover, each with a written post-mortem [BP] §11.3; drill evidence attached to the release record |
| Restore runbooks | RB-DR-01 point-in-time restore; RB-DR-02 regional failover; RB-DR-03 Redis loss; RB-DR-04 storage provider outage; RB-DR-05 KMS key access loss (escalation to AWS) |

## 14.5 Environments / Deployment

| Item | Design |
|---|---|
| Deployables | `api`, `worker` (process groups per queue class + scheduler leader), `doc-worker`, `web` (static) [BP] §5.2; mobile and ML workers N/A in R0 |
| Environments | `local` (docker-compose: PostgreSQL 16, PgBouncer, 3 Redis, MinIO, ClamAV, LocalStack KMS); `preview` `[ASSUMPTION]` ephemeral per PR with synthetic data only, no prod secrets; `dev`; `staging` (production-shaped, anonymised data) ; `prod` [BP] §5.2 |
| Infrastructure | Terraform; ECS Fargate (or equivalent) in ap-south-1; WAF; PgBouncer as a service in front of the primary |
| Secrets | managed secret store (vendor OPEN-R0-03) with rotation ≤ 90 days [BP]; workloads read via IAM role; no secrets in env files or images |
| Key rotation | KMS automatic annual rotation; envelope HMAC keys 90 days with 48 h overlap; HMAC blind-index keys on demand (JOB-018); provider credentials ≤ 90 days |
| Pipeline | build → unit → integration (Testcontainers) → contract → migration rehearsal → RLS/isolation → security scans → image sign → deploy staging → smoke + isolation suite → canary prod (10 % `[ASSUMPTION]` for 30 min) → full |
| Canary / staged rollout | ECS weighted target groups; automated rollback on SLO burn, 5xx rate or `rls_violation_total > 0` |
| Feature flags | operational flags for risky paths (e.g. `storage.s3_aps1.enabled`, `idp.scim.enabled`) with expiry dates |
| Deploy freeze | union of default 25th–3rd window and every active tenant's cut-off window; hotfix path with Engineering Owner approval (CONF-R0-15) [BP] §5.2 |
| Migrations | run as `migrator`, expand before deploy, contract after N-1 is retired |

---

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R0-REM-03

```text
CHECKPOINT

Checkpoint ID: CKPT-R0-P2
Current Release: R0
Completed Sections: 1–14
Pending Sections: 15–20
Pre-allocated IDs: none reserved; allocated in Part 2 — LLD-R0-JOB-001..025, LLD-R0-SEC-001..015
Frozen Decisions: unchanged from CKPT-R0-P1
Open Decisions: unchanged
Conflicts: CONF-R0-19 (registered in Section 16.2)
Next Exact Section: 15. Testing & CI/CD
```

---

# 15. Testing & CI/CD

## 15.1 Test Suite

Tooling `[LLD-DECISION]`: Vitest (unit/property via fast-check), Testcontainers (PostgreSQL 16 + PgBouncer + Redis ×3 + MinIO + ClamAV + LocalStack KMS) for integration, Pact-style contract tests against OpenAPI and event JSON Schemas, Playwright for E2E and axe accessibility, k6 for load. Every test ID below is a CI job or suite tag.

| Test ID | Type | Covers | Pass criteria |
|---|---|---|---|
| LLD-R0-TEST-001 | integration | OIDC code exchange, claim validation (`exp-iat ≤ 300 s`, `tid`, `aud`, `iss`) | invalid claims → 401; valid → session |
| LLD-R0-TEST-002 | integration | refresh rotation, logout, revocation on SECURITY_LOCK | revoked refresh → 401 `AUTH_SESSION_REVOKED` |
| LLD-R0-TEST-003 | API | step-up for flagged permissions | stale `auth_time` / no `mfa` → 401 `AUTH_STEP_UP_REQUIRED` |
| LLD-R0-TEST-004 | contract | `IdentityProviderPort` adapter conformance (SAML config, MFA policy, revoke) against vendor sandbox | all port methods pass |
| LLD-R0-TEST-005 | contract | SCIM 2.0 Users/Groups subset (create, filter `userName eq`, PATCH active, DELETE → DEACTIVATED) and RFC 7644 paging: arbitrary valid `startIndex`, `startIndex` < 1 → 1, `count` 0 and > 200, `totalResults`/`itemsPerPage`/`Resources` correct, SCIM error schema on errors | conformance suite green |
| LLD-R0-TEST-006 | security | SCIM credential: revoked/expired/unknown token, flag off | 401; no tenant context |
| LLD-R0-TEST-007 | security | platform realm separation | tenant JWT on console → 401; platform JWT on tenant API → 401; `platform_ro`/`control_rw` cannot SELECT `app.*` |
| LLD-R0-TEST-008 | unit/property | scope evaluation (TENANT ⊇ ENTITY ⊇ UNIT subtree as-of date; SELF; REPORTS empty) | property: deny unless an assignment covers |
| LLD-R0-TEST-009 | integration | assignment invariants: self-grant CHECK, overlap exclusion (23P01), last admin, SoD rules | rejected with exact codes |
| LLD-R0-TEST-010 | API | field masking by class + unmasked read emits sensitive-read audit | masked w/o permission; audit row present with fields_read |
| LLD-R0-TEST-011 | integration | org effective-dated move, cycle prevention under concurrent moves | no cycle ever persisted |
| LLD-R0-TEST-012 | integration | org tree as of past/future dates | expected snapshots |
| LLD-R0-TEST-013 | DB (Gate 1) | `information_schema`/`pg_class` scan: every `app` table and partition has ENABLE+FORCE RLS, policy `tenant_isolation` with template qual, composite FKs (`tenant_id` first), tenant-leading composite indexes, no grants on partition children; `control` allowlist exact | zero violations |
| LLD-R0-TEST-014 | DB (Gate 1) | replica path: `analytics_ro` in TenantTx sees only its tenant; without GUC zero rows | pass |
| LLD-R0-TEST-015 | isolation | HTTP: tenant id in header/body/query ignored; foreign ids → 404; `tid`/`org_id` mismatch → 401 | matrix §15.2 |
| LLD-R0-TEST-016 | isolation | SCIM path cross-tenant | DENY |
| LLD-R0-TEST-017 | isolation (Gate 13) | envelope: missing, expired (> 24 h), bad HMAC, unknown kid, payloadHash mismatch, tenant ≠ event tenant | permanent fail → DLQ + alert |
| LLD-R0-TEST-018 | isolation | scheduler mints per-tenant envelopes, never opens TenantTx (lint + runtime assertion) | pass |
| LLD-R0-TEST-019 | isolation | webhook: bad signature → 401 + metric; unknown mapping → 200 discard; mapping A cannot act on B | pass |
| LLD-R0-TEST-020 | DB | roles: no role has BYPASSRLS/superuser; `app_rw` has no `control` grants; `platform_ro` has no `app` grants; `migrator` only via CI | catalog assertions |
| LLD-R0-TEST-021 | integration | every tenant has `tenant_routing` + storage config (reconcile job) | 0 orphans |
| LLD-R0-TEST-022 | API | idempotency: replay exact; concurrent → 409; body mismatch → 422; lease takeover; 24 h expiry | pass |
| LLD-R0-TEST-023 | API | ETag/If-Match/412/428 on all IM routes (generated from catalog) | pass |
| LLD-R0-TEST-024 | API/fuzz | RFC 9457 envelope; no SQL/stack/secret leakage (schemathesis-style fuzz) | 0 leaks |
| LLD-R0-TEST-025 | API | rate limits per tier [BP] §11.2; 429 + Retry-After; cache down → reads open, auth closed | pass |
| LLD-R0-TEST-026 | integration | audit chain: 50 concurrent producers × 1 000 events → contiguous seq, valid hashes, verification API green | pass |
| LLD-R0-TEST-027 | DB | audit immutability: UPDATE/DELETE/TRUNCATE as `app_rw` rejected; trigger message raises alert | pass |
| LLD-R0-TEST-028 | integration | sensitive-read audit from read-only and replica paths uses separate primary tx | pass |
| LLD-R0-TEST-029 | integration | WORM export: object lock set, delete denied, manifest head = chain head, re-export idempotent | pass |
| LLD-R0-TEST-030 | integration | platform audit chain + export for console actions | pass |
| LLD-R0-TEST-031 | unit/property | workflow validator: random graphs — cycles, depth > 10, unreachable, no terminal, split/join mismatch rejected | pass |
| LLD-R0-TEST-032 | integration | version pinning: publish v2 while v1 instance in flight → instance continues on v1 | pass |
| LLD-R0-TEST-033 | integration | approver fallback chain (deactivated → delegate → manager's manager stub → HR queue) and trace | pass |
| LLD-R0-TEST-034 | integration | timers: delayed job dropped → sweeper fires once; stuck instance alert | pass |
| LLD-R0-TEST-035 | security/unit | CEL/JSONLogic sandbox: no host access, step budget; simulator performs zero writes | pass |
| LLD-R0-TEST-036 | integration | notification dedupe, retry/backoff, FAILED on permanent 4xx, capability suppression per status | pass |
| LLD-R0-TEST-037 | unit | template escaping (HTML), variable whitelist, locale fallback hi → en | pass |
| LLD-R0-TEST-038 | integration (Gate 3 part) | `@RequireFeature` coverage scan (every non-platform route decorated or allowlisted); bitmap rebuild; Redis+DB down → deny | pass |
| LLD-R0-TEST-039 | integration | quota alerts at 80/100 % once each; concurrent consumption never exceeds limit | pass |
| LLD-R0-TEST-040 | unit/integration | config precedence USER→UNIT ancestors→LOCATION→ENTITY→TENANT→L1→L0; L1 ceiling; downgrade; PII rejected | pass |
| LLD-R0-TEST-041 | integration | custom-field 50-limit under concurrent publish; pii ⇒ not reportable | pass |
| LLD-R0-TEST-042 | integration | tenant lifecycle: every TL row, illegal transitions, R0-blocked TL-08/TL-09, CAS conflicts | pass |
| LLD-R0-TEST-043 | integration (Gate 2) | capability matrix: every (state × capability) mode enforced; PROVISIONED/ARCHIVED/PURGED deny all | pass |
| LLD-R0-TEST-044 | synthetic (Gate 2) | kill-switch propagation p99 ≤ 5 s over HTTP, worker and webhook paths on staging (7 days) | p99 ≤ 5 s |
| LLD-R0-TEST-045 | failure | status undeterminable (Redis + DB unreachable) → writes 503, reads ≤ 30 s stale | pass |
| LLD-R0-TEST-046 | integration | two-person approval: same operator rejected (CHECK), expiry, emergency lock creates review request | pass |
| LLD-R0-TEST-047 | conformance (Gate 10 part) | storage adapter suite on CF-R2, S3 ap-south-1, MinIO; capability probe incl. Object Lock deny-delete | pass on all three |
| LLD-R0-TEST-048 | E2E | upload → scan → promote on CF-R2; EICAR → REJECTED + alert | pass (R0 exit criterion) |
| LLD-R0-TEST-049 | integration | SHA-256 mismatch, magic-byte mismatch → REJECTED; download before PROMOTED → 409 | pass |
| LLD-R0-TEST-050 | security (Gate 10) | presign TTL ≤ 300 s, pinned length/type; `Cache-Control: private, no-store`; provider bytes for A/B are ESDK ciphertext; cross-tenant object id → 404 | pass |
| LLD-R0-TEST-051 | integration | key hierarchy: per-tenant KEK-A/KEK-B created; decrypt with wrong tenant context fails; Class C platform key | pass (R0 exit criterion) |
| LLD-R0-TEST-052 | failure | DEK cache limits honoured; KMS throttling → retries, metric, 503 only after cache miss | pass |
| LLD-R0-TEST-053 | integration | blind index exact match; HMAC key rotation + reindex keeps lookups working | pass |
| LLD-R0-TEST-054 | CI | data dictionary covers every column; unclassified column fails build [BP] §11.6 | pass |
| LLD-R0-TEST-055 | CI | PII log-leak test: known patterns injected → none reach sinks [BP] §1.9 | pass |
| LLD-R0-TEST-056 | integration | KMS telemetry counts keys by class and env; cost estimate uses configured prices only | pass |
| LLD-R0-TEST-057 | integration | OTel spans/logs carry `tenant_id`, `request_id`, `actor_id`; metric labels contain no PII | pass |
| LLD-R0-TEST-058 | unit | alert rules (promtool-style) fire on synthetic series: DLQ first item, SLO burn, KMS throttle, chain lag | pass |
| LLD-R0-TEST-059 | CI policy | PR pipeline contains SAST, dependency, container, secret scans, RLS suite as required checks | pass |
| LLD-R0-TEST-060 | security | images and repo contain no secrets; secret-rotation drill on staging | pass |
| LLD-R0-TEST-061 | CI | `feature-matrix.yml` validator: unique IDs, no dangling deps, no cycles, rules 1–2, capacity budget [BP] §12.3 | pass |
| LLD-R0-TEST-062 | integration | relay: per-aggregate order under concurrency; crash between publish and ack → no loss, no duplicate handling | pass (R0 exit criterion) |
| LLD-R0-TEST-063 | failure | lost work signal → delivered via sweep ≤ 30 s | pass |
| LLD-R0-TEST-064 | integration | inbox de-duplicates redelivered events | pass |
| LLD-R0-TEST-065 | unit/integration (Gate 12) | backoff schedule (5 s × 2, ±20 %), 8 attempts, DLQ + alert | pass (R0 exit criterion) |
| LLD-R0-TEST-066 | integration | DLQ replay re-mints envelope, hides payload, ≤ 3 replays, > 25-day-old jobs need `force` | pass |
| LLD-R0-TEST-067 | contract | event registry: consumers tolerate unknown fields; breaking change without version bump fails | pass |
| LLD-R0-TEST-068 | integration | TenantTx aborts at 5 s; I/O guard throws `SYSTEM_IO_IN_TRANSACTION` | pass |
| LLD-R0-TEST-069 | migration | migrations apply on anonymised staging copy; N-1 app passes smoke on expanded schema; no lock > 3 s | pass |
| LLD-R0-TEST-070 | accessibility/i18n | axe WCAG 2.2 AA on R0 screens; i18n key coverage EN/HI | 0 violations |
| LLD-R0-TEST-071 | E2E | provision tenant → activate → admin login → org → role → workflow publish + run → upload → audit verify | pass |
| LLD-R0-TEST-072 | failure drills [BP] §11.9 | Redis loss, KMS throttling, queue backlog, storage outage, kill-switch under load | runbooks validated |
| LLD-R0-TEST-073 | performance | read p95 ≤ 300 ms, write p95 ≤ 500 ms, notification lag p95 ≤ 60 s at the R0 load profile | pass |

## 15.2 Tenant Isolation Matrix

| Scenario | Expected | Test |
|---|---|---|
| Tenant A user → A resource | ALLOW | TEST-015 |
| Tenant A user → B resource id | DENY / 404 | TEST-015 |
| Request with `tenantId` header/body = B | ignored; acts as A | TEST-015 |
| Token `tid`=A, `org_id` of B | 401 | TEST-015 |
| Worker envelope A → reads B rows | DENY (zero rows) | TEST-017 |
| Worker without envelope / expired | DENY → DLQ | TEST-017 |
| Scheduler job | never tenant-scoped itself | TEST-018 |
| Webhook mapping A → B data | DENY | TEST-019 |
| SCIM credential A → B users | DENY | TEST-016 |
| Relay of tenant A → events of B | impossible (TenantTx per tenant) | TEST-062 |
| Consumer: envelope A, event tenant B | DENY → DLQ | TEST-017 |
| File object of B requested by A | 404 | TEST-050 |
| Decrypt B ciphertext under A context | KMS/ESDK failure | TEST-051 |
| Replica read (analytics_ro) A → B | zero rows | TEST-014 |
| Direct partition child access | permission denied | TEST-013 |
| Platform operator → `app.*` | permission denied | TEST-007 |
| Redis key collision across tenants | impossible (`t:{tid}:` prefix lint) | TEST-057 |
| Export A → B | `N/A — exports R1+`; contract: same envelope rule | — |
| AI A → B | `N/A — R5`; Gate 11 | — |

## 15.3 CI/CD Quality Gates

| Gate | Tooling | Blocks merge | Blocks deploy |
|---|---|---|---|
| lint | ESLint incl. `no-restricted-imports` (PrismaClient), `eslint-plugin-boundaries`, `no-tenant-literal` [BP] §1.10, `no-money-number` [BP] §1.3, `no-io-in-tenant-tx`, `queue.add` ban outside EnqueueService, `no-eval` | yes | — |
| typecheck | `tsc --noEmit` strict | yes | — |
| unit | Vitest | yes | — |
| integration | Testcontainers | yes | — |
| contracts | OpenAPI diff vs frozen snapshot; event schema compatibility; port contract tests | yes | — |
| migration | apply + rollback rehearsal; data-dictionary coverage; `prisma db pull` diff | yes | yes (staging rehearsal) |
| RLS (Gate 1) | TEST-013, TEST-014, TEST-020 | yes | yes |
| isolation (Gate 13) | TEST-015..019 | yes | yes |
| dependency | `dependency-cruiser` (no cycles, boundary rules); `pnpm audit` + SCA | yes | — |
| security | SAST, container scan, secret detection [BP] §5.5; DAST nightly on staging | yes (critical/high) | yes |
| API compatibility | breaking-change check | yes | — |
| module boundaries | `eslint-plugin-boundaries` + dependency-cruiser [BP] §1.2 | yes | — |
| feature matrix | TEST-061 [BP] §12.3 | yes | — |
| build | Turborepo cached builds, SBOM, image signing | yes | — |
| deployment | staging smoke + isolation suite; canary SLO | — | yes |
| smoke | `/readyz`, synthetic login, upload, relay round trip | — | yes |
| accessibility/i18n | TEST-070 [BP] §11.9 | yes | — |

**Capacity budget file** (`tools/feature-matrix/capacity-budget.yml`): `{release: R0, budget_points: <set by Product Owner>, features: [PA-01, …]}`; validator checks the feature count per release equals the matrix [BP] §12.3; budget values are a Product Owner input (not invented).

### 100% Traceability Gate

CI script `tools/traceability/check.ts` parses Section 3.2 and `TRACEABILITY_MATRIX.md`: every in-scope REQ has a Feature ID, TRC record, LLD section, ≥ 1 test ID and release R0; every test ID referenced exists in §15.1. Fails on any gap.

### Definition of Ready

Blueprint reference; owning module (§5.1); dependency analysis (§2.1/§4.4); data ownership; API/event impact (§7/§9); security classification (§13.2); acceptance criteria (test IDs).

### Definition of Done

Implementation merged; tests green (unit, integration, isolation, contract); tenant isolation verified (Gate 1/13); security gates green; audit events emitted for writes; dashboards/alerts in place [BP] §12.5 (P0: automated tests, RLS and tenant-context tests, accessibility check, documented runbook, dashboards and alerts); documentation and runbook; migration + rollback rehearsed; CI/CD gates green.

---

# 16. ADRs, Conflicts, Open Decisions & Risks

## 16.1 ADR Register

LLD-R0-ADR-001..010 are **APPROVED** by the Architecture Owner (approval event 2026-12-01) [BP] §11.11; ADR-003's mode selection remains pending its spike and ADR-009's vendor remains OPEN-R0-02 (implementation-time). Status lines below are updated in place; earlier status was PROPOSED.

### LLD-R0-ADR-001 — TenantTx ≤ 5 s and long-work transaction boundary
Status APPROVED (2026-12-01) · Blueprint §1.1 p15, §7.9 p36 · LLD 5.4.1, 8.1, 12.2 · Modules: all · Cross-release: R2a payroll, every batch job.
1. **Decision:** TenantTx hard limit 5 s with no override; long work = short read TenantTx → compute outside transactions → short persist TenantTx; no external I/O inside transactions. The Blueprint's payroll 60 s `statement_timeout` is a role-level statement backstop only.
2. **Why required:** cross-release concurrency contract; Blueprint text contains both a 5 s MUST and a 60 s statement ceiling (CONF-R0-05, ERRATA-R0-01).
3. **Alternatives:** (a) per-queue timeout profiles (60 s payroll) — rejected: holds locks and pooled connections, violates the MUST; (b) no hard timeout, monitoring only — rejected: unenforceable.
4. **Selected:** single 5 s profile + I/O guard + lint.
5. **Rationale:** PgBouncer transaction pooling and Law 5 fencing work best with short transactions; §7.9 already persists per-batch results.
6. **Consequences:** payroll batches must fit DB work into 5 s per batch (tune batch size within 200–500 [BP]).
7. **Risks:** SQL-pushed aggregates slower than 5 s at scale → smaller batches; measured in the R2a load test.
8. **Migration/Reversal:** raising the limit later is a new ADR; lowering is non-breaking.

### LLD-R0-ADR-002 — Control-schema allowlist, control-plane roles, no BYPASSRLS
Status APPROVED (2026-12-01) · §1.1 p14-15, Gate 1 p50, §2 · LLD 6.1, 6.2.1, 6.2.2 · Modules: control-plane, config, crypto, identity, eventing · Cross-release: billing (R1), PA-16 break-glass (R2b).
1. **Decision:** `control` schema exempt from the Gate 1 RLS scan by explicit allowlist; tenant-plane data never stored there; roles `platform_ro` (read) and `control_rw` (DML, new) with no `app` grants; `app_rw` has no `control` grants; no role has BYPASSRLS.
2. **Why required:** Gate 1 text "every table with tenant_id" collides with control tables keyed by tenant (CONF-R0-04); tenant isolation boundary.
3. **Alternatives:** (a) RLS on control tables with a platform bypass role — rejected (BYPASSRLS); (b) control data in a separate database — deferred (operational cost now; `tenant_routing` allows later).
4. **Selected:** schema allowlist + role separation.
5. **Rationale:** control rows are platform-owned Class C; isolation by grants is simpler and auditable.
6. **Consequences:** api holds two pools (`app_rw`, `platform_ro`/`control_rw`); Gate 1 allowlist is a reviewed file.
7. **Risks:** a tenant-business table accidentally placed in `control` → mitigated by the allowlist (exact table names) and code ownership.
8. **Migration/Reversal:** moving control to its own cluster later changes connection config only.

### LLD-R0-ADR-003 — PgBouncer / Prisma prepared-statement and pooling mode
Status APPROVED (2026-12-01) — **mode selection pending R0 spike (implementation-time, slice S00)** · §1.1 p15 · LLD 6.4, 14.5 · Modules: all DB access · Cross-release: all.
1. **Decision:** run a spike in week 1 with the pinned Prisma and PgBouncer versions to choose exactly one mode: **Mode A** — Prisma `pgbouncer=true` (no named prepared statements) with PgBouncer `max_prepared_statements = 0`; **Mode B** — PgBouncer with protocol-level prepared statement support (`max_prepared_statements > 0`) and Prisma without `pgbouncer=true`. Migrations always use a direct connection.
2. **Why required:** the Blueprint enables both settings, which target different behaviours (CONF-R0-14); behaviour depends on exact versions and must not be guessed.
3. **Alternatives:** session pooling — rejected (connection scale); no pooler — rejected.
4. **Selected:** pending spike; acceptance tests: TEST-068, interactive transactions under concurrency, `set_config(…, true)` isolation across pooled transactions, error-free prepared statement reuse under 1 000 concurrent TenantTx.
5. **Rationale:** evidence-based choice.
6. **Consequences:** connection string and PgBouncer config frozen after the spike; ADR updated with versions.
7. **Risks:** spike finds neither mode reliable → fallback Mode A (known conservative) and register an issue.
8. **Migration/Reversal:** configuration-only change.

### LLD-R0-ADR-004 — Outbox relay claim/publish/ack, tenant work signal, per-aggregate ordering
Status APPROVED (2026-12-01) · §1.1 p14, §1.2 p15-16 · LLD 9.2 · Modules: eventing, all producers/consumers · Cross-release: every event consumer.
1. **Decision:** relay per tenant via scheduler envelopes; claim head-of-aggregate rows with leases in a short TenantTx; publish outside transactions; ack in a separate short TenantTx; Redis work signal + 30 s full sweep; consumer inbox de-duplication; no BYPASSRLS (ERRATA-R0-02).
2. **Why required:** forced RLS on `outbox_events` vs a cross-tenant relay; tenant isolation and eventing contract.
3. **Alternatives:** (a) BYPASSRLS relay role — rejected; (b) `FOR UPDATE SKIP LOCKED` held during publish — rejected (I/O in tx); (c) logical decoding/CDC — rejected (new infrastructure, not in Blueprint stack).
4. **Selected:** as decided.
5. **Rationale:** fits Law 1 source table (scheduled platform job → per-tenant envelope).
6. **Consequences:** at-least-once delivery; consumers idempotent; per-aggregate head-of-line blocking.
7. **Risks:** full sweep cost grows with tenant count → trigger: > 5 000 tenants per cell or sweep > 5 s → shard sweep by cell (R-07).
8. **Migration/Reversal:** additive columns; relay implementation swappable.

### LLD-R0-ADR-005 — Verified-credential tenant-context sources
Status APPROVED (2026-12-01) · §1.1 p14, §6.3 p32, §6.2 p32 · LLD 5.4.2, 6.2.2 (DB-009), 6.3 · Modules: identity, eventing · Cross-release: PA-10 API keys (R1), ES-11 deep links (R1), AT-13 devices (R3).
1. **Decision:** high-entropy credentials (SCIM tokens; later API keys, device credentials, deep-link signing keys) map to `tenant_id` through `control.credential_mappings` looked up by SHA-256 on `platform_ro`; fail closed on miss/revoked/expired.
2. **Why required:** the Blueprint's exhaustive source table omits these paths (CONF-R0-07).
3. **Alternatives:** tenant in SCIM URL path — rejected (client-supplied); per-tenant SCIM hostnames — rejected (DNS/TLS operational cost; still needs mapping).
4. **Selected:** credential mapping, same class as the verified webhook mapping.
5. **Rationale:** equivalent trust to the Blueprint's webhook mapping source.
6. **Consequences:** EMS internal clarification / ERRATA item for the source table.
7. **Risks:** credential theft → revocation API, expiry, `last_used_at` anomaly alerts.
8. **Migration/Reversal:** additive `credential_kind` values.

### LLD-R0-ADR-006 — Identity anchor: user account ↔ person ↔ employee
Status APPROVED (2026-12-01) · §1.4 p17 · LLD 5.4.2, 6.2.4 · Modules: identity, authz, workflow; core-hr (R1) · Cross-release: HR-01 and every ledger.
1. **Decision:** `user_accounts` (login principal, one tenant) → `persons` (stable subject of ledgers, same tenant) ← `employees` (R1, `person_id` FK). A human in two tenants has two accounts and two persons; no cross-tenant link.
2. **Why required:** data model frozen in R0 and consumed by every later release (Phase 0 §F.2).
3. **Alternatives:** (a) global user across tenants — rejected (cross-tenant linkage, DPDP and isolation risk); (b) employee as anchor — rejected (contractors, admins without employment; ledgers must outlive employment records).
4. **Selected:** per-tenant account + person.
5. **Rationale:** Law 4 "ledgers reference people by person_id only"; erasure edits `person_pii`, never ledgers.
6. **Consequences:** multi-tenant humans log in per tenant (IdP organizations).
7. **Risks:** duplicate persons inside one tenant (rehire) → R1 core-hr matches by blind-indexed identifiers.
8. **Migration/Reversal:** hard to reverse — hence frozen.

### LLD-R0-ADR-007 — `audit_events` family: partitioning, uniqueness, asynchronous chaining
Status APPROVED (2026-12-01) · §1.4 p16, §11.6 p47 · LLD 5.4.5, 6.2.4 (DB-038..041), 8.2 · Modules: audit, all producers · Cross-release: every module's audit.
1. **Decision:** producers insert into `audit_pending` in their TenantTx; a per-tenant chainer assigns `seq` under the head-row lock and appends to monthly-partitioned `audit_events` (PK `(tenant_id, seq, at)`); `(tenant_id, seq)` uniqueness is guaranteed by the head row acting as the sequence registry.
2. **Why required:** partitioned tables cannot enforce `UNIQUE(tenant_id, seq)` without the partition key (CONF-R0-13); synchronous chaining would serialise every audited write per tenant.
3. **Alternatives:** (a) synchronous head lock in every business tx — rejected (contention, sensitive-read throughput); (b) non-partitioned table — rejected (§11.6); (c) global sequence — rejected (per-tenant chain required).
4. **Selected:** async chaining with head registry.
5. **Rationale:** no contention on the write path; chain lag seconds; immutability preserved.
6. **Consequences:** audit searchable after chain lag (SLO alert > 60 s).
7. **Risks:** pending rows deletable by a compromised app before chaining (SEC-015) — residual, monitored by lag and counts.
8. **Migration/Reversal:** partition scheme fixed; chainer replaceable.

### LLD-R0-ADR-008 — S3 ap-south-1 WORM adapter in R0, single-provider storage config
Status APPROVED (2026-12-01) · §1.4 p16, §3.4 p24-26, §8.6 p40 · LLD 5.4.10, 6.2.2 (DB-016/017), 11.3 · Modules: storage, audit · Cross-release: PA-22 (R2b).
1. **Decision:** R0 ships the S3-compatible adapter targeting S3 ap-south-1 (INDIA_STRICT primary and WORM target) and CF-R2 (default); one `tenant_storage_configs` row per tenant with `fallback_provider` NULL and `migration_state` NONE (CHECK dropped by R2b expand).
2. **Why required:** daily audit WORM export (R0) needs an India Object Lock target; routing/migration is R2b (CONF-R0-08).
3. **Alternatives:** defer WORM export to R2b — rejected (Law 4 in R0); multi-provider routing now — rejected (scope).
4. **Selected:** as decided.
5. **Rationale:** smallest change satisfying Law 4 and the residency risk mitigation [BP] §8.6.
6. **Consequences:** INDIA_STRICT tenants can be provisioned from R0 (no migration).
7. **Risks:** Object Lock COMPLIANCE retention cannot be shortened (retention seeds pending counsel) → R-05.
8. **Migration/Reversal:** R2b adds routing columns/behaviour; R0 rows remain valid.

### LLD-R0-ADR-009 — Managed IdP behind `IdentityProviderPort`
Status APPROVED (2026-12-01; vendor OPEN-R0-02, implementation-time) · §5.1 p29 · LLD 5.4.2, 11.5 · Modules: identity, control-plane · Cross-release: mobile (R3), bots (R5).
1. **Decision:** managed IdP accessed only through `IdentityProviderPort`; EMS domain model holds `idp_subject` and organization ids, never vendor types.
2. **Why required:** external contract, hard to reverse.
3. **Alternatives:** managed Keycloak — kept as a valid adapter; self-built auth — rejected.
4. **Selected:** managed IdP direction.
5. **Rationale:** lower operational burden; MFA, SAML, SCIM client support.
6. **Consequences:** vendor addendum required before Section 20 identity items are final.
7. **Risks:** vendor lacks India-region data processing → subprocessor disclosure [BP] §11.4.
8. **Migration/Reversal:** adapter swap; user re-federation plan needed if vendor changes.

### LLD-R0-ADR-010 — Tenant key hierarchy and DR-region key availability
Status APPROVED (2026-12-01; added at CKPT-R0-REM-02) · §1.9 p18-19, §2.6 p22, §5.2 p29, §11.3 p46, §11.4 p46 · LLD 5.4.9, 5.4.9.1, 16.2 · Modules: crypto, storage, audit, control-plane · Cross-release: every Class A/B field and object (R1+), shredding (R2b), DR runbooks.
1. **Decision:** no Tenant Root CMK key; per tenant two independent logical AWS KMS keys KEK-A and KEK-B (`Origin=AWS_KMS`); each, and the platform Class C key, is a multi-Region key with a primary resource in `ap-south-1` and one replica resource in `ap-south-2`; shredding deletes every regional resource of the logical key.
2. **Why required:** security and DR architecture, cross-release, irreversible (multi-Region status is fixed at key creation); deviates from Blueprint §1.9 wording (CONF-R0-19). The Blueprint requires key availability in the DR Region for regional failover (§11.3, §11.4); it does not mandate multi-Region keys — that choice is this ADR's selected implementation.
3. **Alternatives:** (a) Tenant Root CMK wrapping class KEKs — rejected: KMS keys cannot wrap KMS keys; wrapped KEKs survive in backups, breaking §2.6 shredding; (b) single-Region keys + restore-time key provisioning — rejected: key material cannot be re-created in another Region, so a regional failover [BP] §11.3 could not decrypt; (c) two independent single-Region keys per class with a multi-keyring (two EDKs per message) — viable, rejected for larger ciphertext, two KMS calls per new data key and two independent rotations; (d) active-active multi-Region runtime — out of scope (not in the Blueprint).
4. **Selected:** multi-Region KEKs (implementation choice among (c) and this option), runtime on the `ap-south-1` primary only.
5. **Rationale:** satisfies §2.6 class-separate shredding and §11.3/§11.4 regional failover with one logical key per class.
6. **Consequences:** 2 logical tenant class keys backed by 4 regional KMS key resources per tenant (cost and quota telemetry REQ-R0-052); shred and key-reconciliation procedures act on both resources; irreversible deletion takes at least the replica window plus the primary window (§5.4.9.1).
7. **Risks:** a missed replica deletion would leave Class A decryptable → shred procedure verifies deletion of every resource listed in `control.tenant_keys` and records it (purge verification [BP] §9.3); KMS quota growth with tenant count (R-04).
8. **Migration/Reversal:** irreversible per key once created; changing the model later requires new keys and re-encryption.

## 16.2 Conflict Register

| ID | Conflict | Sources | Features | Impact | Temporary decision | Permanent recommendation | Owner | Release impact |
|---|---|---|---|---|---|---|---|---|
| CONF-R0-01 … CONF-R0-18, CONF-R1-01, CONF-R1-02, CONF-R5-01 | As registered in Phase 0 §F.1 | — | — | — | Final dispositions in `CURRENT_STATE.md` decision register (CLOSED / ACCEPTED); CONF-R0-05/06 via ERRATA-R0-01/02 | unchanged | Architecture Owner | applied in this LLD |
| **CONF-R0-19** (new; corrected by ERRATA-R0-03) | `[CONFLICT]` §1.9 "Tenant Root CMK → Class KEK (A, B) → DEK" vs §2.6 "Class A KEK scheduled for destruction … KMS key deletion" while Class B remains: an AWS KMS key cannot wrap another KMS key, and a KEK wrapped under a surviving root key could not be shredded from backups by KMS deletion | §1.9 p19, §2.6 p22, A2.5 p10, §5.2 p29, §11.3 p46 | PA-23, PA-24 | key hierarchy contract; DR key availability | `[LLD-DECISION]` (approved) No Tenant Root CMK key: KEK-A and KEK-B are independent per-tenant AWS KMS keys (the alias prefix and key policy are grouping and access control only, not a key); DEKs via ESDK; KEKs and the Class C key are multi-Region keys with an `ap-south-2` replica; flows and invariants in §5.4.9.1 | EMS internal clarification / ERRATA entry recording the terminology difference | Architecture Owner — **APPROVED** via LLD-R0-ADR-010 (2026-12-01) | R0 (2 logical tenant class keys backed by 4 regional KMS key resources; OPEN-R0-04 cost telemetry counts resources) |
| **CONF-R0-20** (new; corrected by ERRATA-R0-04) | `[CONFLICT]` §11.1 "Offset pagination is prohibited" vs SCIM 2.0 (RFC 7644) `startIndex`/`count` paging, required because the Blueprint mandates SCIM (§5.1) | §11.1 p45, §5.1 p29 | PA-01 | SCIM interoperability | `[LLD-DECISION — PROVISIONAL]` Protocol-boundary exception: generic EMS APIs keep cursor pagination; `/scim/v2/*` implements RFC 7644 paging exactly (`startIndex` 1-based, any value ≥ 1 accepted, `count` ≤ 200 as an EMS implementation limit, `totalResults`, `itemsPerPage`, `Resources`), offset-based inside TenantTx, no server-side cursor state (§5.4.2, §7) | EMS internal clarification: external-protocol exception to §11.1 limited to `/scim/v2/*` | Architecture Owner — **PROVISIONAL** — technically resolved; not included in the 2026-12-01 R0 approval; Architecture Owner decision still required (exception to a Blueprint rule) | R0 |

## 16.3 Open Decisions

| ID | Decision | Why engineering cannot infer | Owner | Recommendation | Deadline | Affected features | Release impact | Downstream contracts |
|---|---|---|---|---|---|---|---|---|
| OPEN-R0-01 | Approve RPO/RTO (§11.3 proposals) | business authority; Blueprint marks proposals | Abhishek Sharma (business owner) | approve as written or amend | before R0 exit | PA-26, DR | R0 exit gate | DR runbooks |
| OPEN-R0-02 | IdP vendor | commercial/subprocessor | Abhishek Sharma | managed IdP with India-region processing | before Section 20 identity items finalize | PA-01 | identity freeze | adapter, claim mapping |
| OPEN-R0-03 | Vendors: email/push, observability backend, secret store, GSP, e-sign | commercial/subprocessor | Abhishek Sharma + security | India-region-capable | when each adapter is built (email/push, observability, secret store in R0) | PA-07, PA-26, PA-28 | R0 adapters | ports frozen, adapters not |
| OPEN-R0-06 | Retention seed values | legal | Counsel + Compliance Owner | keep seeds as config; review before first live tenant | before R1 launch | PA-05, PA-23 | WORM retention irreversibility (R-05) | `ref.retention_policies` |
| OPEN-R0-07 | Super-Admin #2 (distinct human) | governance | Abhishek Sharma | nominate before R0 exit | R0 exit | PA-13 | TL-10/TL-12 unusable in prod | approval flow |
| OPEN-R1-01..03, OPEN-R2a-01..02 | unchanged (see `CURRENT_STATE.md`) | — | — | — | — | — | not R0 | — |
| — | KMS key/request prices for the cost estimate (REQ-R0-052) | prices are commercial data, not to be invented | Abhishek Sharma | enter current AWS list prices as config at deployment | R0 exit | PA-23 telemetry | cost dashboard shows "price not configured" until set | none (config) — tracked under OPEN-R0-04 closure note, no new ID |

## 16.4 Architecture Risks

| Risk | Severity | Likelihood | Impact | Trigger | Mitigation | Owner | Release | Residual Risk |
|---|---|---|---|---|---|---|---|---|
| R-01 Second Super-Admin missing | High | High (today) | non-emergency locks impossible in prod | OPEN-R0-07 unresolved at R0 exit | emergency path + post-hoc review; escalate | Abhishek Sharma | R0 | Medium |
| R-02 PgBouncer/Prisma mode incompatibility | High | Medium | intermittent prepared-statement errors | spike failure | Mode A fallback | Engineering Owner | R0 | Low |
| R-03 Kill-switch SLO miss | High | Low | Gate 2 fails | probe p99 > 5 s | pub/sub + 2 s TTL; capacity on redis-control | Engineering Owner | R0 | Low |
| R-04 KMS cost/quota at free-tier scale | Medium | Medium | cost growth, `CreateKey`/request quotas | key count, throttles | telemetry (REQ-R0-052); quota increase requests; any architecture change needs ADR (OPEN-R0-04 closed) | Abhishek Sharma | R0+ | Medium |
| R-05 WORM COMPLIANCE retention irreversible before counsel review | Medium | Medium | cannot shorten retention of exported audit objects | counsel shortens period | data is encrypted (KEK-B shred still possible); use GOVERNANCE mode in non-prod; prod COMPLIANCE starts with first live tenant after OPEN-R0-06 review `[LLD-DECISION]` | Compliance Owner (interim) | R0–R1 | Low |
| R-06 Audit pending tampering window | Medium | Low | missing audit rows | compromised api | chain lag alert, pending counts, verification | Engineering Owner | R0 | Medium |
| R-07 Relay sweep O(tenants) | Medium | Medium (growth) | relay CPU/DB load | > 5 000 tenants/cell or sweep > 5 s | shard by cell; signal table per cell | Engineering Owner | R2+ | Low |
| R-08 IdP vendor outage | Medium | Low | no new logins | vendor incident | 5-min tokens continue; status page | Engineering Owner | R0 | Medium |
| R-09 ClamAV misses novel malware | Medium | Medium | malicious file served | — | magic-byte checks, attachment disposition, no inline render; managed scanner replaceable (CONF-R0-18) | Engineering Owner | R0 | Medium |
| R-10 Single-person governance (Arch = Product = Eng owner) | Medium | High | reduced review independence | — | AI agents prepare, human approves; seek independent reviewer for ADRs touching isolation | Abhishek Sharma | all | Medium |

---

# 17. Development Execution Plan

Vertical slices in dependency order (Phase 0 §D.2 topological order). Each slice follows Migration → Seed → Repository → Service → API → AuthZ → Event/Worker → UI → Audit → Observability → Tests. Week numbers are guidance inside the Blueprint's 6-week R0 window [BP] §8.3; they do not change scope.

| Slice | Features | Depends on | DB (migration) | Seed | Repository / Service | API | Events / Workers | UI | AuthZ | Audit | Observability | Tests | Rollback | Completion criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| S00 Foundation (wk 1) | PA-28, PA-26 | — | — | — | monorepo, CI gates, lint rules, OTel bootstrap, secret store wiring, ADR-003 spike | API-054 | — | shell app | — | — | collector, base dashboards | TEST-055, 057, 059, 060, 061 | revert pipeline | CI gates required on `main` |
| S01 Kernel & roles (wk 1) | PA-04 | S00 | 0001, 0002 | ref seeds | TenantTx, UUIDv7, Problem+JSON, idempotency interceptor, rate limiter | — | — | — | — | — | metrics for TenantTx | TEST-013 (skeleton), 020, 022–025, 068 | drop | Gate 1 scanner live |
| S02 Control plane core (wk 1–2) | PA-13 | S01 | 0003 | capability matrix | tenant registry, lifecycle, approvals, TenantGuard, kill-switch publisher/subscriber, platform audit | API-056..060, 069 | EVT-001, JOB-003, 009, 016, 017 | console tenants/approvals | operator roles | platform audit | kill-switch dashboard + probe | TEST-042..046, 030 | drop tables | probe p99 ≤ 5 s on staging |
| S03 Eventing (wk 2) | PA-29 | S01 | 0004 | event registry | OutboxFacade, relay, inbox, EnqueueService, envelope | API-067, 068 | JOB-001..005 | console DLQ | — | DLQ replay audit | eventing dashboard, DLQ alerts | TEST-017, 062..067 | drop | relay + DLQ alert proven |
| S04 Audit (wk 2) | PA-05 | S01, S03 | 0005 | — | AuditFacade, chainer, export, verification | API-045, 046 | JOB-006..008 | admin audit page | audit perms | — | chain lag, export alerts | TEST-026..029 | drop | chain verified + WORM export |
| S05 Crypto (wk 2–3) | PA-23 | S02 | 0006 | retention, data dictionary | KMS adapter, ESDK, blind index, key provisioning steps PV-01/02 | API-066 | JOB-018, 019 | console KMS | — | key events platform audit | KMS dashboard | TEST-051..054, 056 | drop | A/B/C hierarchy operating (exit) |
| S06 Config & entitlements (wk 3) | PA-09 | S02, S05 | 0007 | modules, quotas, flags | EntitlementService, QuotaService, ConfigFacade, custom-field registry | API-029..032, 061..063 | EVT-003, 004, 013, 021 | admin config, console entitlements/flags | config perms | writes | — | TEST-038..041 | drop | `@RequireFeature` coverage scan green |
| S07 Identity (wk 3) | PA-01 | S02, S05, S06 | 0008 | — | IdP adapter, sessions, SCIM, persons/pii, PV-05/06 | API-001..013, 055 | EVT-005..007, JOB-020 | login, users | identity perms | writes + sensitive reads | auth dashboard | TEST-001..007, 016, 019 | drop | E2E login works |
| S08 AuthZ (wk 3–4) | PA-02 | S07 | 0009 | permissions, system roles, SoD | AuthorizationFacade, guards, field policy, PV-04 roles | API-014..019 | EVT-008, JOB-024 | roles UI | — | grants | denial metrics | TEST-008..010 | drop | permission matrix enforced |
| S09 Org (wk 4) | PA-03 | S08 | 0010 | — | OrgFacade, hierarchy | API-020..028 | EVT-009..012 | org UI | org perms | writes | — | TEST-011, 012 | drop | org tree as-of correct |
| S10 Storage (wk 4–5) | PA-21 | S05, S06, S03 | 0011 | upload purposes | adapters CF-R2/S3/MinIO, router, probe, upload pipeline, ClamAV | API-047..052, 064, 065 | EVT-019, 020, 022, JOB-010, 015, 021, 025 | test upload UI | purpose perms | writes + downloads | pipeline dashboard | TEST-047..050 | drop | CF-R2 upload + scan E2E (exit) |
| S11 Notifications (wk 5) | PA-07 | S07, S03 | 0012 | templates EN/HI | NotificationFacade, dispatcher, email/push adapters | API-042..044 | JOB-013, 014 | templates UI | notif perms | config writes | lag SLO | TEST-036, 037 | drop | notification lag p95 ≤ 60 s |
| S12 Workflow (wk 5–6) | PA-06 | S08, S09, S11 | 0013 | — | validator, runtime, resolver, timers, simulator, delegations | API-033..041, 053 | EVT-014..018, JOB-011, 012, 023 | designer | workflow perms | all transitions | stuck alerts | TEST-031..035 | drop | sample approval workflow E2E |
| S13 Release verification (wk 6) | all | S00–S12 | partition maintenance pipeline | — | — | — | JOB-022 | — | — | — | SLO dashboard 7 days green | TEST-014, 015, 018, 021, 058, 069..073 | — | R0 exit criteria + Gates 1, 2, 3, 4, 10, 12, 13 green |

Rollback per slice: migrations are expand-only in R0 (new tables), so rollback = redeploy previous image (tables unused) and drop in a follow-up migration if abandoned.

---

# 18. Principal Architect Review & Completeness Audit

## 18.1 Findings

| # | Finding | Severity | Resolution |
|---|---|---|---|
| F-01 | `public` schema default privileges and `search_path` not pinned: a role could create objects shadowing names used by policies/functions | HIGH | Resolved by **P3-PATCH-01** (below): revoke `public`, pin `search_path` per role, all policy/function references schema-qualified (already true) |
| F-02 | SCIM `startIndex` vs Blueprint offset-pagination prohibition | MEDIUM | CONF-R0-20: RFC 7644 `startIndex`/`count` paging as a protocol-boundary exception limited to `/scim/v2/*` (ERRATA-R0-04); PROVISIONAL — not included in the R0 approval |
| F-03 | KMS root-key nesting not implementable as written; DR-region key availability undefined (found at remediation) | HIGH | Design documented in §5.4.9.1 (ERRATA-R0-03): per-tenant KEK-A/KEK-B, no root key, multi-Region replicas justified by [BP] §11.3/§11.4 active-passive failover (LLD-R0-ADR-010, CKPT-R0-REM-02); CONF-R0-19 APPROVED via LLD-R0-ADR-010 (2026-12-01) |
| F-04 | DLQ replay after inbox retention (30 d) could re-run a handler | MEDIUM | Resolved: API-068 requires `force=true` + reason for jobs older than 25 days (TEST-066) |
| F-05 | Email delivery is at-least-once (crash between send and result tx) | LOW | Accepted; provider idempotency key = notification id where the vendor supports it |
| F-06 | Relay full sweep is O(tenants) | MEDIUM | Risk R-07 with trigger |
| F-07 | TenantGuard `ADMINS_ONLY` needs role information before AuthorizationGuard | LOW | Resolved: TenantGuard calls `AuthorizationFacade.hasSystemRole(ctx,'TENANT_ADMIN')` (cached) only for that mode |
| F-08 | Two-person approvals impossible in prod while OPEN-R0-07 open | HIGH | Cannot be resolved by engineering → OPEN-R0-07, R-01; emergency path designed |
| F-09 | Audit pending rows deletable before chaining | MEDIUM | SEC-015 residual; lag + count alerts |
| F-10 | WORM COMPLIANCE irreversibility vs unreviewed retention seeds | MEDIUM | R-05: GOVERNANCE mode outside prod; prod COMPLIANCE after OPEN-R0-06 review |
| F-11 | RLS policy uses `app.current_tenant()` instead of the Blueprint's inline expression | LOW | `[DERIVED]` equivalent (STABLE SQL function returning exactly the Blueprint expression); Gate 1 checks the qual text `(tenant_id = app.current_tenant())` and the function body |
| F-12 | Control-plane idempotency stored in `redis-control` (no DB table) | LOW | Accepted; redis-control is persistent (`noeviction` + persistence [BP] §5.3); control writes fail closed if unavailable |
| F-13 | Notification retention, outbox/inbox retention, delegation max window, SLA defaults are `[ASSUMPTION]` | LOW | Registered as assumptions; retention items feed OPEN-R0-06 review |

No CRITICAL findings remain. HIGH finding F-01 is resolved in this document; F-03 is resolved and approved (CONF-R0-19, LLD-R0-ADR-010, 2026-12-01); F-08 is an open human decision.

## 18.2 ERRATA / CONTRACT PATCH TO EARLIER PARTS

**P3-PATCH-01 (normative addition to Section 6.2.1, LLD-R0-DB-000):**

```sql
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA app, control, ref FROM PUBLIC;
ALTER ROLE app_rw       SET search_path = app, ref;
ALTER ROLE analytics_ro SET search_path = app, ref;
ALTER ROLE control_rw   SET search_path = control, ref;
ALTER ROLE platform_ro  SET search_path = control, ref;
ALTER FUNCTION app.current_tenant() SET search_path = pg_catalog;
ALTER FUNCTION app.reject_mutation() SET search_path = pg_catalog;
ALTER FUNCTION app.workflow_version_freeze() SET search_path = pg_catalog;
```

**P3-PATCH-02 (Section 7.1 API-068):** request body becomes `{reason, force?: boolean}`; `force` required when the job is older than 25 days.

No other earlier-part contract changes.

## 18.3 Final Quality Bar

| Check | Result |
|---|---|
| All Blueprint features mapped | 14/14 R0 features; 62 REQ IDs; traceability §3.2 |
| No unauthorized scope | Out-of-scope items limited to contracts/hooks (§2.2) |
| Dependencies validated | R0-internal only; facade graph acyclic (§4.4) |
| DB complete | 65 catalog entries (DB-000..064) = 64 logical tables + DB-000 bundle; 157 physical DDL objects (§6.2.7); applicability matrix §6.2.5 |
| APIs complete | 69 catalog entries with all 19 attributes |
| Backend complete | domains §5, concurrency §8, events §9 |
| Frontend/mobile | R0 admin + console (§12.1); mobile N/A R0 |
| Events / queues | 22 events, 25 jobs, DLQs |
| Integrations | IdP, KMS, storage, ClamAV, email/push, OTel ports (§11.5) |
| Authorization | catalog + roles + SoD (§13.1) |
| Tenant isolation | proof §6.3, matrix §15.2 |
| Audit | §13.4 |
| Observability | §14.1 |
| Security | threat model §13.3 |
| Migrations / rollback | §6.4, §17 |
| Deployment / CI/CD | §14.5, §15.3 |
| Testing | 73 test IDs |
| Performance reviewed | §14.2 (no invented benchmarks) |
| Failure behaviour | §14.3 |
| ADRs complete | 10 APPROVED 2026-12-01 (ADR-010 added at CKPT-R0-REM-02) |
| Open decisions registered | §16.3 |
| Cross-release compatibility | §19 |
| Ownership | §5.1 |
| Seed lifecycle | §6.5 |
| Configuration hierarchy | §6.6 (`[LLD-DECISION]`, validate before freeze) |

"Zero guess" check: table (§6.2), field (DDL), API (§7.1), permission (§13.1), transaction and lock (§8), event (§9.1), queue (§9.2), state (§5.2), error (§7.4), test (§15.1), audit (§13.4), tenant boundary (§6.3), migration (§6.4), rollback (§17), monitoring (§14.1), security rule (§13), dependency (§4.4), order (§17) — all specified. Remaining engineer choices are explicitly marked `[ASSUMPTION]` with owners.

---

# 19. Cross-Release Compatibility

**Previous releases:** none — R0 is the base.

**Extension points for R1–R5:**

| Area | R0 contract | Future use | Compatibility rule |
|---|---|---|---|
| DB | `app` conventions, `persons`/`person_pii`, `custom_fields` columns, `audit_*`, `outbox/inbox` | `employees` (R1) FK to `persons`; new PII fields as `person_pii.field_key` rows (no DDL); `custom_field_values` (R1) | additive only; new `field_key`/`entity` values via CHECK expansion |
| APIs | `/api/v1` standards, error codes, pagination, idempotency, ETag | all modules | additive; error codes never repurposed |
| Events | registry, envelope, naming, v1 payloads | `inbox_items` projection (R1) from EVT-015..017; billing from EVT-001/003 | new versions only for breaking changes |
| Permissions | grammar, catalog, roles, scopes incl. `REPORTS` | module permissions added per release | keys never renamed; `REPORTS` scope filled by R1 `ReportingLinePort` |
| Facades | §20 list | consumed by every module | signatures frozen; new methods additive |
| Errors | §7.4 | all | codes immutable |
| Configuration | L0–L5, namespaces, flags | module namespaces | PROVISIONAL — not frozen until Architecture Owner approval |
| Migrations | expand/contract, migrator, partition maintenance | all | same |
| Frontend/backend | generated clients, Zod schemas | PWA (R1), mobile (R3) | N/N-1 |
| Mobile | HTTP path + envelope rules | R3 offline sync | uses same API |
| Storage | `IStorageProvider`, `storage_objects`, purposes | R1 documents, R2b routing (drops `r0_single_provider` CHECK) | R2b expand migration |
| Control plane | status enum, capability matrix | billing transitions TL-03..TL-06 (R1), payroll deferral (R2a), offboarding TL-08/09 (R2b) | matrix additive versions |
| Crypto | hierarchy, ESDK format, blind index | PAN/Aadhaar/UAN/bank (R1/R2a), shred (R2b) | `scheduleClassShred` signature fixed |

**Frozen Contract Immutability:** after approval, later releases MUST NOT silently rename, remove, change semantics, make required fields incompatible, alter event or permission meaning. A change needs ADR, compatibility analysis, migration, versioning, deprecation, impact analysis, Master Index update and a new snapshot [master prompt §19].

---

# 20. Frozen Cross-Release Contract Snapshot & Master Index

**Snapshot `FC-R0-v1.0` — status FROZEN** (Architecture Owner approval event 2026-12-01; previously FROZEN-PENDING-APPROVAL). Changes only through the change control of §19 (ADR, compatibility analysis, migration, versioning, new snapshot). Included: key hierarchy CONF-R0-19 (§5.4.9.1, ADR-010). Still excluded from the freeze: IdP vendor adapter (OPEN-R0-02, implementation-time); ADR-003 connection-mode selection (spike, implementation-time); configuration hierarchy (`[LLD-DECISION — PROVISIONAL]`, §6.6); SCIM paging exception CONF-R0-20 (PROVISIONAL).

## Frozen Tables & PKs

```text
control.tenants(id) [control]                         control.tenant_routing(tenant_id) [control]
control.tenant_status_history(id) [control]           control.approval_requests(id) [control]
control.capability_matrix(state, capability) [control] control.platform_audit_events(seq) [control]
control.platform_audit_head(id) [control]             control.platform_operators(id) [control]
control.webhook_mappings(provider, external_id) [control] control.credential_mappings(id) [control]
control.tenant_entitlements(tenant_id, module_code) [control] control.tenant_quotas(tenant_id, quota_code) [control]
control.feature_flags(key) [control]                  control.feature_flag_overrides(flag_key, scope, scope_ref) [control]
control.storage_providers(id) [control]               control.tenant_storage_configs(tenant_id) [control]
control.tenant_keys(tenant_id, purpose, key_version) [control] control.provisioning_jobs(tenant_id) [control]
control.outbox_events(id) [control]
ref.permissions(key) ref.system_roles(code) ref.system_role_permissions(role_code, permission_key) ref.sod_rules(id)
ref.modules(code) ref.quotas(code) ref.data_dictionary(schema_name, table_name, column_name) ref.retention_policies(record_type)
ref.upload_purposes(code) ref.notification_templates(key, version, channel, locale) ref.event_registry(event_type, event_version)
app.persons(tenant_id, id) app.person_pii(tenant_id, person_id, field_key) app.user_accounts(tenant_id, id)
app.scim_group_mappings(tenant_id, id) app.roles(tenant_id, id) app.role_permissions(tenant_id, role_id, permission_key)
app.role_assignments(tenant_id, id) app.legal_entities(tenant_id, id) app.org_units(tenant_id, id)
app.org_unit_parents(tenant_id, child_id, effective_from) app.locations(tenant_id, id) app.cost_centres(tenant_id, id)
app.config_values(tenant_id, id) app.custom_field_definitions(tenant_id, id) app.quota_usage(tenant_id, quota_code)
app.outbox_events(tenant_id, id) app.inbox_events(tenant_id, consumer_name, event_id) app.idempotency_keys(tenant_id, actor_id, idem_key)
app.audit_pending(tenant_id, id) app.audit_events(tenant_id, seq, at) [partitioned monthly] app.audit_chain_heads(tenant_id)
app.audit_exports(tenant_id, id) app.storage_objects(tenant_id, id) app.notification_channel_configs(tenant_id, channel)
app.notification_template_overrides(tenant_id, template_key, channel, locale) app.notifications(tenant_id, id)
app.push_subscriptions(tenant_id, id) app.workflow_definitions(tenant_id, id) app.workflow_versions(tenant_id, id)
app.workflow_instances(tenant_id, id) app.workflow_tasks(tenant_id, id) app.workflow_timers(tenant_id, id)
app.workflow_instance_events(tenant_id, id) app.delegations(tenant_id, id)
Roles: migrator, app_rw, platform_ro, analytics_ro, control_rw.  GUC: app.current_tenant.  Policy: tenant_isolation.
```

## Frozen Module Facades

```text
tenantTx(ctx: TenantContext, fn: (tx) => Promise<T>, opts?: {readOnly?, replica?, isolation?}): Promise<T>
EnqueueService.enqueue(ctx, queue: QueueClass, jobName: string, payload: object, opts?: {delayMs?, jobId?}): Promise<JobId>
OutboxFacade.append(tx, e: {aggregateType, aggregateId, eventType, eventVersion, payload, causationId?}): EventId
InboxFacade.consume(consumerName: string, job: Job, handler: (tx, event) => Promise<void>): Promise<void>
AuditFacade.record(tx, entry: AuditEntry): void
AuditFacade.recordSensitiveRead(ctx, entry: SensitiveReadEntry): Promise<void>
ControlPlaneFacade.getStatus(tenantId): Promise<{status, statusVersion}>
ControlPlaneFacade.capability(tenantId, capability: Capability): Promise<CapabilityMode>
EntitlementFacade.isEnabled(tenantId, moduleCode): Promise<boolean>
QuotaService.consume(tx, quotaCode, delta: DecimalString): Promise<void>
ConfigFacade.resolve(ctx, namespace, scope: {type, id?}, asOf?: IsoDate): Promise<ResolvedConfig>
CustomFieldFacade.definitions(ctx, entity): Promise<CustomFieldDefinitionDto[]>
CustomFieldFacade.validate(ctx, entity, values: Record<string, unknown>): Promise<ValidationResult>
IdentityFacade.getUser(ctx, userId): Promise<UserDto>
IdentityFacade.getPerson(ctx, personId, fields: string[], purpose: string): Promise<PersonDto>
IdentityFacade.createPerson(tx, input: CreatePersonInput): Promise<PersonId>
IdentityFacade.updatePersonPii(tx, personId, fields: PiiFieldInput[]): Promise<void>
AuthorizationFacade.check(ctx, permission: PermissionKey, resource: ResourceRef): Promise<Decision>
AuthorizationFacade.scopesFor(ctx, userId, permission): Promise<Scope[]>
AuthorizationFacade.hasSystemRole(ctx, roleCode): Promise<boolean>
OrgFacade.getUnit(ctx, id, asOf?) / getAncestors(ctx, unitId, asOf) / getDescendants(ctx, unitId, asOf) / getLegalEntity(ctx, id) / getLocation(ctx, id)
CryptoFacade.encryptField(ctx, cls: 'A'|'B'|'C', purpose, plaintext: Buffer): Promise<Buffer>
CryptoFacade.decryptField(ctx, cls, purpose, ciphertext: Buffer): Promise<Buffer>
CryptoFacade.blindIndex(ctx, cls: 'A'|'B', fieldKey, value: string): Promise<{bidx: Buffer, version: number}>
CryptoFacade.scheduleClassShred(tenantId, cls: 'A'|'B'): Promise<never>   // R2b implementation; R0 throws CRYPTO_SHRED_NOT_AVAILABLE
StorageFacade.initiateUpload(ctx, req) / authorize(ctx, objectId, action) / linkOwner(tx, objectId, ownerRef) / delete(ctx, objectId)
NotificationFacade.request(tx, req: {recipientUserId, templateKey, variables, channels?, dedupeKey, critical}): void
WorkflowFacade.start(tx, req: {definitionKey, subjectType, subjectId, requesterUserId, context}): Promise<InstanceId>
WorkflowFacade.cancel(tx, instanceId, reason): Promise<void>
WorkflowActionRegistry.register(handlerKey, handler)
Ports: IdentityProviderPort, IStorageProvider [BP §3.4.2], IMalwareScanner, KmsPort, EmailPort, WebPushPort,
       ApproverResolverPort, AvailabilityPort, ReportingLinePort, NotificationPreferencePort,
       PeriodStateFacade.stateFor(ctx, entityId, period) → 'OPEN' until R2a, PayrollRunStateFacade.hasRunInFlight(tenantId) → false until R2a
```

## Frozen Events

```text
control.tenant.status_changed.v1  control.tenant.provisioned.v1  config.entitlements.changed.v1  config.quota.threshold_reached.v1
identity.user.invited.v1  identity.user.activated.v1  identity.user.deactivated.v1  authz.role_assignment.changed.v1
org.legal_entity.changed.v1  org.unit.changed.v1  org.location.changed.v1  org.cost_centre.changed.v1  config.value.changed.v1
workflow.instance.started.v1  workflow.task.created.v1  workflow.task.completed.v1  workflow.task.escalated.v1  workflow.instance.completed.v1
storage.document.uploaded.v1  storage.document.verified.v1  storage.document.rejected.v1  config.custom_field.published.v1
Envelope: JobEnvelope v1 {v, kid, tenantId, actorId, actorType, iat, nonce, jobName, payloadHash, hmac}; expiry 24 h.
Queues: platform, notifications, documents, exports, imports, billing, payroll, ai (+ .dlq each). Retry: 5 s × 2, ±20 %, 8 attempts.
```

## Frozen Permissions / Entitlements

```text
Permissions: identity.user.{read,invite,manage} identity.scim.manage identity.sso.manage
  authz.role.{read,write} authz.assignment.{read,write}
  org.entity.{read,write} org.unit.{read,write} org.location.{read,write} org.cost_centre.{read,write}
  config.entitlement.read config.value.{read,write} config.custom_field.write
  workflow.definition.{read,write,publish} workflow.instance.{read,cancel,retry} workflow.queue.read workflow.delegation.manage
  notification.template.{read,write} notification.channel.write notification.log.read
  audit.event.{read,read_ip,verify} storage.object.delete data.class_a.read data.class_b.read
System roles: TENANT_ADMIN HR_ADMIN HR_VIEWER MANAGER EMPLOYEE AUDITOR WORKFLOW_DESIGNER
Operator roles: SUPER_ADMIN PLATFORM_SRE PLATFORM_READONLY
Scopes: TENANT LEGAL_ENTITY ORG_UNIT LOCATION COST_CENTRE SELF REPORTS
Modules [BP §2.4]: CORE_HR LEAVE ATTENDANCE PAYROLL_INDIA EXPENSES ITSM_ASSETS PERFORMANCE LEARNING RECRUITMENT TIMESHEETS
  MOBILE_BIOMETRIC WHATSAPP_BOT AI_ASSISTANT NOCODE_WORKFLOWS ESIGN PROCUREMENT_FACILITIES
Quotas [BP §2.4]: max_active_employees monthly_ocr_pages monthly_ai_tokens monthly_whatsapp_conversations storage_gb api_rate_tier
Capabilities: SIGN_IN_READ WRITE PAYSLIP_DOWNLOAD DATA_EXPORT PAYROLL_START PAYOUT_INFLIGHT STATUTORY_DOWNLOAD
  OFFLINE_PUNCH_INGEST BOT_WEBHOOK_INBOUND OUTBOUND_NOTIFY_NONCRITICAL
```

## Frozen Errors / API Paths

```text
Errors: every code in §7.4 (AUTH_*, AUTHZ_*, TENANT_*, ENTITLEMENT_*, QUOTA_*, VALIDATION_*, DOMAIN_*, CONFLICT_*, CONTROL_*,
  NOT_FOUND_*, IDEMPOTENCY_*, INTEGRATION_*, RATE_LIMIT_*, SYSTEM_*, CRYPTO_*, STORAGE_*)
Paths: LLD-R0-API-001..069 routes exactly as §7.1 (with P3-PATCH-02), /scim/v2/{Users,Groups}, /healthz, /readyz
```

## Frozen Configuration Contracts

```text
NOT FROZEN — [LLD-DECISION — PROVISIONAL]: layer model L0..L5 and value-resolution precedence USER → ORG_UNIT ancestors → LOCATION → LEGAL_ENTITY → TENANT → L1 → L0, L1 ceiling (two separate concepts, §6.6)
app.config_values shape; namespace registration {key, schema, allowedScopes, entitlement?, piiAllowed:false}
Feature flag evaluation L0 → GLOBAL → PLAN_TIER → TENANT
Redis key conventions t:{tenantId}:…, ctl:…, q:…, rl:…; rate-limit tiers [BP §11.2]
Custom fields: ≤ 50 active per entity; pii_class ⇒ encrypted, not reportable; custom_fields jsonb ≤ 8192 bytes + schema_version
```

## Frozen Seed / Reference Contracts

```text
control.capability_matrix matrix_version 1 (§6.5)   ref.modules, ref.quotas   ref.permissions + system roles + SoD seeds
ref.retention_policies record types (values are SEED, OPEN-R0-06)   ref.event_registry v1 schemas   ref.notification_templates keys
```

## Frozen ADRs

```text
LLD-R0-ADR-001 … LLD-R0-ADR-010 — APPROVED 2026-12-01 (ADR-003 mode selection pending spike; ADR-009 vendor OPEN-R0-02)
```

## Frozen Cross-Release Constraints

```text
1. TenantTx ≤ 5 s; no I/O inside transactions; long work = read → compute outside → persist (ADR-001).
2. Tenant context only from: JWT tid, signed job envelope, verified webhook mapping, verified credential mapping, platform scheduler (ADR-005).
3. No BYPASSRLS; control schema allowlist; app tables ENABLE+FORCE RLS with tenant_isolation; composite FKs; tenant-leading composite indexes.
4. Money: NUMERIC(15,4)/(20,4), leave NUMERIC(10,4), decimal.js, MoneyString on the wire; no JS number, no bigint minor units.
5. Ledgers/audit append-only; corrections are compensating rows; audit chain per tenant via head registry (ADR-007).
6. Outbox in the same TenantTx as the business write; relay claim → publish → ack; consumers idempotent via inbox (ADR-004).
7. Ledgers reference person_id only; identifiers in person_pii (ADR-006).
8. Class A/B values never in events, logs, metrics, Redis or provider plaintext.
9. Unlisted tenant states deny every capability; writes fail closed when status is unknown.
10. API: /api/v1, RFC 9457, Idempotency-Key 24 h, cursor ≤ 200, ETag/If-Match, UUIDv7, ISO-8601 with offset.
11. PeriodStateFacade must be called by every R1 leave/attendance mutation (no-op until R2a) [BP §1.5].
12. Storage objects write-once; keys server-generated; A/B encrypted before leaving the platform.
```

## Master Index

| Release | Status | Version | Scope | Feature IDs | Dependencies | Prerequisites | Design Decisions | Unresolved Decisions | Cross-Release Dependencies | Traceability | Implementation Readiness |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R0 | APPROVED (2026-12-01); baseline FROZEN | 1.0 | Platform foundation, security, control plane | PA-01..07, PA-09, PA-13, PA-21, PA-23, PA-26, PA-28, PA-29 | none outside R0 | Phase 0 (CKPT-PHASE0-03) | ADR-001..010 APPROVED; CONF-R0-19 APPROVED; CONF-R0-20 and configuration hierarchy PROVISIONAL | OPEN-R0-01, -02, -03, -06, -07 | Feeds R1–R5 via FC-R0-v1.0 | 14/14 features, 62 REQ, 48 TRC, 73 tests (design-traced) | READY — first slice S00 (§17) |

## Contract Integrity Check

- Stable IDs: REQ-R0-001..062, TRC-R0-001..048, DOM-001..014, DB-000..064 (65 catalog entries; 64 logical tables; 157 physical DDL objects, §6.2.7), API-001..069, EVT-001..022, JOB-001..025, SEC-001..015, TEST-001..073, ADR-001..010, CONF-R0-19..20 — allocated once, no reuse, no gaps; no ranges reserved.
- No contradictory contracts found after P3-PATCH-01/02.
- No undocumented breaking changes (first snapshot).
- Ownership resolved for every table and event (§5.1).
- No silent semantic changes vs Phase 0 decisions (CONF-R0-05/06 changes recorded in ERRATA-R0-01/02).

> HISTORICAL CHECKPOINT — SUPERSEDED BY CKPT-R0-REM-03

```text
CHECKPOINT

Checkpoint ID: CKPT-R0-P3
Current Release: R0
Completed Sections: 1–20
Pending Sections: none
Pre-allocated IDs: none reserved; allocated in Part 3 — LLD-R0-TEST-001..073, CONF-R0-19..20, P3-PATCH-01..02
Frozen Decisions: snapshot FC-R0-v1.0 (FROZEN-PENDING-APPROVAL)
Open Decisions: OPEN-R0-01, -02 (vendor), -03, -06, -07; OPEN-R1-01..03; OPEN-R2a-01..02
Conflicts: CONF-R0-19, CONF-R0-20 (temporary decisions applied)
Next Exact Section: none — release complete; await approval and "Proceed with R1"
```

## RELEASE COMPLETION CHECKPOINT

Persistent state updated in this session: `CURRENT_STATE.md`, `progress.md`, `NEXT_ACTIONS.md`, `BLOCKERS.md`, `FROZEN_CONTRACTS.md`, `ADR-INDEX.md`, `TRACEABILITY_MATRIX.md`, `EMS_LLD_Master_Index.md`, `ARCHITECTURE_AUDIT.md`, `DB_CONTRACTS.md`, `API_CONTRACTS.md`, `EVENT_CONTRACTS.md`. `ERRATA.md` unchanged (no correction to an issued LLD).

> HISTORICAL HANDOFF (CKPT-R0-P3) — SUPERSEDED BY CKPT-R0-REM-03; current state: `Docs/architecture/CURRENT_STATE.md`

```text
=== EMS SESSION HANDOFF ===

Release: R0
Status: LLD COMPLETE (design) — Architecture Owner approval PENDING
Current Section: 20 (complete)
Current Task: none — await approval of R0 LLD and "Proceed with R1"

Completed:
- Docs/master/EMS_LLD_R0_v1.0.md Sections 1–20 (Parts 1–3, CKPT-R0-P1, CKPT-R0-P2, CKPT-R0-P3)

In Progress:
- none

Remaining:
- Architecture Owner review/approval of ADR-001..009 and snapshot FC-R0-v1.0
- ADR-003 spike in implementation week 1
- R1 LLD (on "Proceed with R1")

Frozen Contracts:
- FC-R0-v1.0 (FROZEN-PENDING-APPROVAL)

Latest ADRs:
- LLD-R0-ADR-001..009 (PROPOSED)

Open Decisions:
- OPEN-R0-01, OPEN-R0-02 (vendor), OPEN-R0-03, OPEN-R0-06, OPEN-R0-07; OPEN-R1-01..03; OPEN-R2a-01..02

Conflicts:
- CONF-R0-19 (KMS keys, no root key, multi-Region replicas) and CONF-R0-20 (SCIM RFC 7644 paging exception) — corrected by ERRATA-R0-03/04; OPEN, Architecture Owner approval required

Blockers:
- none Tier-1

Stable IDs:
- next free: REQ-R0-063, TRC-R0-049, LLD-R0-DOM-015, DB-065, API-070, EVT-023, JOB-026, SEC-016, TEST-074, ADR-010, CONF-R0-21, OPEN-R0-08, ERRATA-R0-03, BLK-R0-01

Files Changed:
- Docs/master/EMS_LLD_R0_v1.0.md (new) and the state files listed above

Traceability:
- R0 14/14 features design-traced (TRC-R0-001..048); status IN_PROGRESS until implementation evidence

Next Exact Action:
- Wait for Architecture Owner approval and the explicit command "Proceed with R1"

Resume Rule:
Validate project state and continue only from Next Exact Action.
===========================
```

R0 LLD COMPLETE — PROJECT STATE CHECKPOINTED — Awaiting 'Proceed with R1'

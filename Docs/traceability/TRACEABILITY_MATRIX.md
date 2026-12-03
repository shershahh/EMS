# EMS Traceability Matrix

Cumulative, authoritative traceability ledger. R0 design-traced 2026-12-01 (CKPT-R0-P3); R0 design APPROVED 2026-12-01 — R0 rows stay `IN_PROGRESS` (designed, not implemented) until implementation and tests pass. Blueprint: `EMS_Master_Blueprint_v5.1.pdf` (v5.1). Baseline generated in Phase 0 on 2026-12-01 from §14 (pp52-59) and §8.3 (pp38-39); 221 features, one feature-level Requirement ID each.

## Rules

- Feature-level REQ IDs below are permanent. Release LLD Section 3 adds sub-requirement REQ IDs from the next free number of that release's range and appends them in that release's section.
- A feature is `TRACED` only when every material sub-requirement maps to implementation section, DB objects, API, events/jobs and test IDs. A listed Feature ID alone is not traceability.
- Status values: `PLANNED`, `IN_PROGRESS`, `PARTIALLY_COMPLETE`, `BLOCKED`, `VERIFIED`, `COMPLETE`.
- `—` = not yet designed (Phase 0).

## Allocation ledger

| Release | Range | Next free |
|---|---|---|
| R0 | REQ-R0-001 … REQ-R0-062 | REQ-R0-063 |
| R1 | REQ-R1-001 … REQ-R1-118 (052–118 = sub-requirements, R1 LLD §3.1; TRC-R1-001..051; tests TEST-001..082 §15.1; 51/51 features design-traced; design APPROVED/FROZEN 2026-12-02) | REQ-R1-119 |
| R2a | REQ-R2a-001 … REQ-R2a-038 | REQ-R2a-039 |
| R2b | REQ-R2b-001 … REQ-R2b-030 | REQ-R2b-031 |
| R3 | REQ-R3-001 … REQ-R3-033 | REQ-R3-034 |
| R4 | REQ-R4-001 … REQ-R4-041 | REQ-R4-042 |
| R5 | REQ-R5-001 … REQ-R5-014 | REQ-R5-015 |

## R0

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R0-001 | PA-01 | Identity: OIDC SSO, MFA, SAML and SCIM (Enterprise) | P0 | R0 | none | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.2, §7.1, §11.5 | DB-007..011, DB-021, DB-022 | API-001..013, API-055 | EVT-005..008, JOB-020 | TEST-001..007, TEST-016, TEST-019 | ADR-005, ADR-006, ADR-009 | IN_PROGRESS |
| REQ-R0-002 | PA-02 | RBAC and contextual or ABAC resource access | P0 | R0 | PA-01 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.3, §13.1 | DB-028..030, DB-054..057 | API-014..019 | EVT-008, JOB-024 | TEST-008..010 | — | IN_PROGRESS |
| REQ-R0-003 | PA-03 | Organization configuration: entities, departments, teams, locations, cost centres | P0 | R0 | none | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.4, §6.2.4 | DB-031..035 | API-020..028 | EVT-009..012 | TEST-011, TEST-012 | — | IN_PROGRESS |
| REQ-R0-004 | PA-04 | Tenant settings, isolation controls, RLS and TenantTx, tenant routing | P0 | R0 | PA-01 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.1, §6, §7, §8 | DB-000, DB-002, DB-027 | all (standards §7.2–7.4) | JobEnvelope (all JOB) | TEST-013..025, TEST-068 | ADR-001, ADR-002, ADR-003 | IN_PROGRESS |
| REQ-R0-005 | PA-05 | Audit and security events (hash-chained, sensitive-read audit) | P0 | R0 | PA-04 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.5, §13.4 | DB-006, DB-024, DB-038..041 | API-045, API-046, API-069 | JOB-006..009 | TEST-026..030 | ADR-007, ADR-008 | IN_PROGRESS |
| REQ-R0-006 | PA-06 | Workflow runtime: JSON graphs, timers, approver resolution, versioning | P0 | R0 | PA-02, PA-03, PA-07 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.2.5, §11.1 | DB-047..053 | API-033..041, API-053 | EVT-014..018, JOB-011, JOB-012, JOB-023 | TEST-031..035 | — | IN_PROGRESS |
| REQ-R0-007 | PA-07 | Notification engine and channel and template configuration | P0 | R0 | PA-04 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.11, §11.2 | DB-043..046, DB-063 | API-042..044 | JOB-013, JOB-014 | TEST-036, TEST-037 | — | IN_PROGRESS |
| REQ-R0-008 | PA-09 | Feature flags, entitlement checks, system configuration | P0 | R0 | PA-04 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.8, §6.6 | DB-012..015, DB-023, DB-036, DB-037, DB-058, DB-059 | API-029..032, API-061..063 | EVT-003, EVT-004, EVT-013, EVT-021 | TEST-038..041 | — | IN_PROGRESS |
| REQ-R0-009 | PA-13 | Control plane: tenant lifecycle and capability-matrix kill-switch | P0 | R0 | PA-04 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.2.1–5.2.3, §5.4.7 | DB-001..005, DB-019, DB-020 | API-056..060 | EVT-001, EVT-002, JOB-003, JOB-016, JOB-017 | TEST-042..046 | ADR-002 | IN_PROGRESS |
| REQ-R0-010 | PA-21 | IStorageProvider, R2 adapter, upload and malware pipeline | P0 | R0 | PA-04 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.2.4, §5.4.10, §11.3 | DB-016, DB-017, DB-042, DB-062 | API-047..052, API-064, API-065 | EVT-019, EVT-020, EVT-022, JOB-010, JOB-015, JOB-021, JOB-025 | TEST-047..050 | ADR-008 | IN_PROGRESS |
| REQ-R0-011 | PA-23 | Data classification and key hierarchy: Class A, B, C, per-class HMAC | P0 | R0 | PA-04 | §14.1 p52; §8.3 p38 | Platform & Admin | R0 §5.4.9, §13.2 | DB-018, DB-022, DB-060, DB-061 | API-066 | JOB-018, JOB-019 | TEST-051..056 | ADR-010 (CONF-R0-19) | IN_PROGRESS |
| REQ-R0-012 | PA-26 | Observability platform: OpenTelemetry, SLO dashboards, alerting | P0 | R0 | none | §14.1 p53; §8.3 p38 | Platform & Admin | R0 §14.1 | — | API-054 | JOB-005, JOB-017, JOB-022 | TEST-057, TEST-058, TEST-073 | — | IN_PROGRESS |
| REQ-R0-013 | PA-28 | Security operations baseline: secrets, scanning gates, penetration testing | P0 | R0 | none | §14.1 p53; §8.3 p38 | Platform & Admin | R0 §14.5, §15.3 | — | — | — | TEST-059..061 | — | IN_PROGRESS |
| REQ-R0-014 | PA-29 | Outbox and inbox event backbone and BullMQ queue classes | P0 | R0 | PA-04 | §14.1 p53; §8.3 p38 | Platform & Admin | R0 §9 | DB-020, DB-025, DB-026, DB-064 | API-067, API-068 | EVT-001..022 registry, JOB-001..005 | TEST-062..067 | ADR-004 | IN_PROGRESS |

### R0 decision-closure annotations (2026-12-01)

Historical (decision closure). Superseded for mapping purposes by the R0 LLD rows above and the sub-requirements below. 11 of the 14 R0 rows carry a decision; REQ-R0-002 (PA-02), REQ-R0-003 (PA-03) and REQ-R0-006 (PA-06) are affected by no closed or open decision (verified 2026-12-01).

| Requirement ID | Feature | Blueprint ref | Decisions applied | ADR required | Status |
|---|---|---|---|---|---|
| REQ-R0-001 | PA-01 | §5.1 p29, §1.1 p14 | OPEN-R0-02 (managed IdP via `IdentityProviderPort`, vendor open); CONF-R0-07 (SCIM credential mapping) | Yes (IdP port; credential sources) | PLANNED |
| REQ-R0-004 | PA-04 | §1.1 pp14-15 | CONF-R0-01, -03, -04, -05 (ERRATA-R0-01), -07, -14 | Yes (control allowlist; TenantTx boundary; PgBouncer/Prisma) | PLANNED |
| REQ-R0-005 | PA-05 | §1.4 p16, §11.6 p47 | CONF-R0-08 (WORM export target), -12, -13 (`audit_events`); OPEN-R0-06 (audit-chain retention seed) | Yes (`audit_events` family) | PLANNED |
| REQ-R0-007 | PA-07 | §5.1 p29, §11.4 p46 | OPEN-R0-03 (email/push vendors; port defined, adapter vendor open) | No | PLANNED |
| REQ-R0-008 | PA-09 | §2.4, §1.1 p15 | CONF-R0-04 (entitlements in the `control` allowlist); configuration hierarchy contract (master prompt §6.6) | No | PLANNED |
| REQ-R0-009 | PA-13 | §2.1-2.3 pp20-21 | CONF-R0-10, -17; OPEN-R0-07 (second Super-Admin for two-person flows) | No | PLANNED |
| REQ-R0-010 | PA-21 | §3.4 pp24-26 | CONF-R0-08, -11, -18 | Yes (S3 WORM adapter) | PLANNED |
| REQ-R0-011 | PA-23 | §1.9 pp18-19 | OPEN-R0-04 CLOSED (per-tenant CMK + telemetry); CONF-R0-09; CONF-R0-16; OPEN-R0-06 (retention/shred periods) | No | PLANNED |
| REQ-R0-012 | PA-26 | §11.3 pp45-46 | OPEN-R0-01 (RPO/RTO proposals); OPEN-R0-03 (observability backend vendor) | No | PLANNED |
| REQ-R0-013 | PA-28 | §5.2 p30, §11.10 p47 | CONF-R0-15; OPEN-R0-03 (secret-store vendor) | No | PLANNED |
| REQ-R0-014 | PA-29 | §1.2 pp15-16 | CONF-R0-06 (ERRATA-R0-02) | Yes (relay boundary) | PLANNED |

### R0 sub-requirements (R0 LLD §3.1; traceability records TRC-R0-001..048 in R0 LLD §3.2)

Status IN_PROGRESS = designed in the R0 LLD, not yet implemented. TRACED requires implementation evidence.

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
| REQ-R0-039 | REQ-R0-008 | Feature flags and configuration hierarchy L0–L5 | master prompt §6.6 ([LLD-DECISION]) |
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

## R1

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R1-001 | PA-08 | Notification preferences | P1 | R1 | PA-07 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §5.4.12, 11.2 (TRC-R1-001) | DB-055 | API-083 | — | TEST-001 | — | IN_PROGRESS |
| REQ-R1-002 | PA-10 | Integrations configuration: outbound webhooks, API keys | P1 | R1 | PA-09 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §5.4.11, 11.5, 13.3 (TRC-R1-002) | DB-052..054, DB-075; R0 DB-009 | API-079..082 | EVT-027, JOB-018, JOB-029 | TEST-002, TEST-003, TEST-004 | LLD-R1-ADR-003 | IN_PROGRESS |
| REQ-R1-003 | PA-11 | Admin monitoring (minimal): DLQ, job failures, tenant health | P1 | R1 | PA-05, PA-26 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §14.1 (TRC-R1-003) | DB-072 | API-101 | JOB-023 | TEST-005 | — | IN_PROGRESS |
| REQ-R1-004 | PA-14 | Control plane: entitlement and quota console | P1 | R1 | PA-13, PA-09 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §12.1 (TRC-R1-004) | R0 DB-012, DB-013, DB-023 | API-093; R0 API-061, API-062 | R0 EVT-003 | TEST-006 | — | IN_PROGRESS |
| REQ-R1-005 | PA-15 | Control plane: billing and usage console | P1 | R1 | PA-14, BL-01 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §5.4.9, 12.1 (TRC-R1-005) | DB-056..069, DB-079, DB-080 | API-094..099, API-102 | — | TEST-007 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-006 | PA-17 | Tenant onboarding anti-abuse: verified entity, trial limits | P1 | R1 | PA-13 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §5.4.9, 13.3 (TRC-R1-006) | DB-070, DB-071; R0 DB-001 | API-090..092, API-100 | EVT-033, JOB-025 | TEST-008, TEST-009 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-007 | PA-19 | Import, export and migration toolkit with dry-run and rollback | P1 | R1 | PA-03, PA-21 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §5.4.10, 11 (TRC-R1-007) | DB-048..051, DB-074 | API-073..078 | EVT-025, EVT-026, JOB-009..012 | TEST-010, TEST-011, TEST-012, TEST-082 | — | IN_PROGRESS |
| REQ-R1-008 | PA-25 | Internationalization, fiscal-year and time-zone settings | P1 | R1 | PA-03 | §14.1 p52; §8.3 p38 | Platform & Admin | R1 §6.6, 12.1 (TRC-R1-008) | R0 DB-031, DB-034, DB-036 | R0 API-030, API-031 | — | TEST-013 | — | IN_PROGRESS |
| REQ-R1-009 | PA-30 | Noisy-neighbour controls: per-tenant quotas, fair-share scheduling | P1 | R1 | PA-29 | §14.1 p53; §8.3 p38 | Platform & Admin | R1 §8, 9 (TRC-R1-009) | — | — | JOB-024 | TEST-014 | — | IN_PROGRESS |
| REQ-R1-010 | BL-01 | Subscription checkout (Rail 1: UPI AutoPay or e-Mandate) and plan management | P1 | R1 | PA-13, PA-09 | §14.2 p53; §8.3 p38 | Billing & Subscription | R1 §5.2.10, 5.4.9 (TRC-R1-010) | DB-056, DB-057, DB-059, DB-060 | API-084, API-086, API-087 | EVT-028, JOB-006, JOB-028 | TEST-015, TEST-016 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-011 | BL-02 | Invoicing with GST: GSTIN capture, SAC, place of supply | P1 | R1 | BL-01 | §14.2 p53; §8.3 p38 | Billing & Subscription | R1 §5.2.11, 5.4.9 (TRC-R1-011) | DB-058, DB-061..063, DB-077, DB-079, DB-080 | API-085, API-088 | EVT-029, JOB-027 | TEST-017 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-012 | BL-04 | Invoice and annual-prepay rail (Rail 3) with receivables ledger | P1 | R1 | BL-02 | §14.2 p53; §8.3 p38 | Billing & Subscription | R1 §5.2.11, 5.4.9 (TRC-R1-012) | DB-062, DB-064..066, DB-082 | API-096, API-097 | EVT-031 | TEST-018 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-013 | BL-09 | Dunning and grace engine (rail-aware) | P1 | R1 | BL-01, BL-04 | §14.2 p53; §8.3 p38 | Billing & Subscription | R1 §5.2.12 (TRC-R1-013) | DB-069; R0 DB-004 | API-098; R0 API-059, API-060 | EVT-030, JOB-007; R0 EVT-001 | TEST-019, TEST-020 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-014 | BL-11 | Free-tier enforcement, billable-employee snapshots, anti-abuse | P1 | R1 | PA-17, HR-01 | §14.2 p53; §8.3 p38 | Billing & Subscription | R1 §5.4.9, 5.4.1 (TRC-R1-014) | DB-067; R0 DB-023 | API-089 | EVT-032, JOB-005 | TEST-021, TEST-022 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-015 | BL-12 | Billing webhook integrity and daily gateway reconciliation | P1 | R1 | BL-01 | §14.2 p53; §8.3 p38 | Billing & Subscription | R1 §5.4.9, 11.5 (TRC-R1-015) | DB-068, DB-081 | R0 API-055 (provider `razorpay`), API-099 | JOB-008, JOB-028 | TEST-023, TEST-024 | LLD-R1-ADR-001 | IN_PROGRESS |
| REQ-R1-016 | ES-01 | Employee self-service dashboard | P1 | R1 | HR-01, ES-11 | §14.3 p53; §8.3 p38 | Employee | R1 §5.4.4 (TRC-R1-016) | — (facades) | API-049 | — | TEST-025 | — | IN_PROGRESS |
| REQ-R1-017 | ES-02 | Employee profile: view and update permitted data | P1 | R1 | HR-01 | §14.3 p53; §8.3 p38 | Employee | R1 §5.4.1 (TRC-R1-017) | DB-001, DB-002; R0 DB-021, DB-022 | API-009 | EVT-002 | TEST-026 | — | IN_PROGRESS |
| REQ-R1-018 | ES-03 | My documents: secure upload and download | P1 | R1 | PA-21, HR-01 | §14.3 p53; §8.3 p38 | Employee | R1 §5.4.7 (TRC-R1-018) | DB-046; R0 DB-042 | API-070; R0 API-047..052 | R0 EVT-019, EVT-020 | TEST-027 | — | IN_PROGRESS |
| REQ-R1-019 | ES-04 | My requests: timeline, status, comments | P1 | R1 | TK-01 | §14.3 p53; §8.3 p38 | Employee | R1 §5.4.4, 5.4.5 (TRC-R1-019) | DB-029, DB-036, DB-037 | API-048, API-057, API-058 | JOB-020 | TEST-028 | LLD-R1-ADR-002 | IN_PROGRESS |
| REQ-R1-020 | ES-05 | Request catalog: unified request creation | P1 | R1 | TK-02 | §14.3 p53; §8.3 p38 | Employee | R1 §5.4.5 (TRC-R1-020) | DB-032, DB-033 | API-053, API-054 | EVT-016 | TEST-029 | LLD-R1-ADR-002 | IN_PROGRESS |
| REQ-R1-021 | ES-06 | My tasks and acknowledgments | P1 | R1 | ES-11 | §14.3 p53; §8.3 p38 | Employee | R1 §5.4.4 (TRC-R1-021) | DB-026 | API-042 | EVT-005, EVT-022, JOB-019 | TEST-030 | — | IN_PROGRESS |
| REQ-R1-022 | ES-08 | Announcements: targeted company communications | P1 | R1 | PA-07 | §14.3 p53; §8.3 p38 | Employee | R1 §5.2.18, 5.4.8 (TRC-R1-022) | DB-047 | API-071, API-072 | EVT-024, JOB-014 | TEST-031 | — | IN_PROGRESS |
| REQ-R1-023 | ES-11 | Unified action inbox: bulk approve, delegation, out-of-office, deep-link approvals | P1 | R1 | PA-06, PA-29 | §14.3 p53; §8.3 p38 | Employee | R1 §5.2.13, 5.4.4 (TRC-R1-023) | DB-026..028; R0 DB-053, DB-009 | API-042..047; R0 API-053 | JOB-019, JOB-017; R0 EVT-015..017 | TEST-032, TEST-033, TEST-034, TEST-035 | — | IN_PROGRESS |
| REQ-R1-024 | ES-12 | Installable PWA: ESS shell and push notifications | P1 | R1 | ES-01 | §14.3 p53; §8.3 p38 | Employee | R1 §12.1 (TRC-R1-024) | R0 DB-046 | R0 API-043 | — | TEST-036 | — | IN_PROGRESS |
| REQ-R1-025 | MG-01 | Team dashboard: headcount, availability, status | P1 | R1 | HR-01, LV-02 | §14.4 p54; §8.3 p38 | Manager | R1 §5.4.1 (TRC-R1-025) | DB-002, DB-017, DB-025 | API-018, API-019 | — | TEST-037 | — | IN_PROGRESS |
| REQ-R1-026 | MG-02 | Leave approvals: approve, reject, return, delegate | P1 | R1 | LV-02, ES-11 | §14.4 p54; §8.3 p38 | Manager | R1 §5.2.5, 5.4.2 (TRC-R1-026) | DB-014 | API-032; R0 API-041 | EVT-010 | TEST-038 | — | IN_PROGRESS |
| REQ-R1-027 | MG-03 | Request approvals: assets, software, reimbursement, other | P1 | R1 | PA-06, ES-11 | §14.4 p54; §8.3 p38 | Manager | R1 §5.2.7, 5.4.5 (TRC-R1-027) | DB-033, DB-034 | API-042, API-043; R0 API-041 | EVT-017; R0 EVT-018 | TEST-039 | LLD-R1-ADR-002 | IN_PROGRESS |
| REQ-R1-028 | MG-05 | Team leave calendar | P1 | R1 | LV-02 | §14.4 p54; §8.3 p38 | Manager | R1 §5.4.2 (TRC-R1-028) | DB-014 | API-033 | — | TEST-040 | — | IN_PROGRESS |
| REQ-R1-029 | MG-07 | Onboarding tasks: manager checklist and progress | P1 | R1 | HR-02 | §14.4 p54; §8.3 p38 | Manager | R1 §5.2.3, 5.4.1 (TRC-R1-029) | DB-006, DB-007 | API-014, API-015 | EVT-005 | TEST-041 | — | IN_PROGRESS |
| REQ-R1-030 | HR-01 | Employee master: effective-dated employment information and history | P1 | R1 | PA-03 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.1, 5.4.1, 6.2 (TRC-R1-030) | DB-001..004, DB-078; R0 DB-037 | API-001..003, API-005..007 | EVT-001..004, JOB-021, JOB-022 | TEST-042, TEST-043, TEST-044 | — | IN_PROGRESS |
| REQ-R1-031 | HR-02 | Onboarding: checklist, tasks, documents, progress | P1 | R1 | HR-01, PA-06, HR-11, CL-02 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.3, 5.4.1 (TRC-R1-031) | DB-005..007 | API-012..015 | EVT-005, EVT-006 | TEST-045 | — | IN_PROGRESS |
| REQ-R1-032 | HR-04 | Leave policy setup: types, eligibility, accrual, carry-forward, caps | P1 | R1 | HR-01 | §14.5 p54; §8.3 p38 | HR | R1 §5.4.2, 6.2 (TRC-R1-032) | DB-010..013 | API-020..022 | EVT-013 | TEST-046 | — | IN_PROGRESS |
| REQ-R1-033 | HR-05 | Leave administration: balances, ledger, corrections | P1 | R1 | LV-01 | §14.5 p54; §8.3 p38 | HR | R1 §5.4.2 (TRC-R1-033) | DB-015..017 | API-023..025 | EVT-012 | TEST-047 | — | IN_PROGRESS |
| REQ-R1-034 | HR-06 | Leave rollback and cancellation with balance refund | P1 | R1 | LV-02 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.5 (TRC-R1-034) | DB-014..017 | API-030, API-031 | EVT-011 | TEST-048 | — | IN_PROGRESS |
| REQ-R1-035 | HR-07 | Leave timeout rules: escalation | P1 | R1 | LV-02, PA-06 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.5, 11.1 (TRC-R1-035) | DB-012; R0 DB-051 | — (policy fields in API-021) | R0 EVT-017 | TEST-049 | — | IN_PROGRESS |
| REQ-R1-036 | HR-08 | Employee changes: transfer, manager, location, title (effective-dated) | P1 | R1 | HR-01 | §14.5 p54; §8.3 p38 | HR | R1 §5.4.1 (TRC-R1-036) | DB-002 | API-004 | EVT-002, EVT-004 | TEST-050 | — | IN_PROGRESS |
| REQ-R1-037 | HR-11 | HR documents and letters: templates and merge (offer, appointment, confirmation) | P1 | R1 | HR-01, PA-21 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.16, 5.4.7 (TRC-R1-037) | DB-043..045 | API-066..069 | EVT-023, JOB-013 | TEST-051, TEST-082 | — | IN_PROGRESS |
| REQ-R1-038 | HR-12 | Policy acknowledgments: publication and tracking (HR view) | P1 | R1 | CL-02 | §14.5 p54; §8.3 p38 | HR | R1 §5.4.6 (TRC-R1-038) | DB-041, DB-042 | API-064 | EVT-021 | TEST-052 | — | IN_PROGRESS |
| REQ-R1-039 | HR-13 | HR reports: headcount, joiners and leavers, leave balances, CSV export | P1 | R1 | HR-01, LV-01 | §14.5 p54; §8.3 p38 | HR | R1 §5.4.10 (TRC-R1-039) | DB-051 (reads DB-001, DB-002, DB-017) | API-077, API-078 | EVT-026, JOB-012 | TEST-053 | — | IN_PROGRESS |
| REQ-R1-040 | HR-17 | Probation confirmation and extension workflow | P1 | R1 | HR-01, HR-11, PA-06 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.4, 5.4.1 (TRC-R1-040) | DB-008 | API-016, API-017 | EVT-007, JOB-016 | TEST-054 | — | IN_PROGRESS |
| REQ-R1-041 | HR-18 | Org chart and reporting lines (read-only, permission-aware) | P1 | R1 | HR-01, PA-03 | §14.5 p54; §8.3 p38 | HR | R1 §5.4.1, 13.1 (TRC-R1-041) | DB-002 | API-008 | EVT-004 | TEST-055, TEST-056 | — | IN_PROGRESS |
| REQ-R1-042 | HR-22 | Data change requests (bank, address, PAN) with proof and approval | P1 | R1 | HR-01, PA-06 | §14.5 p54; §8.3 p38 | HR | R1 §5.2.6, 5.4.1 (TRC-R1-042) | DB-009, DB-076; R0 DB-022 | API-010, API-011 | EVT-008 | TEST-057 | — | IN_PROGRESS |
| REQ-R1-043 | HR-24 | HR helpdesk and confidential cases (restricted visibility) | P1 | R1 | TK-01 | §14.5 p55; §8.3 p38 | HR | R1 §5.4.5, 13.1 (TRC-R1-043) | DB-038 | API-059 | — | TEST-058, TEST-059 | LLD-R1-ADR-002 | IN_PROGRESS |
| REQ-R1-044 | LV-01 | Leave ledger and accrual engine (append-only) | P1 | R1 | HR-04, PA-29 | §14.6 p55; §8.3 p38 | Leave | R1 §5.4.2, 6.2, 8 (TRC-R1-044) | DB-015..018 | API-024, API-034 | EVT-012, JOB-001..003 | TEST-060, TEST-061, TEST-062 | LLD-R1-ADR-005 | IN_PROGRESS |
| REQ-R1-045 | LV-02 | Leave requests, approvals and balance views | P1 | R1 | LV-01, PA-06, ES-11 | §14.6 p55; §8.3 p38 | Leave | R1 §5.2.5, 5.4.2, 8 (TRC-R1-045) | DB-014..017 | API-023, API-026..029 | EVT-009..011 | TEST-063, TEST-064, TEST-065 | — | IN_PROGRESS |
| REQ-R1-046 | AT-01 | Basic web attendance: punch and monthly view | P1 | R1 | HR-01 | §14.7 p55; §8.3 p38 | Attendance | R1 §5.4.3, 6.2 (TRC-R1-046) | DB-000, DB-023..025 | API-035..037 | EVT-014, JOB-004 | TEST-066, TEST-067, TEST-068 | LLD-R1-ADR-004, LLD-R1-ADR-005 | IN_PROGRESS |
| REQ-R1-047 | AT-02 | Holiday calendars per location with optional and restricted holidays | P1 | R1 | PA-03 | §14.7 p55; §8.3 p38 | Attendance | R1 §5.2.15, 5.4.3 (TRC-R1-047) | DB-019..022 | API-038..041 | EVT-015 | TEST-069 | — | IN_PROGRESS |
| REQ-R1-048 | TK-01 | Universal ticket engine | P1 | R1 | PA-06, PA-07, PA-21 | §14.9 p56; §8.3 p38 | Ticketing Core | R1 §5.2.7, 5.4.5 (TRC-R1-048) | DB-030, DB-031, DB-034..038 | API-050, API-054..058 | EVT-016..019 | TEST-070, TEST-071, TEST-081 | LLD-R1-ADR-002 | IN_PROGRESS |
| REQ-R1-049 | TK-02 | Generic request categories and forms (catalog backend) | P1 | R1 | TK-01 | §14.9 p56; §8.3 p38 | Ticketing Core | R1 §5.4.5 (TRC-R1-049) | DB-032, DB-033, DB-073 | API-051, API-052 | — | TEST-072 | LLD-R1-ADR-002 | IN_PROGRESS |
| REQ-R1-050 | CL-01 | Policy management: versioning and approval | P1 | R1 | PA-21 | §14.15 p58; §8.3 p38 | Compliance & Legal | R1 §5.2.8, 5.4.6 (TRC-R1-050) | DB-039, DB-040 | API-060..062 | EVT-020 | TEST-073 | — | IN_PROGRESS |
| REQ-R1-051 | CL-02 | Policy acknowledgment tracking and reporting | P1 | R1 | CL-01 | §14.15 p58; §8.3 p38 | Compliance & Legal | R1 §5.4.6 (TRC-R1-051) | DB-041, DB-042 | API-063..065 | EVT-021, EVT-022, JOB-015 | TEST-074 | — | IN_PROGRESS |


R1 rows above are design-traced in `Docs/master/EMS_LLD_R1_v1.0.md` §3.2 (TRC-R1-001..051, 2026-12-02, CKPT-R1-P4). Within the R1 rows, DB/API/EVT/JOB/TEST/DOM IDs are `LLD-R1-*` unless prefixed `R0`. Status `IN_PROGRESS` = designed (R1 design APPROVED/FROZEN 2026-12-02), not implemented; implementation blocked by BLK-R1-01.

### R1 sub-requirements (R1 LLD §3.1; traceability records TRC-R1-001..051 in R1 LLD §3.2)

| Requirement ID | Parent | Sub-requirement | Blueprint ref |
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

## R2a

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R2a-001 | PA-27 | Global command palette and permission-aware search | P2 | R2a | PA-02 | §14.1 p53; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R2a-002 | BL-03 | Razorpay Virtual Accounts (Rail 2) with auto-reconciliation | P2 | R2a | BL-02 | §14.2 p53; §8.3 p39 | Billing & Subscription | — | — | — | — | — | — | PLANNED |
| REQ-R2a-003 | BL-05 | GST e-invoice (IRN and QR via GSP) and credit notes | P2 | R2a | BL-02 | §14.2 p53; §8.3 p39 | Billing & Subscription | — | — | — | — | — | — | PLANNED |
| REQ-R2a-004 | BL-06 | B2B TDS reconciliation and TDS-receivable ledger | P2 | R2a | BL-04 | §14.2 p53; §8.3 p39 | Billing & Subscription | — | — | — | — | — | — | PLANNED |
| REQ-R2a-005 | ES-07 | Knowledge base: policy and FAQ search | P2 | R2a | PA-21 | §14.3 p53; §8.3 p39 | Employee | — | — | — | — | — | — | PLANNED |
| REQ-R2a-006 | MG-04 | Attendance review: team attendance and corrections | P2 | R2a | AT-05 | §14.4 p54; §8.3 p39 | Manager | — | — | — | — | — | — | PLANNED |
| REQ-R2a-007 | MG-06 | Team assets: view assigned assets | P2 | R2a | AM-02 | §14.4 p54; §8.3 p39 | Manager | — | — | — | — | — | — | PLANNED |
| REQ-R2a-008 | HR-21 | Employee directory, birthdays and anniversaries with visibility controls | P2 | R2a | HR-01, ES-08 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R2a-009 | HR-25 | Leave auto-approval on timeout (policy-configured) | P2 | R2a | HR-07 | §14.5 p55; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R2a-010 | AT-03 | Shifts and rosters (fixed, rotational, flexible) | P2 | R2a | AT-01 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-011 | AT-04 | Regularization, missed punch, on-duty, WFH and outstation requests | P2 | R2a | AT-01, PA-06 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-012 | AT-05 | Attendance derivation engine: recomputable attendance days | P2 | R2a | AT-01 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-013 | AT-06 | Overtime and night-shift allowance rules | P2 | R2a | AT-03 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-014 | AT-07 | Comp-off accrual, expiry and overtime-to-comp-off conversion | P2 | R2a | AT-05, LV-01 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-015 | AT-09 | Leave encashment, carry-forward lapse run, LOP preview | P2 | R2a | LV-01 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-016 | AT-12 | PWA attendance: web geolocation punch | P2 | R2a | AT-01, ES-12 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-017 | AT-14 | Server-side attendance integrity: geofence, velocity, clock-skew checks | P2 | R2a | AT-01 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R2a-018 | AM-01 | Asset register (lite): ID, serial, category, assignee | P2 | R2a | HR-01 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R2a-019 | AM-02 | Asset allocation and acknowledgment (lite) | P2 | R2a | AM-01 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R2a-020 | AM-03 | Asset return and inspection (lite) | P2 | R2a | AM-02 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R2a-021 | FA-06 | Payroll finance review: summary and validation | P2 | R2a | PY-05 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2a-022 | PY-01 | Salary structure: components, templates, assignments | P2 | R2a | HR-01, PA-03 | §14.12 p56; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-023 | PY-02 | Salary revision: effective-dated with approvals and history | P2 | R2a | PY-01, HR-08 | §14.12 p56; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-024 | PY-03 | Payroll inputs: attendance, leave, LOP, adjustments, reimbursements | P2 | R2a | AT-05, LV-01, PY-01 | §14.12 p56; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-025 | PY-04 | Payroll calculation: gross-to-net with EPF, ESI, PT, LWF | P2 | R2a | PY-03, PY-19 | §14.12 p56; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-026 | PY-05 | Payroll validation: exceptions, minimum-wage check, variance | P2 | R2a | PY-04 | §14.12 p56; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-027 | PY-06 | Payroll approval and lock: INPUT_FROZEN state machine | P2 | R2a | PY-05, PY-11 | §14.12 p56; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-028 | PY-07 | Payment tracking: bank-advice files, statement import, reconciliation | P2 | R2a | PY-06 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-029 | PY-08 | Payslip generation: PDF and secure portal | P2 | R2a | PY-06 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-030 | PY-09 | Scheduled payslip delivery (configured date, default the 3rd) | P2 | R2a | PY-08, PA-07 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-031 | PY-11 | Arrears and adjustments with reversal runs | P2 | R2a | PY-03 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-032 | PY-15 | Statutory returns: ECR, ESI contribution files, PF forms | P2 | R2a | PY-04 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-033 | PY-18 | PF options (wage-ceiling and higher-wage), UAN and KYC tracker | P2 | R2a | HR-01 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-034 | PY-19 | Versioned statutory rule-set engine and rounding rules | P2 | R2a | PA-05 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-035 | PY-20 | PT and LWF multi-state resolution and transfer simulation | P2 | R2a | PY-19, HR-08 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-036 | PY-21 | Loans and salary advances with EMI auto-deduction | P2 | R2a | PY-03 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-037 | PY-23 | Parallel-run, variance and certification tooling | P2 | R2a | PY-04, PA-19 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2a-038 | PY-27 | Opening-balance and YTD payroll and tax import | P2 | R2a | PA-19, PY-01 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |

## R2b

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R2b-001 | PA-16 | JIT support access: KMS grants, break-glass, session audit | P2 | R2b | PA-13, PA-05 | §14.1 p52; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R2b-002 | PA-18 | Plugin registry and strategy-plugin sandbox | P2 | R2b | PA-09, PA-05 | §14.1 p52; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R2b-003 | PA-20 | Public API, API keys and outbound webhook portal | P2 | R2b | PA-10 | §14.1 p52; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R2b-004 | PA-22 | Multi-provider storage routing, tenant_storage_configs, TenantStorageMigrationJob | P2 | R2b | PA-21, PA-13 | §14.1 p52; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R2b-005 | PA-24 | Offboarding, export, statutory archive and crypto-shred workflow | P2 | R2b | PA-23, PA-21, PA-13 | §14.1 p52; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R2b-006 | BL-07 | Usage metering ledger and nightly aggregation | P2 | R2b | BL-01 | §14.2 p53; §8.3 p39 | Billing & Subscription | — | — | — | — | — | — | PLANNED |
| REQ-R2b-007 | BL-08 | Metered overages with spend caps: OCR, AI, WhatsApp, e-sign | P2 | R2b | BL-07 | §14.2 p53; §8.3 p39 | Billing & Subscription | — | — | — | — | — | — | PLANNED |
| REQ-R2b-008 | MG-08 | Exit and handover: handover tasks and exit workflow | P2 | R2b | HR-09 | §14.4 p54; §8.3 p39 | Manager | — | — | — | — | — | — | PLANNED |
| REQ-R2b-009 | HR-03 | Background verification: initiation, status, discrepancy, restricted access | P2 | R2b | HR-02 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R2b-010 | HR-09 | Resignation: notice period, approvals, exit tasks | P2 | R2b | HR-01, PA-06 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R2b-011 | HR-10 | Termination: restricted workflow and documentation | P2 | R2b | HR-09 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R2b-012 | HR-20 | E-sign and bulk letter mail-merge (increment, relieving, experience) | P2 | R2b | HR-11 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R2b-013 | FA-01 | Reimbursement intake: expense claims, receipts, categories | P2 | R2b | PA-06, PY-03 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2b-014 | FA-02 | Expense validation: receipt, duplicate and policy checks | P2 | R2b | FA-01 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2b-015 | FA-03 | Approval workflow: configurable manager, HR and finance steps | P2 | R2b | FA-01, PA-06 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2b-016 | FA-04 | Payment processing records: status and reference | P2 | R2b | FA-03, PY-07 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2b-017 | FA-05 | Reconciliation: match payments and requests, bank statement import | P2 | R2b | PY-07 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2b-018 | FA-09 | Financial reports: expenses, payment status, cost | P2 | R2b | FA-04 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R2b-019 | PY-10 | Reimbursements and variable pay through payroll | P2 | R2b | FA-03 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-020 | PY-12 | Tax declarations: regime choice, Form 12BB, proof submission and review | P2 | R2b | PY-04 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-021 | PY-13 | TDS engine: average-rate recalculation, regimes, previous-employer income | P2 | R2b | PY-04, PY-19 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-022 | PY-14 | Year-end documents: Form 16 Part A and B (signed) and Form 24Q (FVU-ready) | P2 | R2b | PY-13 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-023 | PY-16 | Statutory challans: PT, LWF, TDS challan mapping | P2 | R2b | PY-13 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-024 | PY-17 | Statutory bonus and minimum-wage compliance with retroactive revisions | P2 | R2b | PY-04 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-025 | PY-22 | Full-and-final settlement with gratuity, encashment, recovery and clearance checklist | P2 | R2b | HR-09, AM-03, PY-21 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-026 | PY-24 | Flexi-benefits and CTC templates | P2 | R2b | PY-01 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-027 | PY-25 | Payroll plugin hook (IPayrollCalculationHook) | P2 | R2b | PA-18, PY-04 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R2b-028 | CL-05 | Privacy requests: access, correction, erasure, grievance, consent log | P2 | R2b | PA-23, PA-06 | §14.15 p58; §8.3 p39 | Compliance & Legal | — | — | — | — | — | — | PLANNED |
| REQ-R2b-029 | CL-06 | Incident register: compliance incidents, breach readiness and follow-up | P2 | R2b | CL-05 | §14.15 p58; §8.3 p39 | Compliance & Legal | — | — | — | — | — | — | PLANNED |
| REQ-R2b-030 | AN-01 | Core dashboards: role-specific widgets | P2 | R2b | ES-01, MG-01 | §14.18 p59; §8.3 p39 | Analytics | — | — | — | — | — | — | PLANNED |

## R3

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R3-001 | BL-10 | Stripe global billing adapter | P3 | R3 | BL-01 | §14.2 p53; §8.3 p39 | Billing & Subscription | — | — | — | — | — | — | PLANNED |
| REQ-R3-002 | ES-09 | Benefits portal | P3 | R3 | EB-06 | §14.3 p53; §8.3 p39 | Employee | — | — | — | — | — | — | PLANNED |
| REQ-R3-003 | ES-10 | Learning portal | P3 | R3 | PF-05 | §14.3 p53; §8.3 p39 | Employee | — | — | — | — | — | — | PLANNED |
| REQ-R3-004 | ES-13 | Mobile app (React Native): approvals and payslips | P2 | R3 | ES-11, PY-08 | §14.3 p53; §8.3 p39 | Employee | — | — | — | — | — | — | PLANNED |
| REQ-R3-005 | MG-09 | Performance reviews: goals, reviews, feedback | P3 | R3 | PF-03 | §14.4 p54; §8.3 p39 | Manager | — | — | — | — | — | — | PLANNED |
| REQ-R3-006 | MG-10 | Team analytics: configurable insights | P3 | R3 | AN-02 | §14.4 p54; §8.3 p39 | Manager | — | — | — | — | — | — | PLANNED |
| REQ-R3-007 | HR-14 | Performance management: cycles and review administration | P3 | R3 | PF-01 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R3-008 | HR-15 | Learning management: courses and assignment administration | P3 | R3 | PF-05 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R3-009 | HR-23 | Alumni portal: payslips, Form 16, experience letters after exit | P3 | R3 | HR-09 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R3-010 | HR-26 | Org chart editing with effective-dated reassignment preview | P2 | R3 | HR-18, PA-06 | §14.5 p55; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R3-011 | AT-08 | Shift swap and open-shift bidding | P3 | R3 | AT-03 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R3-012 | AT-10 | Timesheets and project or billable hours | P3 | R3 | AT-05 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R3-013 | AT-11 | Mobile attendance: offline punch, geofence, attestation, sync protocol | P2 | R3 | AT-14, ES-13 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R3-014 | AT-13 | Biometric device integration (push terminals, device registry) | P3 | R3 | AT-05 | §14.7 p55; §8.3 p39 | Attendance | — | — | — | — | — | — | PLANNED |
| REQ-R3-015 | FA-10 | Multi-currency travel per-diem by grade and city, FX at transaction date | P3 | R3 | FA-01 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R3-016 | FA-11 | Corporate card statement import and matching | P3 | R3 | FA-01 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R3-017 | PY-26 | Finance journal export via IIntegrationExporter (Tally, SAP, Zoho Books) | P3 | R3 | PA-18, PY-07 | §14.12 p57; §8.3 p39 | Payroll | — | — | — | — | — | — | PLANNED |
| REQ-R3-018 | PF-01 | Performance cycle: configuration and review schedule | P3 | R3 | HR-01, PA-06 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-019 | PF-02 | Goal management: goals, KPIs, OKRs, progress | P3 | R3 | PF-01 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-020 | PF-03 | Self and manager review: forms and workflow | P3 | R3 | PF-01 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-021 | PF-04 | Peer feedback and 360 feedback (configurable, anonymous option) | P3 | R3 | PF-03 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-022 | PF-05 | Learning catalog: courses and learning paths | P3 | R3 | HR-01 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-023 | PF-06 | Mandatory training: assignment, due dates, completion | P3 | R3 | PF-05 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-024 | PF-07 | Certification tracking: expiry reminders and records | P3 | R3 | PF-05 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-025 | PF-08 | 1:1 notes with action items, PIP workflow, calibration | P3 | R3 | PF-03 | §14.16 p58; §8.3 p39 | Performance & Learning | — | — | — | — | — | — | PLANNED |
| REQ-R3-026 | EB-05 | Benefits catalog: eligibility and benefit information | P3 | R3 | HR-01 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R3-027 | EB-06 | Benefits enrollment: employee enrollment and history | P3 | R3 | EB-05 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R3-028 | EB-07 | Travel request: purpose, dates, approvals, advance and settlement | P3 | R3 | FA-01 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R3-029 | AN-02 | HR analytics: headcount, hiring, attrition, lifecycle | P3 | R3 | HR-13 | §14.18 p59; §8.3 p39 | Analytics | — | — | — | — | — | — | PLANNED |
| REQ-R3-030 | AN-03 | Leave and attendance analytics: usage, exceptions, trends | P3 | R3 | AT-05 | §14.18 p59; §8.3 p39 | Analytics | — | — | — | — | — | — | PLANNED |
| REQ-R3-031 | AN-05 | Finance and payroll analytics: expense and payroll summaries | P3 | R3 | FA-09, PY-08 | §14.18 p59; §8.3 p39 | Analytics | — | — | — | — | — | — | PLANNED |
| REQ-R3-032 | AN-06 | Custom report builder with permission-aware datasets | P3 | R3 | HR-13, PA-02 | §14.18 p59; §8.3 p39 | Analytics | — | — | — | — | — | — | PLANNED |
| REQ-R3-033 | AI-04 | Document OCR: expense-receipt metadata extraction with validation | P3 | R3 | FA-02, BL-08 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |

## R4

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R4-001 | PA-12 | Admin monitoring (full): operational dashboards, queue monitoring | P3 | R4 | PA-11 | §14.1 p52; §8.3 p39 | Platform & Admin | — | — | — | — | — | — | PLANNED |
| REQ-R4-002 | HR-16 | Employee engagement: surveys, recognition, events administration | P3 | R4 | EB-01 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R4-003 | HR-19 | Recruitment and ATS-lite: requisitions, pipeline, offer approval, referral | P3 | R4 | HR-01, HR-11 | §14.5 p54; §8.3 p39 | HR | — | — | — | — | — | — | PLANNED |
| REQ-R4-004 | IT-01 | IT service catalog: hardware, software, access and incident requests | P3 | R4 | TK-02 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-005 | IT-02 | Incident management: categorization, priority, assignment, resolution | P3 | R4 | TK-01 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-006 | IT-03 | IT SLA and escalation | P3 | R4 | IT-02 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-007 | IT-04 | IT ticket routing: category, team and skill based | P3 | R4 | TK-01 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-008 | IT-05 | Knowledge articles: troubleshooting and resolution | P3 | R4 | ES-07 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-009 | IT-06 | Software installation: request, approval, tracking | P3 | R4 | IT-01 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-010 | IT-07 | Application access: requests, approvals, provisioning | P3 | R4 | IT-01, PA-18 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-011 | IT-08 | VPN and network support | P3 | R4 | IT-01 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-012 | IT-09 | Security incident: restricted workflow | P3 | R4 | IT-02 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-013 | IT-10 | Ticket satisfaction: feedback and analytics | P3 | R4 | IT-02 | §14.8 p55; §8.3 p39 | IT Support / ITSM | — | — | — | — | — | — | PLANNED |
| REQ-R4-014 | AM-04 | Asset lifecycle: available, assigned, maintenance, retired | P3 | R4 | AM-03 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-015 | AM-05 | Asset inventory: stock, location, condition | P3 | R4 | AM-01 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-016 | AM-06 | QR and barcode asset scanning | P3 | R4 | AM-05 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-017 | AM-07 | Maintenance and repair | P3 | R4 | AM-04 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-018 | AM-08 | Asset audit: physical inventory reconciliation | P3 | R4 | AM-05 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-019 | AM-09 | License inventory: assignment and utilization | P3 | R4 | AM-01 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-020 | AM-10 | Asset reporting | P3 | R4 | AM-05 | §14.10 p56; §8.3 p39 | IT Asset Management | — | — | — | — | — | — | PLANNED |
| REQ-R4-021 | FA-07 | Vendor invoices: linkage and review | P3 | R4 | PR-05 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R4-022 | FA-08 | Budget and cost centre: checks and allocation | P3 | R4 | PA-03 | §14.11 p56; §8.3 p39 | Finance & Accounts | — | — | — | — | — | — | PLANNED |
| REQ-R4-023 | FC-01 | Facilities request catalog: maintenance, access card, seating, supplies | P3 | R4 | TK-02 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-024 | FC-02 | Work orders: assignment, status, completion | P3 | R4 | TK-01 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-025 | FC-03 | Office and location management: floors, desks, location data | P3 | R4 | PA-03 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-026 | FC-04 | Desk allocation: seat assignment and change | P3 | R4 | FC-03 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-027 | FC-05 | Access card: issue, return, status | P3 | R4 | HR-01 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-028 | FC-06 | Maintenance schedule: preventive maintenance | P3 | R4 | FC-02 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-029 | FC-07 | Facilities vendor management: records and tasks | P3 | R4 | FC-02 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-030 | FC-08 | Facilities dashboard: requests, SLA, utilization | P3 | R4 | FC-02 | §14.13 p57; §8.3 p39 | Facilities | — | — | — | — | — | — | PLANNED |
| REQ-R4-031 | PR-01 | Purchase requisition: request, purpose, budget, specification | P3 | R4 | PA-06 | §14.14 p57; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R4-032 | PR-02 | Vendor onboarding: profile and documents | P3 | R4 | PA-06 | §14.14 p57; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R4-033 | PR-04 | Purchase approval: thresholds, budget, approvers | P3 | R4 | PR-01, PA-06 | §14.14 p58; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R4-034 | PR-05 | Purchase order: creation, status, history | P3 | R4 | PR-04 | §14.14 p58; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R4-035 | CL-03 | Compliance calendar: dates, owners, reminders | P3 | R4 | PA-07 | §14.15 p58; §8.3 p39 | Compliance & Legal | — | — | — | — | — | — | PLANNED |
| REQ-R4-036 | CL-04 | Legal documents: restricted contract and document repository | P3 | R4 | PA-21 | §14.15 p58; §8.3 p39 | Compliance & Legal | — | — | — | — | — | — | PLANNED |
| REQ-R4-037 | CL-07 | Audit support: evidence packs and authorized reports | P3 | R4 | PA-05 | §14.15 p58; §8.3 p39 | Compliance & Legal | — | — | — | — | — | — | PLANNED |
| REQ-R4-038 | EB-01 | Employee surveys with privacy controls | P3 | R4 | PA-07 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R4-039 | EB-02 | Pulse surveys and eNPS with minimum-group-size anonymity | P3 | R4 | EB-01 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R4-040 | EB-03 | Recognition and awards | P3 | R4 | ES-08 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R4-041 | AN-04 | IT and asset analytics: tickets, SLA, inventory, licenses | P3 | R4 | AM-10 | §14.18 p59; §8.3 p39 | Analytics | — | — | — | — | — | — | PLANNED |

## R5

| Requirement ID | Feature ID | Feature | Priority | Release | Dependencies | Blueprint Section/Page | Domain | LLD Section | DB Objects | API | Events | Tests | ADR | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REQ-R5-001 | PR-03 | Quote management: quotes and comparison | P4 | R5 | PR-01 | §14.14 p57; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R5-002 | PR-06 | Delivery tracking: delivery, inspection, acceptance | P4 | R5 | PR-05 | §14.14 p58; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R5-003 | PR-07 | Invoice linkage: invoice and PO matching | P4 | R5 | PR-05 | §14.14 p58; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R5-004 | PR-08 | Inventory handoff: register received assets and items | P4 | R5 | PR-06, AM-01 | §14.14 p58; §8.3 p39 | Procurement | — | — | — | — | — | — | PLANNED |
| REQ-R5-005 | EB-04 | Company events: catalog and registration | P4 | R5 | ES-08 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R5-006 | EB-08 | Travel booking integration (optional external) | P4 | R5 | EB-07 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R5-007 | EB-09 | Visitor management: registration, host, check-in and check-out | P4 | R5 | FC-03 | §14.17 p58; §8.3 p39 | Engagement, Benefits & Travel | — | — | — | — | — | — | PLANNED |
| REQ-R5-008 | AI-01 | Knowledge AI search: permission-aware policy and document answers | P4 | R5 | ES-07, PA-21 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |
| REQ-R5-009 | AI-02 | Ticket classification: suggested category, routing, priority | P4 | R5 | TK-01 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |
| REQ-R5-010 | AI-03 | AI summarization: ticket and workflow summaries | P4 | R5 | TK-01 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |
| REQ-R5-011 | AI-05 | AI governance: evaluation, sources, authorization and audit | P4 | R5 | AI-01 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |
| REQ-R5-012 | AI-06 | WhatsApp and Slack HR bot: leave, attendance, payslips, approvals | P4 | R5 | LV-02, PY-08, ES-11 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |
| REQ-R5-013 | AI-07 | Predictive attrition and burnout analytics | P4 | R5 | AN-02 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |
| REQ-R5-014 | AI-08 | Duplicate-bill fraud detection | P4 | R5 | AI-04 | §14.19 p59; §8.3 p39 | AI | — | — | — | — | — | — | PLANNED |

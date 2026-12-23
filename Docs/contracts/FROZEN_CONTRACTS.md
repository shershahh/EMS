# EMS — Frozen Contracts (authoritative cross-session contract memory)

**Current snapshots: FC-R0-v1.0 — FROZEN (2026-12-01) and FC-R1-v1.0 — FROZEN (2026-12-02, Architecture Owner approval; provisional portions listed in its row).** (History: FC-R1-v1.0 was FROZEN-PENDING-APPROVAL until 2026-12-02.) **FC-R0-v1.0 — FROZEN** (approved by the Architecture Owner, 2026-12-01; previously FROZEN-PENDING-APPROVAL). Authoritative text: `Docs/master/EMS_LLD_R0_v1.0.md` Section 20. Any change requires the §17 frozen-contract protection process (ADR, compatibility analysis, migration, versioning, deprecation, new snapshot). Not frozen: IdP vendor adapter (OPEN-R0-02, implementation-time); ADR-003 connection-mode selection (spike, implementation-time); configuration hierarchy ([LLD-DECISION — PROVISIONAL]); SCIM paging exception CONF-R0-20 (PROVISIONAL). Key hierarchy CONF-R0-19 / LLD-R0-ADR-010 is approved and included.

Phase 0 decision closure (2026-12-01) *decided* the rules R0 contracts must follow (decision register in `../architecture/CURRENT_STATE.md`, ERRATA-R0-01/02) but froze nothing.

Rules: a frozen table, API, event, queue, permission, state machine, facade or configuration contract changes only with an ADR, compatibility analysis, migration, versioning where needed, deprecation plan, impact analysis and a new snapshot here (master prompt §17, §19).

## Snapshot history

| Version | Release | Date | Contents |
|---|---|---|---|
| FC-R0-v1.0 | R0 | 2026-12-01 | Tables/PKs (65 DB catalog entries = 64 logical tables + DB-000; 157 physical DDL objects, R0 LLD §6.2.7), facades, 22 events + envelope + queues, permissions/roles/scopes/modules/quotas/capabilities, error codes + API-001..069 paths, configuration contracts, seed contracts, ADR-001..010, 12 cross-release constraints — FROZEN (approved 2026-12-01) |
| FC-R1-v1.0 | R1 | 2026-12-02 | **FROZEN (2026-12-02, Architecture Owner approval; was FROZEN-PENDING-APPROVAL).** LLD-R1-ADR-001..005 APPROVED (ADR-004 spike-gated before SLC-R1-07); configuration namespaces frozen (CONFIG-HIERARCHY approved). Contents: 83 DB catalog entries (82 tables, 247 physical objects), 102 APIs, 33 events + 29 jobs, R1 permissions, facades/ports incl. additive R0 methods (`WorkflowFacade.createDelegation`, `CustomFieldFacade.project`, `StorageFacade.storeGenerated`) and new kernel port `EgressClient`, config namespaces (on the PROVISIONAL hierarchy), seeds incl. upload purpose `leave.attachment`, 14 cross-release constraints; R1-P3-PATCH-01..04 applied (PATCH-04: `storeGenerated` drives the unchanged R0 storage lifecycle). **Provisional portions (do not freeze until decided):** R1 config namespaces (CONFIG-HIERARCHY); `BillableExitPort` exit-month clause / rule `BILLABLE-1` (OPEN-R1-07, gates SLC-R1-13); `ref.import_templates` competitor rows and TEST-012 fixtures (OPEN-R1-08, gates SLC-R1-14); FREE-plan module codes (OPEN-R1-02); GST rounding rule (OPEN-R1-04); retention values (OPEN-R0-06). 82 tests (TEST-001..082). Authoritative text: `Docs/master/EMS_LLD_R1_v1.0.md` §20. Provisional portions stay provisional until their decisions; changes follow R1 §19 immutability |

## Database
| Table | Plane | PK | FKs | Tenant boundary | Unique | Key indexes | State | Version col | Effective dating | Encryption | Partitioning | Frozen in |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| All R0 tables | control / ref / app | see R0 LLD §20 "Frozen Tables & PKs"; full DDL §6.2 | composite within `app`; none across planes | RLS (`app`), allowlist (`control`), global (`ref`) | §6.2 | §6.2.6 | §5.2 | §6.2.5 | §6.2.5 | §6.2.5, §13.2 | `app.audit_events` monthly | FC-R0-v1.0 |

## APIs
| Method | Path | Version | Request | Response | Errors | AuthZ | Entitlement | Idempotency | Frozen in |
|---|---|---|---|---|---|---|---|---|---|
| All R0 APIs (LLD-R0-API-001..069) | see R0 LLD §7.1, §20 | v1 | §7.1 | §7.1 | §7.4 | §7.1, §13.1 | §7.1 | §7.2 | FC-R0-v1.0 (SCIM paging CONF-R0-20 excluded — PROVISIONAL) |

## Events
| Name | Version | Producer | Consumers | Payload | Tenant context | Idempotency | Ordering | Frozen in |
|---|---|---|---|---|---|---|---|---|
| All R0 events (LLD-R0-EVT-001..022) + JobEnvelope v1 | see R0 LLD §9.1, §20 | §9.1 | §9.1 | §9.1 | signed envelope (ADR-004) | inbox dedupe | per-aggregate `seq` | FC-R0-v1.0 |

## Queues
| Queue | Job | Producer | Consumer | Retries | DLQ | Idempotency | Frozen in |
|---|---|---|---|---|---|---|---|
| R0 queue classes + LLD-R0-JOB-001..025 | see R0 LLD §9, §20 | §9 | §9 | 5 s × 2, ±20 %, 8 attempts | yes + alert | §9 | FC-R0-v1.0 |

## Permissions / Entitlements
| Key | Resource | Action | Scope | Entitlement | Frozen in |
|---|---|---|---|---|---|
| 37 R0 permission keys, 7 system roles, 3 operator roles | see R0 LLD §13.1, §20 | §13.1 | §13.1 | §13.1 | FC-R0-v1.0 |

## Module facades
```text
See R0 LLD §20 "Frozen Module Facades" (tenantTx, EnqueueService, Outbox/Inbox, Audit, ControlPlane, Entitlement, Quota, Config, CustomField, Identity, Authorization, Org, Crypto, Storage, Notification, Workflow facades + ports).
```

## ADRs
| ID | Decision | Status | Affected releases |
|---|---|---|---|
| LLD-R0-ADR-001..009 | see ADR-INDEX.md | APPROVED 2026-12-01 (ADR-003 Mode A SELECTED 2026-12-06, ERRATA-R0-05 — was "mode pending spike"; ADR-009 vendor OPEN-R0-02) | R0–R5 |
| LLD-R0-ADR-010 | key hierarchy + DR-region key availability | APPROVED 2026-12-01 — included in FC-R0-v1.0 | R0–R5 |

## Candidate contracts for R0 freeze

The 21 contract groups of [Phase 0 audit §D.5](../quality/EMS_Phase0_Readiness_Audit.md) are covered by FC-R0-v1.0 (R0 LLD §2.4 → §20).

Configuration hierarchy (R0 LLD §6.6): **APPROVED as written 2026-12-02** — previously PROVISIONAL and excluded from FC-R0-v1.0; R0 LLD text unchanged; now a frozen contract consumed by FC-R1-v1.0.

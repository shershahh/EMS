# EMS — Event Contracts

R0 catalogue designed: `Docs/master/EMS_LLD_R0_v1.0.md` §9 (LLD-R0-EVT-001..022, JobEnvelope v1, queues, relay ADR-004), part of FC-R0-v1.0 (FROZEN, approved 2026-12-01). `TenantStatusChanged` = `control.tenant.status_changed.v1`; `DocumentUploadedEvent` = `storage.document.uploaded.v1`.

## Blueprint-mandated eventing [BP-CONSTRAINT]

| Rule | Source |
|---|---|
| Outbox `outbox_events(tenant_id, id, aggregate_type, aggregate_id, seq, event_type, event_version, payload jsonb, signed_envelope, created_at, published_at)`; relay polls `FOR UPDATE SKIP LOCKED`, publishes in `seq` order per aggregate | §1.2 p15 |
| Inbox: `inbox_events` unique `(consumer_name, event_id)`; skip seen | §1.2 p16 |
| No broker other than BullMQ in v5.1 | §1.2 p15, §5.1 p29 |
| Retry: base 5 s, factor 2, jitter ±20 %, max 8 attempts, then DLQ + alert | §1.2 p16 |
| Queue classes: `payroll`, `documents`, `notifications`, `exports`, `imports`, `billing`, `ai` | §1.7 p18 |
| Signed job envelope `{tenantId, actorId, iat, nonce, hmac}`, minted only by EnqueueService or the outbox relay, rejected if > 24 h old | §1.1 p14 |
| Event schemas versioned in a registry; consumers tolerate unknown fields; producers never remove fields within a version | §11.6 p47 |
| Projection tables owned by exactly one module | §1.2 p16 |

## Blueprint-named events (Blueprint inputs)

| Event | Payload per Blueprint | Source | Release | Design status |
|---|---|---|---|---|
| `TenantStatusChanged` | not specified | §2.1 p20, §2.3 p21 | R0 | Designed — `control.tenant.status_changed.v1` (R0 LLD §9.1), FROZEN |
| `DocumentUploadedEvent` | `{ tenantId, objectId, sha256, size, contentType, docVersion, classification (A\|B\|public), piiFlags[], aclRoles[], ownerPersonId, source, uploadedAt }` | §6.4 p32 | R0 | Designed — EVT-019 `storage.document.uploaded.v1`, FROZEN |
| `UploadCompleted` (callback) | not specified | §3.4.5 p26 | R0 | Designed as API callback LLD-R0-API-049 (emits EVT-019), FROZEN |
| `LeaveApproved` (example) | not specified | §1.2 p15 | R1 | Not yet designed (R1) |

## Catalogue

| ID | Event | Release | Status |
|---|---|---|---|
| LLD-R0-EVT-001..022 | see R0 LLD §9.1 | R0 | FROZEN (approved 2026-12-01) |

## R1 (APPROVED / FROZEN 2026-12-02 — FC-R1-v1.0)

R1 events (LLD-R1-EVT-001..033) and jobs (LLD-R1-JOB-001..029); R0 JobEnvelope v1 and queue classes unchanged. Patches: R1-P3-PATCH-01 (leave outcome handlers match workflow keys `leave.request_{policyCode}` / `leave.cancel_{policyCode}`; event payloads unchanged), R1-P3-PATCH-02 (EVT-016 carries `requesterPersonId`, unaffected), R1-P3-PATCH-03 (EVT-028..031 consumers: billing-owner email via control-plane `EmailPort` + tenant-admin copy), R1-P3-PATCH-04 (EVT-007 adds `reviewerUserId`; letters/exports READY on R0 EVT-020) designed in `Docs/master/EMS_LLD_R1_v1.0.md` §9; snapshot FC-R1-v1.0 FROZEN 2026-12-02 (§20; was FROZEN-PENDING-APPROVAL). No R0 contract changed (TEST-080).

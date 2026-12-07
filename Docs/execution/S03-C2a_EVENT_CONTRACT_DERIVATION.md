# S03-C2a — Event contract derivation (pre-implementation evidence)

Checkpoint: CKPT-R0-S03-C2a-PREP (2026-12-08). Status: **DERIVED, NOT IMPLEMENTED — implementation waits on the open items in §3.** No Zod schemas, registry seed or TEST-067 were committed, so no unapproved type became part of a frozen v1 contract.

Sources: R0 LLD §9.1 (LLD-R0-EVT-001..022, FROZEN in FC-R0-v1.0), §9.1 "Schema registry" paragraph, §4.5 DTO rules (IDs as UUIDv7 strings, timestamps ISO-8601 with offset, `camelCase`), DB-064 `ref.event_registry`, §6.4 migration table, §17 S03 row, and the DDL of the producing tables (§6.2.2, §6.2.4). `Docs/contracts/EVENT_CONTRACTS.md` adds no field types.

## 1. Count correction

The R0 catalogue has **22** events (LLD-R0-EVT-001..022). The earlier handoff and the session brief said 23. "EVT-023" appears in the LLD only as the next free ID (stable-ID registry). Work proceeds from 22.

## 2. Field derivation

Key: **D** = type derived from approved DDL or §4.5 (no choice made). **O** = open (see §3). Registry key = `event_type` without `.vN` + `event_version` (DB-064 CHECK `^[a-z_]+\.[a-z_]+\.[a-z_]+$`). All 22 are version 1.

| EVT | event_type | Payload fields → derived type (source) | Open |
|---|---|---|---|
| 001 | control.tenant.status_changed | tenantId uuid; fromStatus, toStatus ∈ tenants.status CHECK (9 values); statusVersion bigint (history.status_version); transitionId text `^TL-[0-9]{2}$` (history.transition_id — **not** a uuid); emergency boolean; at ISO datetime | — |
| 002 | control.tenant.provisioned | tenantId uuid; planTier ∈ FREE/STANDARD/ENTERPRISE; residencyMode ∈ STANDARD/INDIA_STRICT (tenant_storage_configs); at ISO datetime | — |
| 003 | config.entitlements.changed | tenantId; modules[{code text, enabled boolean}]; quotas[{code text, limit numeric(20,4)}]; version int | O2 (limit) |
| 004 | config.quota.threshold_reached | tenantId; quotaCode text; pct smallint (quota_usage.last_alert_pct); limit, used numeric(20,4) | O2 |
| 005 | identity.user.invited | userId uuid; source ∈ INVITE/SCIM/PROVISIONING (user_accounts.source); at | — |
| 006 | identity.user.activated | userId uuid; personId uuid; at | — |
| 007 | identity.user.deactivated | userId; newStatus ∈ SUSPENDED/DEACTIVATED (given); at | — |
| 008 | authz.role_assignment.changed | userId; assignmentId uuid; change ∈ GRANTED/ENDED/ROLE_CHANGED (given); roleId uuid | — |
| 009 | org.legal_entity.changed | legalEntityId uuid; change **no enum given**; fields[] **element type not given** | O4 |
| 010 | org.unit.changed | orgUnitId uuid; change ∈ CREATED/UPDATED/MOVED/CLOSED (given); effectiveFrom ISO date (org_units.effective_from date) | — |
| 011 | org.location.changed | locationId uuid; change **no enum given** | O4 |
| 012 | org.cost_centre.changed | costCentreId uuid; change **no enum given** | O4 |
| 013 | config.value.changed | namespace, key (config_values regex CHECKs); scopeType ∈ 5 values; scopeId uuid, null iff TENANT (CHECK); effectiveFrom ISO date | — |
| 014 | workflow.instance.started | instanceId, versionId, subjectId, requesterUserId uuid; definitionKey, subjectType text | — |
| 015 | workflow.task.created | taskId, instanceId uuid; assigneeUserId? uuid; assigneeQueue? ∈ HR/TENANT_ADMIN; dueAt ISO datetime (DDL nullable; payload has no `?`); subjectType text; subjectId uuid; summaryKey text | O8 (dueAt null) |
| 016 | workflow.task.completed | taskId, instanceId; decision ∈ APPROVE/REJECT; decidedBy uuid; onBehalfOf? uuid | — |
| 017 | workflow.task.escalated | taskId, instanceId; reason ∈ SLA/APPROVER_UNAVAILABLE/USER_DEACTIVATED (given); newAssigneeUserId? uuid; newQueue? ∈ HR/TENANT_ADMIN | — |
| 018 | workflow.instance.completed | instanceId; subjectType; subjectId; outcome ∈ instances.outcome CHECK (5 values) | — |
| 019 | storage.document.uploaded | tenantId, objectId uuid; sha256 bytea(32); size bigint; contentType text; docVersion **type not given**; classification `A\|B\|public` vs DDL `class IN ('A','B','PUBLIC')`; piiFlags[], aclRoles[] **element types not given**; ownerPersonId uuid; source **no enum given**; uploadedAt ISO datetime | O3, O5, O6 |
| 020 | storage.document.verified | objectId uuid; purpose text (ref.upload_purposes code — seeded in S10); ownerRefType text; ownerRefId uuid | — |
| 021 | config.custom_field.published | definitionId uuid; entity ∈ 8 values; key regex; version int; reportable boolean; piiClass ∈ A/B or null | — |
| 022 | storage.document.rejected | objectId; purpose; reason ∈ INFECTED/SHA_MISMATCH/TYPE_MISMATCH (given) | — |

Registry row columns derivable without choice: `producer_module` from the Producer column (control-plane, config, identity, authz, org, workflow, storage); `status = 'ACTIVE'`; `since_release = 'R0'`.

## 3. Open items (owner or change-control decision; none decided here)

- **O1 — where the registry seed lands.** 0002 created `ref.event_registry` and deferred its seed to "the owning slice's migration" (S03). §6.4 freezes 0004 as "idempotency, outbox, inbox" (already committed as `fd1da54` and CI-verified), and 0005 belongs to S04. Options: (a) amend 0004 before any environment applies it, (b) a new migration number (renumbering = change control), (c) a release-time seed step outside the runner. All three change a frozen artefact or process.
- **O2 — JSON encoding of `numeric(20,4)`** (EVT-003 `limit`, EVT-004 `limit`/`used`): a JSON number loses precision beyond 2^53. §4.5 gives a string form only for money (`MoneyString`).
- **O3 — EVT-019 `sha256`** is bytea(32) in DDL; JSON encoding (hex vs base64) is not specified.
- **O4 — `change` enums** for EVT-009/011/012, and EVT-009 `fields[]` element type. EVT-010 enumerates its values; the others do not.
- **O5 — EVT-019 `classification` case:** the Blueprint/LLD payload says `public`, the DDL says `PUBLIC`. Both are frozen.
- **O6 — EVT-019 `docVersion`, `source`, `piiFlags[]`, `aclRoles[]`** have no type or value set in any approved source.
- **O7 — registry `consumers text[]`:** the relay resolves `consumer.jobName` from the registry (§9.2), but the LLD names R0 consumers only descriptively (e.g. "kill-switch republisher"). Without approved job names the seed can only carry `'{}'`, which publishes to nobody. Closes with S03-C2b.
- **O8 — EVT-015 `dueAt`:** required in the payload, nullable in `app.workflow_tasks`.

## 4. What is eligible now without a decision

- A catalogue constant in `packages/contracts` with LLD-verbatim metadata only (IDs, event types, versions, producers, field names, ordering, DLQ), no types. It does not unblock TEST-067 or the registry seed, so it has not been built on its own.
- S03-C2b `OutboxFacade.append` (§9.2) depends on the registry for schema validation and job routing (O1, O7). Inbox `consume` verifies an HMAC envelope whose key source is the D-3 question. Neither is safely completable before these items close.

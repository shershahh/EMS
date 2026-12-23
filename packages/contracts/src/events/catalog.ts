// R0 event catalog — R0 LLD §9.1 (LLD-R0-EVT-001..022), payloads v1. Field names, optionality and
// enumerations are the LLD's; value types come from the producing tables' DDL (Docs/execution/
// S03-C2a_EVENT_CONTRACT_DERIVATION.md §2). Where no approved source gives a type, the PERMISSIVE choice
// is made because a v1 contract may later be loosened but never tightened (§9.1 "producers never remove
// fields within a version"). Recorded as CONF-IMPL-R0-11:
//   O4 org `change` enums: CREATED | UPDATED | CLOSED for legal entity, location and cost centre (each
//      has effective_to in DDL 0010; EVT-010 adds MOVED, as the LLD prints); EVT-009 `fields[]` = names
//      of the changed fields (never values: §9.1 "IDs and Class C facts only").
//   O5 EVT-019 `classification` keeps the printed wire form `A | B | public`; the producer maps the DDL
//      value `PUBLIC` to `public`.
//   O6 EVT-019 `docVersion` positive int (storage object `version`), `source`, `piiFlags[]`, `aclRoles[]`
//      free non-empty strings (no value set exists in any approved source).
//   O7 `consumers` = the job names the §9.2 worker catalog attributes to an event; a consumer is added
//      to the registry (data migration) in the slice that implements it.
//   O8 EVT-015 `dueAt` is nullable (workflow_tasks.due_at is nullable).
import { z } from 'zod';

import { HexSha256, DecimalString, IsoDate, IsoDateTime, Uuid } from '../primitives.js';

const TenantStatus = z.enum([
  'PROVISIONED',
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'RESTRICTED',
  'SECURITY_LOCK',
  'OFFBOARDING',
  'ARCHIVED',
  'PURGED',
]);
const Token = z.string().min(1).max(128);
const Queue = z.enum(['HR', 'TENANT_ADMIN']);
const OrgChange = z.enum(['CREATED', 'UPDATED', 'CLOSED']);

export type StandardDlq = 'platform.dlq' | 'notifications.dlq' | 'documents.dlq';

export interface EventDefinition {
  /** LLD-R0-EVT-NNN. */
  readonly id: string;
  /** `module.entity.verb` — registry key part, without `.vN` (DB-064 CHECK). */
  readonly eventType: string;
  readonly version: 1;
  /** `producer_module` of DB-064. */
  readonly producer: string;
  /** §9.2 worker-catalog job names that consume the event in R0 (O7). */
  readonly consumers: readonly string[];
  readonly dlq: StandardDlq;
  /** Producer-side schema: strict (unknown fields rejected). */
  readonly schema: z.ZodObject;
}

function def<S extends z.ZodObject>(
  d: Omit<EventDefinition, 'schema' | 'version'> & { schema: S },
): EventDefinition & { schema: S } {
  return { ...d, version: 1 };
}

export const EVENT_CATALOG = [
  def({
    id: 'LLD-R0-EVT-001',
    eventType: 'control.tenant.status_changed',
    producer: 'control-plane',
    consumers: ['identity.revoke_sessions'],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      tenantId: Uuid,
      fromStatus: TenantStatus,
      toStatus: TenantStatus,
      statusVersion: z.number().int().min(1),
      transitionId: z.string().regex(/^TL-[0-9]{2}$/),
      emergency: z.boolean(),
      at: IsoDateTime,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-002',
    eventType: 'control.tenant.provisioned',
    producer: 'control-plane',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      tenantId: Uuid,
      planTier: z.enum(['FREE', 'STANDARD', 'ENTERPRISE']),
      residencyMode: z.enum(['STANDARD', 'INDIA_STRICT']),
      at: IsoDateTime,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-003',
    eventType: 'config.entitlements.changed',
    producer: 'config',
    consumers: ['config.entitlements.rebuild'],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      tenantId: Uuid,
      modules: z.array(z.strictObject({ code: Token, enabled: z.boolean() })),
      quotas: z.array(z.strictObject({ code: Token, limit: DecimalString })),
      version: z.number().int().min(1),
    }),
  }),
  def({
    id: 'LLD-R0-EVT-004',
    eventType: 'config.quota.threshold_reached',
    producer: 'config',
    consumers: ['notification.dispatch'],
    dlq: 'notifications.dlq',
    schema: z.strictObject({
      tenantId: Uuid,
      quotaCode: Token,
      pct: z.number().int().min(0).max(1000),
      limit: DecimalString,
      used: DecimalString,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-005',
    eventType: 'identity.user.invited',
    producer: 'identity',
    consumers: [],
    dlq: 'notifications.dlq',
    schema: z.strictObject({
      userId: Uuid,
      source: z.enum(['INVITE', 'SCIM', 'PROVISIONING']),
      at: IsoDateTime,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-006',
    eventType: 'identity.user.activated',
    producer: 'identity',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({ userId: Uuid, personId: Uuid, at: IsoDateTime }),
  }),
  def({
    id: 'LLD-R0-EVT-007',
    eventType: 'identity.user.deactivated',
    producer: 'identity',
    consumers: [
      'identity.revoke_sessions',
      'workflow.on_user_deactivated',
      'authz.cache.invalidate',
    ],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      userId: Uuid,
      newStatus: z.enum(['SUSPENDED', 'DEACTIVATED']),
      at: IsoDateTime,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-008',
    eventType: 'authz.role_assignment.changed',
    producer: 'authz',
    consumers: ['authz.cache.invalidate'],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      userId: Uuid,
      assignmentId: Uuid,
      change: z.enum(['GRANTED', 'ENDED', 'ROLE_CHANGED']),
      roleId: Uuid,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-009',
    eventType: 'org.legal_entity.changed',
    producer: 'org',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      legalEntityId: Uuid,
      change: OrgChange,
      fields: z.array(Token).max(64),
    }),
  }),
  def({
    id: 'LLD-R0-EVT-010',
    eventType: 'org.unit.changed',
    producer: 'org',
    consumers: ['authz.cache.invalidate'],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      orgUnitId: Uuid,
      change: z.enum(['CREATED', 'UPDATED', 'MOVED', 'CLOSED']),
      effectiveFrom: IsoDate,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-011',
    eventType: 'org.location.changed',
    producer: 'org',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({ locationId: Uuid, change: OrgChange }),
  }),
  def({
    id: 'LLD-R0-EVT-012',
    eventType: 'org.cost_centre.changed',
    producer: 'org',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({ costCentreId: Uuid, change: OrgChange }),
  }),
  def({
    id: 'LLD-R0-EVT-013',
    eventType: 'config.value.changed',
    producer: 'config',
    consumers: ['config.cache.invalidate'],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      namespace: Token,
      key: Token,
      scopeType: z.enum(['TENANT', 'LEGAL_ENTITY', 'LOCATION', 'ORG_UNIT', 'USER']),
      scopeId: Uuid.nullable(),
      effectiveFrom: IsoDate,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-014',
    eventType: 'workflow.instance.started',
    producer: 'workflow',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      instanceId: Uuid,
      definitionKey: Token,
      versionId: Uuid,
      subjectType: Token,
      subjectId: Uuid,
      requesterUserId: Uuid,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-015',
    eventType: 'workflow.task.created',
    producer: 'workflow',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      taskId: Uuid,
      instanceId: Uuid,
      assigneeUserId: Uuid.optional(),
      assigneeQueue: Queue.optional(),
      dueAt: IsoDateTime.nullable(),
      subjectType: Token,
      subjectId: Uuid,
      summaryKey: Token,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-016',
    eventType: 'workflow.task.completed',
    producer: 'workflow',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      taskId: Uuid,
      instanceId: Uuid,
      decision: z.enum(['APPROVE', 'REJECT']),
      decidedBy: Uuid,
      onBehalfOf: Uuid.optional(),
    }),
  }),
  def({
    id: 'LLD-R0-EVT-017',
    eventType: 'workflow.task.escalated',
    producer: 'workflow',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      taskId: Uuid,
      instanceId: Uuid,
      reason: z.enum(['SLA', 'APPROVER_UNAVAILABLE', 'USER_DEACTIVATED']),
      newAssigneeUserId: Uuid.optional(),
      newQueue: Queue.optional(),
    }),
  }),
  def({
    id: 'LLD-R0-EVT-018',
    eventType: 'workflow.instance.completed',
    producer: 'workflow',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      instanceId: Uuid,
      subjectType: Token,
      subjectId: Uuid,
      outcome: z.enum(['APPROVED', 'REJECTED', 'CANCELLED', 'FAILED', 'COMPLETED']),
    }),
  }),
  def({
    id: 'LLD-R0-EVT-019',
    eventType: 'storage.document.uploaded',
    producer: 'storage',
    consumers: ['storage.scan'],
    dlq: 'documents.dlq',
    schema: z.strictObject({
      tenantId: Uuid,
      objectId: Uuid,
      sha256: HexSha256,
      size: z.number().int().min(0),
      contentType: z.string().min(1).max(255),
      docVersion: z.number().int().min(1),
      classification: z.enum(['A', 'B', 'public']),
      piiFlags: z.array(Token).max(64),
      aclRoles: z.array(Token).max(64),
      ownerPersonId: Uuid,
      source: Token,
      uploadedAt: IsoDateTime,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-020',
    eventType: 'storage.document.verified',
    producer: 'storage',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      objectId: Uuid,
      purpose: Token,
      ownerRefType: Token,
      ownerRefId: Uuid,
    }),
  }),
  def({
    id: 'LLD-R0-EVT-021',
    eventType: 'config.custom_field.published',
    producer: 'config',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      definitionId: Uuid,
      entity: z.enum([
        'employees',
        'leave_requests',
        'expense_claims',
        'tickets',
        'assets',
        'legal_entities',
        'org_units',
        'locations',
      ]),
      key: Token,
      version: z.number().int().min(1),
      reportable: z.boolean(),
      piiClass: z.enum(['A', 'B']).nullable(),
    }),
  }),
  def({
    id: 'LLD-R0-EVT-022',
    eventType: 'storage.document.rejected',
    producer: 'storage',
    consumers: [],
    dlq: 'platform.dlq',
    schema: z.strictObject({
      objectId: Uuid,
      purpose: Token,
      reason: z.enum(['INFECTED', 'SHA_MISMATCH', 'TYPE_MISMATCH']),
    }),
  }),
] as const satisfies readonly EventDefinition[];

export type EventCatalogEntry = (typeof EVENT_CATALOG)[number];
export type EventType = EventCatalogEntry['eventType'];
export type EventPayload<T extends EventType> = z.infer<
  Extract<EventCatalogEntry, { eventType: T }>['schema']
>;

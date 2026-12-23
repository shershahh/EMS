// TEST-067 (contract): consumers tolerate unknown fields; a breaking change without a version bump fails.
// Plus catalog/LLD parity, migration drift and envelope shape.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  EVENT_CATALOG,
  JobEnvelope,
  REGISTRY_DOWN_SQL,
  UnknownEventError,
  breakingChanges,
  eventJsonSchema,
  parseConsumerPayload,
  parseProducerPayload,
  registryRows,
  registrySeedSql,
} from '../src/index.js';

const U = (n: number): string => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-15T10:00:00+05:30';

/** One valid payload per event (the LLD §9.1 field lists, DDL-typed). */
const SAMPLES: Record<string, Record<string, unknown>> = {
  'control.tenant.status_changed': {
    tenantId: U(1),
    fromStatus: 'ACTIVE',
    toStatus: 'SECURITY_LOCK',
    statusVersion: 3,
    transitionId: 'TL-09',
    emergency: true,
    at: AT,
  },
  'control.tenant.provisioned': {
    tenantId: U(1),
    planTier: 'FREE',
    residencyMode: 'STANDARD',
    at: AT,
  },
  'config.entitlements.changed': {
    tenantId: U(1),
    modules: [{ code: 'core_hr', enabled: true }],
    quotas: [{ code: 'seats', limit: '250.0000' }],
    version: 2,
  },
  'config.quota.threshold_reached': {
    tenantId: U(1),
    quotaCode: 'seats',
    pct: 80,
    limit: '250',
    used: '200.5',
  },
  'identity.user.invited': { userId: U(2), source: 'INVITE', at: AT },
  'identity.user.activated': { userId: U(2), personId: U(3), at: AT },
  'identity.user.deactivated': { userId: U(2), newStatus: 'DEACTIVATED', at: AT },
  'authz.role_assignment.changed': {
    userId: U(2),
    assignmentId: U(4),
    change: 'GRANTED',
    roleId: U(5),
  },
  'org.legal_entity.changed': { legalEntityId: U(6), change: 'UPDATED', fields: ['name', 'pan'] },
  'org.unit.changed': { orgUnitId: U(7), change: 'MOVED', effectiveFrom: '2026-12-15' },
  'org.location.changed': { locationId: U(8), change: 'CREATED' },
  'org.cost_centre.changed': { costCentreId: U(9), change: 'CLOSED' },
  'config.value.changed': {
    namespace: 'core_hr',
    key: 'x.y',
    scopeType: 'TENANT',
    scopeId: null,
    effectiveFrom: '2026-12-15',
  },
  'workflow.instance.started': {
    instanceId: U(10),
    definitionKey: 'leave',
    versionId: U(11),
    subjectType: 'leave_request',
    subjectId: U(12),
    requesterUserId: U(2),
  },
  'workflow.task.created': {
    taskId: U(13),
    instanceId: U(10),
    assigneeQueue: 'HR',
    dueAt: null,
    subjectType: 'leave_request',
    subjectId: U(12),
    summaryKey: 'wf.summary',
  },
  'workflow.task.completed': {
    taskId: U(13),
    instanceId: U(10),
    decision: 'APPROVE',
    decidedBy: U(2),
  },
  'workflow.task.escalated': {
    taskId: U(13),
    instanceId: U(10),
    reason: 'SLA',
    newQueue: 'TENANT_ADMIN',
  },
  'workflow.instance.completed': {
    instanceId: U(10),
    subjectType: 'leave_request',
    subjectId: U(12),
    outcome: 'APPROVED',
  },
  'storage.document.uploaded': {
    tenantId: U(1),
    objectId: U(14),
    sha256: 'a'.repeat(64),
    size: 1024,
    contentType: 'application/pdf',
    docVersion: 1,
    classification: 'public',
    piiFlags: [],
    aclRoles: ['HR'],
    ownerPersonId: U(3),
    source: 'UPLOAD',
    uploadedAt: AT,
  },
  'storage.document.verified': {
    objectId: U(14),
    purpose: 'org.entity_document',
    ownerRefType: 'legal_entity',
    ownerRefId: U(6),
  },
  'config.custom_field.published': {
    definitionId: U(15),
    entity: 'employees',
    key: 'blood_group',
    version: 1,
    reportable: false,
    piiClass: null,
  },
  'storage.document.rejected': {
    objectId: U(14),
    purpose: 'org.entity_document',
    reason: 'INFECTED',
  },
};

describe('event catalog parity with R0 LLD §9.1', () => {
  it('has exactly EVT-001..022, once each, all v1, with DB-064-valid keys', () => {
    expect(EVENT_CATALOG.map((e) => e.id)).toEqual(
      Array.from({ length: 22 }, (_, i) => `LLD-R0-EVT-${String(i + 1).padStart(3, '0')}`),
    );
    for (const e of EVENT_CATALOG) {
      expect(e.version).toBe(1);
      expect(e.eventType).toMatch(/^[a-z_]+\.[a-z_]+\.[a-z_]+$/);
    }
    expect(new Set(EVENT_CATALOG.map((e) => e.eventType)).size).toBe(22);
  });

  it('every event has a sample and every sample passes its strict schema', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(EVENT_CATALOG.map((e) => e.eventType).sort());
    for (const e of EVENT_CATALOG) {
      expect(() => parseProducerPayload(e.eventType, 1, SAMPLES[e.eventType])).not.toThrow();
    }
  });

  it('payload field names equal the §9.1 payload column (order-insensitive)', () => {
    const lld: Record<string, string> = {
      'control.tenant.status_changed':
        'tenantId fromStatus toStatus statusVersion transitionId emergency at',
      'control.tenant.provisioned': 'tenantId planTier residencyMode at',
      'config.entitlements.changed': 'tenantId modules quotas version',
      'config.quota.threshold_reached': 'tenantId quotaCode pct limit used',
      'identity.user.invited': 'userId source at',
      'identity.user.activated': 'userId personId at',
      'identity.user.deactivated': 'userId newStatus at',
      'authz.role_assignment.changed': 'userId assignmentId change roleId',
      'org.legal_entity.changed': 'legalEntityId change fields',
      'org.unit.changed': 'orgUnitId change effectiveFrom',
      'org.location.changed': 'locationId change',
      'org.cost_centre.changed': 'costCentreId change',
      'config.value.changed': 'namespace key scopeType scopeId effectiveFrom',
      'workflow.instance.started':
        'instanceId definitionKey versionId subjectType subjectId requesterUserId',
      'workflow.task.created':
        'taskId instanceId assigneeUserId assigneeQueue dueAt subjectType subjectId summaryKey',
      'workflow.task.completed': 'taskId instanceId decision decidedBy onBehalfOf',
      'workflow.task.escalated': 'taskId instanceId reason newAssigneeUserId newQueue',
      'workflow.instance.completed': 'instanceId subjectType subjectId outcome',
      'storage.document.uploaded':
        'tenantId objectId sha256 size contentType docVersion classification piiFlags aclRoles ownerPersonId source uploadedAt',
      'storage.document.verified': 'objectId purpose ownerRefType ownerRefId',
      'config.custom_field.published': 'definitionId entity key version reportable piiClass',
      'storage.document.rejected': 'objectId purpose reason',
    };
    for (const e of EVENT_CATALOG) {
      expect(Object.keys(e.schema.shape).sort()).toEqual(
        (lld[e.eventType] ?? '').split(' ').sort(),
      );
    }
  });

  it('rejects representative bad payloads (wrong enum, bad transition id, numeric limit as JSON number, uppercase classification)', () => {
    const bad = (t: string, patch: Record<string, unknown>) =>
      expect(() => parseProducerPayload(t, 1, { ...SAMPLES[t], ...patch })).toThrow();
    bad('control.tenant.status_changed', { toStatus: 'LOCKED' });
    bad('control.tenant.status_changed', { transitionId: 'TL-9' });
    bad('config.quota.threshold_reached', { limit: 250 });
    bad('storage.document.uploaded', { classification: 'PUBLIC' });
    bad('storage.document.uploaded', { sha256: 'AB'.repeat(32) });
    bad('workflow.task.completed', { decision: 'MAYBE' });
    bad('org.unit.changed', { effectiveFrom: '2026-12-15T00:00:00Z' });
  });
});

describe('TEST-067 registry contract', () => {
  it('consumers tolerate unknown fields (and keep them); producers do not', () => {
    for (const e of EVENT_CATALOG) {
      const withExtra = { ...SAMPLES[e.eventType], futureField: 1 };
      expect(parseConsumerPayload(e.eventType, 1, withExtra)).toMatchObject({ futureField: 1 });
      expect(() => parseProducerPayload(e.eventType, 1, withExtra)).toThrow();
    }
  });

  it('an unknown event type or version is refused', () => {
    expect(() => parseProducerPayload('x.y.z', 1, {})).toThrow(UnknownEventError);
    expect(() => parseConsumerPayload('identity.user.invited', 2, {})).toThrow(UnknownEventError);
  });

  it('the committed v1 baseline is a subset of the current schemas (no breaking change within v1)', () => {
    const baseline = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('./baseline/event-registry.v1.json', import.meta.url)),
        'utf8',
      ),
    ) as Record<string, unknown>;
    const now = Object.fromEntries(
      EVENT_CATALOG.map((e) => [`${e.eventType}.v1`, eventJsonSchema(e)]),
    );
    expect(Object.keys(now).sort()).toEqual(Object.keys(baseline).sort());
    for (const key of Object.keys(baseline)) {
      expect(breakingChanges(baseline[key], now[key])).toEqual([]);
    }
  });

  describe('the breaking-change detector catches (negative controls)', () => {
    const base = {
      type: 'object',
      properties: {
        a: { type: 'string' },
        b: { type: 'string', enum: ['X', 'Y'] },
        c: { type: 'array', items: { type: 'integer' } },
      },
      required: ['a', 'b'],
    };
    it('a removed field', () => {
      const rest = { b: base.properties.b, c: base.properties.c };
      expect(breakingChanges(base, { ...base, properties: rest })).toContain(
        '$.a: property removed',
      );
    });
    it('a type change', () => {
      expect(
        breakingChanges(base, {
          ...base,
          properties: { ...base.properties, a: { type: 'integer' } },
        }),
      ).toEqual(['$.a: type changed']);
    });
    it('a removed enum value', () => {
      const next = {
        ...base,
        properties: { ...base.properties, b: { type: 'string', enum: ['X'] } },
      };
      expect(breakingChanges(base, next)).toEqual(['$.b: enum value "Y" removed']);
    });
    it('a new required field', () => {
      const next = {
        ...base,
        properties: { ...base.properties, d: { type: 'string' } },
        required: ['a', 'b', 'd'],
      };
      expect(breakingChanges(base, next)).toEqual(['$.d: new required property']);
    });
    it('an item type change inside an array', () => {
      const next = {
        ...base,
        properties: { ...base.properties, c: { type: 'array', items: { type: 'string' } } },
      };
      expect(breakingChanges(base, next)).toEqual(['$.c[]: type changed']);
    });
    it('allows additive changes: new optional field, widened enum', () => {
      const next = {
        ...base,
        properties: {
          ...base.properties,
          d: { type: 'string' },
          b: { type: 'string', enum: ['X', 'Y', 'Z'] },
        },
      };
      expect(breakingChanges(base, next)).toEqual([]);
    });
  });
});

describe('registry seed migration 0014', () => {
  const dir = new URL('../../db/migrations/', import.meta.url);
  it('the committed 0014 files equal the generated output (no drift)', () => {
    expect(readFileSync(fileURLToPath(new URL('0014_event_registry.sql', dir)), 'utf8')).toBe(
      registrySeedSql(),
    );
    expect(readFileSync(fileURLToPath(new URL('0014_event_registry.down.sql', dir)), 'utf8')).toBe(
      REGISTRY_DOWN_SQL,
    );
  });
  it('seeds one ACTIVE R0 row per event with the producer module and consumers of the catalog', () => {
    const rows = registryRows();
    expect(rows).toHaveLength(22);
    expect(rows.find((r) => r.eventType === 'identity.user.deactivated')?.consumers).toEqual([
      'identity.revoke_sessions',
      'workflow.on_user_deactivated',
      'authz.cache.invalidate',
    ]);
  });
});

describe('JobEnvelope (§9.2 shape)', () => {
  const ok = {
    v: 1,
    kid: 'k1',
    tenantId: '0190a000-0000-7000-8000-000000000001',
    actorId: 'system:outbox-relay',
    actorType: 'SYSTEM',
    iat: 1_800_000_000,
    nonce: 'A'.repeat(22),
    jobName: 'storage.scan',
    payloadHash: 'b'.repeat(64),
    hmac: 'c'.repeat(64),
  };
  it('accepts the printed shape and rejects wrong lengths, v, actorType and non-v7 tenant ids', () => {
    expect(JobEnvelope.safeParse(ok).success).toBe(true);
    for (const patch of [
      { v: 2 },
      { nonce: 'short' },
      { payloadHash: 'x' },
      { hmac: '' },
      { actorType: 'ROBOT' },
      { tenantId: '0190a000-0000-4000-8000-000000000001' },
    ]) {
      expect(JobEnvelope.safeParse({ ...ok, ...patch }).success).toBe(false);
    }
  });
});

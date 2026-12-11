// Unit test (no Docker): the reviewed control allowlist file (LLD-R0-ADR-002).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadControlAllowlist } from '../src/gate1.js';

describe('control allowlist', () => {
  it('lists exactly the control tables reviewed in so far (0003 + 0006 + 0007 + 0008 + 0011, R0 LLD §6.4 rows 0003, 0006, 0007, 0008, 0011)', () => {
    expect(loadControlAllowlist()).toEqual([
      'approval_requests',
      'capability_matrix',
      'credential_mappings',
      'feature_flag_overrides',
      'feature_flags',
      'outbox_events',
      'platform_audit_events',
      'platform_audit_head',
      'platform_operators',
      'provisioning_jobs',
      'storage_providers',
      'tenant_entitlements',
      'tenant_keys',
      'tenant_quotas',
      'tenant_routing',
      'tenant_status_history',
      'tenant_storage_configs',
      'tenants',
      'webhook_mappings',
    ]);
  });

  it.each([
    ['not a list', '{"tables":"tenant"}'],
    ['bad name', '{"tables":["Tenant"]}'],
    ['duplicate', '{"tables":["tenant","tenant"]}'],
    ['missing key', '{}'],
  ])('rejects %s', (_label, body) => {
    const dir = mkdtempSync(join(tmpdir(), 'ems-allow-'));
    try {
      const file = join(dir, 'a.json');
      writeFileSync(file, body);
      expect(() => loadControlAllowlist(file)).toThrow(TypeError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

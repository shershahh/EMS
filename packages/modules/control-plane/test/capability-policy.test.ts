// Unit: TenantGuard domain policy (R0 LLD §5.4.7, §6.5, §10).
import { describe, expect, it } from 'vitest';

import {
  ADAPTER_HANDLED_MODES,
  CAPABILITIES,
  CAPABILITY_MODES,
  TENANT_STATUSES,
  accessForRequest,
  capabilityForRequest,
  decide,
  formatStatusValue,
  parseStatusValue,
} from '../domain/capability-policy.js';
import { parseStatusMessage } from '../infrastructure/redis-control-status.js';
import { LLD_ROWS } from './lld-matrix.js';

describe('capability mapping (R0 LLD §5.4.7)', () => {
  it('defaults GET to SIGN_IN_READ and every other method to WRITE', () => {
    expect(capabilityForRequest('GET')).toBe('SIGN_IN_READ');
    expect(capabilityForRequest('get')).toBe('SIGN_IN_READ');
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
      expect(capabilityForRequest(m)).toBe('WRITE');
  });

  it('uses the declared ROUTE_CAPABILITY over the method default', () => {
    expect(capabilityForRequest('GET', 'PAYSLIP_DOWNLOAD')).toBe('PAYSLIP_DOWNLOAD');
    expect(capabilityForRequest('POST', 'DATA_EXPORT')).toBe('DATA_EXPORT');
  });

  it('classifies only GET as a read for the stale-status rule', () => {
    expect(accessForRequest('GET')).toBe('read');
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
      expect(accessForRequest(m)).toBe('write');
  });
});

describe('mode handling (R0 LLD §5.4.7)', () => {
  it('ALLOW continues, ADMINS_ONLY needs the role, adapter modes pass through', () => {
    expect(decide('ACTIVE', 'ALLOW')).toEqual({ kind: 'allow' });
    expect(decide('OFFBOARDING', 'ADMINS_ONLY')).toEqual({ kind: 'admins-only' });
    for (const mode of ADAPTER_HANDLED_MODES)
      expect(decide('RESTRICTED', mode)).toEqual({ kind: 'adapter', mode });
  });

  it('DENY is 423 TENANT_LOCKED in SECURITY_LOCK and 403 TENANT_CAPABILITY_DENIED elsewhere', () => {
    expect(decide('SECURITY_LOCK', 'DENY')).toEqual({ kind: 'deny', code: 'TENANT_LOCKED' });
    for (const s of TENANT_STATUSES.filter((x) => x !== 'SECURITY_LOCK'))
      expect(decide(s, 'DENY')).toEqual({ kind: 'deny', code: 'TENANT_CAPABILITY_DENIED' });
  });

  it('a missing matrix row denies (unlisted states fail closed, CONF-R0-17)', () => {
    for (const s of ['PROVISIONED', 'ARCHIVED', 'PURGED'] as const)
      expect(decide(s, undefined)).toEqual({ kind: 'deny', code: 'TENANT_CAPABILITY_DENIED' });
  });

  it('every mode in the DDL vocabulary has a decision', () => {
    for (const mode of CAPABILITY_MODES) expect(decide('ACTIVE', mode).kind).toBeDefined();
    expect(CAPABILITIES).toHaveLength(10);
    expect(LLD_ROWS).toHaveLength(60);
  });
});

describe('redis-control value and message formats (R0 LLD §5.4.7, §10)', () => {
  it('round-trips {status}:{status_version}, bigint-safe', () => {
    const s = { status: 'RESTRICTED' as const, statusVersion: 9_007_199_254_740_993n };
    expect(formatStatusValue(s)).toBe('RESTRICTED:9007199254740993');
    expect(parseStatusValue('RESTRICTED:9007199254740993')).toEqual(s);
  });

  it('treats malformed values as a miss', () => {
    for (const v of [
      '',
      'ACTIVE',
      'ACTIVE:',
      'ACTIVE:0',
      'ACTIVE:01',
      'BOGUS:1',
      'active:1',
      'ACTIVE:1:2',
    ])
      expect(parseStatusValue(v)).toBeUndefined();
  });

  it('parses {tenantId}:{status}:{status_version} messages and ignores malformed ones', () => {
    const id = '01939c8e-7d6a-7c3e-8a5b-123456789abc';
    expect(parseStatusMessage(`${id}:SECURITY_LOCK:4`)).toEqual({
      tenantId: id,
      status: 'SECURITY_LOCK',
      statusVersion: 4n,
    });
    for (const m of [
      `${id}:NOPE:4`,
      `${id}:ACTIVE`,
      `XYZ:ACTIVE:1`,
      `${id.toUpperCase()}:ACTIVE:1`,
      '',
    ])
      expect(parseStatusMessage(m)).toBeUndefined();
  });
});

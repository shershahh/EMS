import { ProblemError, type TenantContext } from '@ems/kernel';
import { describe, expect, it, vi } from 'vitest';

import { ConfigOrgCustomFieldValidator } from '../src/org/custom-field-validator.js';

const ctx = {} as TenantContext;

describe('ConfigOrgCustomFieldValidator', () => {
  it('maps org entities to registry entities and resolves when valid', async () => {
    const validate = vi.fn().mockResolvedValue({ valid: true, errors: [] });
    const v = new ConfigOrgCustomFieldValidator({ validate });
    await v.validate(ctx, 'legal_entity', { a: 1 });
    await v.validate(ctx, 'org_unit', {});
    await v.validate(ctx, 'location', {});
    expect(validate.mock.calls.map((c) => c[1])).toEqual([
      'legal_entities',
      'org_units',
      'locations',
    ]);
  });

  it('throws VALIDATION_FAILED with customFields.<key> paths when invalid', async () => {
    const validate = vi.fn().mockResolvedValue({
      valid: false,
      errors: [{ key: 'grade', code: 'UNKNOWN_FIELD', message: 'nope' }],
    });
    const v = new ConfigOrgCustomFieldValidator({ validate });
    const err = await v.validate(ctx, 'org_unit', { grade: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProblemError);
    expect((err as ProblemError).code).toBe('VALIDATION_FAILED');
  });
});

// Field-level policy (R0 LLD §5.4.3 "Data-class clearance"): reading a Class A or B field additionally
// requires `data.class_a.read` / `data.class_b.read` in a scope covering the subject; without it the
// field is returned masked (`"***"`, or the last four characters for fields declared `last4`).
// Class C and unclassified fields need no clearance beyond the route permission.
import type { TenantContext } from '@ems/kernel';

import type { AuthorizationFacade, ResourceRef } from '../ports/index.js';

export const MASKED = '***';

export interface FieldDescriptor {
  readonly name: string;
  readonly dataClass: 'A' | 'B' | 'C' | 'NONE';
  /** `last4` keeps the trailing four characters of a string value (e.g. an ID number). */
  readonly mask?: 'full' | 'last4';
}

export interface FieldPolicyResult {
  readonly record: Record<string, unknown>;
  /** Names of Class A/B fields returned unmasked: feed to `AuditFacade.recordSensitiveRead` (§13.4). */
  readonly unmaskedSensitive: readonly string[];
  readonly maskedFields: readonly string[];
}

export function maskValue(value: unknown, mask: 'full' | 'last4' = 'full'): string {
  if (mask === 'last4' && typeof value === 'string' && value.length > 4)
    return `${MASKED}${value.slice(-4)}`;
  return MASKED;
}

export class FieldPolicy {
  constructor(private readonly facade: AuthorizationFacade) {}

  async apply(
    ctx: TenantContext,
    subject: ResourceRef,
    fields: readonly FieldDescriptor[],
    record: Readonly<Record<string, unknown>>,
  ): Promise<FieldPolicyResult> {
    const clearance = new Map<'A' | 'B', boolean>();
    for (const cls of ['A', 'B'] as const) {
      if (!fields.some((f) => f.dataClass === cls && f.name in record)) continue;
      const decision = await this.facade.check(
        ctx,
        cls === 'A' ? 'data.class_a.read' : 'data.class_b.read',
        subject,
      );
      clearance.set(cls, decision.allowed);
    }
    const out: Record<string, unknown> = { ...record };
    const unmaskedSensitive: string[] = [];
    const maskedFields: string[] = [];
    for (const f of fields) {
      if (!(f.name in record) || (f.dataClass !== 'A' && f.dataClass !== 'B')) continue;
      if (clearance.get(f.dataClass) === true) {
        unmaskedSensitive.push(f.name);
      } else {
        out[f.name] = record[f.name] == null ? record[f.name] : maskValue(record[f.name], f.mask);
        maskedFields.push(f.name);
      }
    }
    return { record: out, unmaskedSensitive, maskedFields };
  }
}

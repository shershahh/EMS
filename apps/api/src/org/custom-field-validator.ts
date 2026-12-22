// Adapter binding the org module's `OrgCustomFieldValidator` port to the config module's custom-field
// registry (R0 LLD §6.6, DB-037, API-021/API-022/API-026 "custom fields per registry").
// Org entity -> registry entity (CUSTOM_FIELD_ENTITIES): legal_entity -> legal_entities,
// org_unit -> org_units, location -> locations. Failures surface as VALIDATION_FAILED (422) with one
// `{path: 'customFields.<key>', code, message}` per issue; the LLD names no dedicated code.
import type { ValidationResult } from '@ems/config';
import { ProblemError, type TenantContext } from '@ems/kernel';
import type { OrgCustomFieldEntity, OrgCustomFieldValidator } from '@ems/org';

/** The slice of `CustomFieldService` / `CustomFieldFacade` this adapter needs. */
export interface CustomFieldValues {
  validate(
    ctx: TenantContext,
    entity: string,
    values: Record<string, unknown>,
  ): Promise<ValidationResult>;
}

const REGISTRY_ENTITY: Readonly<Record<OrgCustomFieldEntity, string>> = {
  legal_entity: 'legal_entities',
  org_unit: 'org_units',
  location: 'locations',
};

export class ConfigOrgCustomFieldValidator implements OrgCustomFieldValidator {
  constructor(private readonly registry: CustomFieldValues) {}

  async validate(
    ctx: TenantContext,
    entity: OrgCustomFieldEntity,
    fields: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    const result = await this.registry.validate(ctx, REGISTRY_ENTITY[entity], { ...fields });
    if (result.valid) return;
    throw new ProblemError('VALIDATION_FAILED', {
      errors: result.errors.map((e) => ({
        path: e.key === '*' ? 'customFields' : `customFields.${e.key}`,
        code: e.code,
        message: e.message,
      })),
    });
  }
}

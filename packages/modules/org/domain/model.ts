// Org read models and command shapes (R0 LLD §5.4.4, §6.2 DB-031..035). Dates are ISO `YYYY-MM-DD` strings.
export type UnitKind = 'DEPARTMENT' | 'TEAM';
export type CustomFields = Readonly<Record<string, unknown>>;

/** Permission keys of the org module (API-020..028). */
export const ORG_PERMISSIONS = {
  entityRead: 'org.entity.read',
  entityWrite: 'org.entity.write',
  unitRead: 'org.unit.read',
  unitWrite: 'org.unit.write',
  locationRead: 'org.location.read',
  locationWrite: 'org.location.write',
  costCentreRead: 'org.cost_centre.read',
  costCentreWrite: 'org.cost_centre.write',
} as const;

export interface LegalEntityDto {
  readonly id: string;
  readonly code: string;
  readonly legalName: string;
  readonly pan: string | null;
  readonly gstin: string | null;
  readonly fiscalYearStartMonth: number;
  readonly registeredStateCode: string | null;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly customFields: CustomFields;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LegalEntityCreate {
  readonly code: string;
  readonly legalName: string;
  readonly pan?: string | null;
  readonly gstin?: string | null;
  /** Default 4 (April, [BP] §6.7). */
  readonly fiscalYearStartMonth?: number;
  readonly registeredStateCode?: string | null;
  readonly effectiveFrom: string;
  readonly effectiveTo?: string | null;
  readonly customFields?: CustomFields;
}

/** Merge-patch (API-021): absent = unchanged, `null` clears nullable fields. `code` is immutable. */
export interface LegalEntityPatch {
  readonly legalName?: string;
  readonly pan?: string | null;
  readonly gstin?: string | null;
  readonly fiscalYearStartMonth?: number;
  readonly registeredStateCode?: string | null;
  readonly effectiveTo?: string | null;
  readonly customFields?: CustomFields;
}

export interface OrgUnitDto {
  readonly id: string;
  readonly legalEntityId: string;
  readonly kind: UnitKind;
  readonly code: string;
  readonly name: string;
  readonly headPersonId: string | null;
  /** Parent as of the query date (`null` = root or not yet parented). */
  readonly parentId: string | null;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly customFields: CustomFields;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OrgUnitCreate {
  readonly legalEntityId: string;
  readonly kind: UnitKind;
  readonly code: string;
  readonly name: string;
  readonly parentId?: string | null;
  readonly headPersonId?: string | null;
  readonly effectiveFrom: string;
  readonly customFields?: CustomFields;
}

/** Merge-patch (API-023): rename, head, custom fields, close (`effectiveTo`, once). */
export interface OrgUnitPatch {
  readonly name?: string;
  readonly headPersonId?: string | null;
  readonly effectiveTo?: string;
  readonly customFields?: CustomFields;
}

export interface OrgUnitMove {
  readonly newParentId: string;
  readonly effectiveFrom: string;
}

export interface OrgTreeNode {
  readonly id: string;
  readonly legalEntityId: string;
  readonly kind: UnitKind;
  readonly code: string;
  readonly name: string;
  readonly headPersonId: string | null;
  readonly parentId: string | null;
  readonly children: OrgTreeNode[];
}

export interface LocationDto {
  readonly id: string;
  readonly legalEntityId: string;
  readonly code: string;
  readonly name: string;
  readonly timeZone: string;
  readonly stateCode: string | null;
  readonly countryCode: string;
  /** Plaintext address (Class A) only for principals with `data.class_a.read`; otherwise masked. */
  readonly address: unknown;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly customFields: CustomFields;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Shape of `LocationDto.address` when the principal lacks Class A clearance (§5.4.3, §13 field policy). */
export const MASKED_ADDRESS = Object.freeze({ masked: true }) as { readonly masked: true };

export interface LocationCreate {
  readonly legalEntityId: string;
  readonly code: string;
  readonly name: string;
  /** IANA zone; default `Asia/Kolkata`. */
  readonly timeZone?: string;
  readonly stateCode?: string | null;
  readonly countryCode?: string;
  /** Opaque JSON value (string or object), stored encrypted. */
  readonly address?: unknown;
  readonly effectiveFrom?: string;
  readonly customFields?: CustomFields;
}

export interface LocationPatch {
  readonly name?: string;
  readonly timeZone?: string;
  readonly stateCode?: string | null;
  readonly countryCode?: string;
  /** `null` clears the address. */
  readonly address?: unknown;
  readonly effectiveTo?: string | null;
  readonly customFields?: CustomFields;
}

export interface CostCentreDto {
  readonly id: string;
  readonly legalEntityId: string;
  readonly code: string;
  readonly name: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CostCentreCreate {
  readonly legalEntityId: string;
  readonly code: string;
  readonly name: string;
  readonly effectiveFrom: string;
}

export interface CostCentrePatch {
  readonly name?: string;
  readonly effectiveTo?: string | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  /** Pass back as `cursor` for the next page; `null` at the end. */
  readonly nextCursor: string | null;
}

export interface PageRequest {
  readonly cursor?: string;
  /** 1..200, default 50. */
  readonly limit?: number;
}

export interface ReadOptions {
  /** True when the principal holds `data.class_a.read` covering the subject (field policy, §13). */
  readonly includeClassA?: boolean;
}

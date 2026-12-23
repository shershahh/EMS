// OrgFacade — the org module's service surface (R0 LLD §4.4 slice S09; API-020..028, EVT-009..012).
// Authorization (`org.*` permissions, scope on source and target units for moves) is enforced by the
// controller layer through `@RequirePermission`; the facade enforces tenant isolation (RLS via TenantTx),
// domain invariants, audit and outbox events. Every write is one TenantTx: row + audit_pending + outbox.
import type { TenantContext } from '@ems/kernel';

import type {
  CostCentreCreate,
  CostCentreDto,
  CostCentrePatch,
  LegalEntityCreate,
  LegalEntityDto,
  LegalEntityPatch,
  LocationCreate,
  LocationDto,
  LocationPatch,
  OrgTreeNode,
  OrgUnitCreate,
  OrgUnitDto,
  OrgUnitMove,
  OrgUnitPatch,
  Page,
  PageRequest,
  ReadOptions,
  UnitKind,
} from '../domain/model.js';
import { CostCentreService } from './cost-centre-service.js';
import { LegalEntityService } from './legal-entity-service.js';
import { LocationService } from './location-service.js';
import { OrgUnitService } from './org-unit-service.js';
import { OrgRuntime, type OrgDeps } from './runtime.js';

export class OrgFacade {
  private readonly entities: LegalEntityService;
  private readonly units: OrgUnitService;
  private readonly locations: LocationService;
  private readonly costCentres: CostCentreService;

  constructor(deps: OrgDeps) {
    const rt = new OrgRuntime(deps);
    this.entities = new LegalEntityService(rt);
    this.units = new OrgUnitService(rt);
    this.locations = new LocationService(rt);
    this.costCentres = new CostCentreService(rt);
  }

  // API-020 / API-021
  createLegalEntity(ctx: TenantContext, input: LegalEntityCreate): Promise<LegalEntityDto> {
    return this.entities.create(ctx, input);
  }
  updateLegalEntity(
    ctx: TenantContext,
    id: string,
    patch: LegalEntityPatch,
    expectedVersion: number,
  ): Promise<LegalEntityDto> {
    return this.entities.update(ctx, id, patch, expectedVersion);
  }
  getLegalEntity(ctx: TenantContext, id: string): Promise<LegalEntityDto> {
    return this.entities.get(ctx, id);
  }
  listLegalEntities(
    ctx: TenantContext,
    filter?: { code?: string; status?: 'ACTIVE' | 'CLOSED' } & PageRequest,
  ): Promise<Page<LegalEntityDto>> {
    return this.entities.list(ctx, filter);
  }

  // API-022 / API-023 / API-024
  createUnit(ctx: TenantContext, input: OrgUnitCreate): Promise<OrgUnitDto> {
    return this.units.create(ctx, input);
  }
  updateUnit(
    ctx: TenantContext,
    id: string,
    patch: OrgUnitPatch,
    expectedVersion: number,
  ): Promise<OrgUnitDto> {
    return this.units.update(ctx, id, patch, expectedVersion);
  }
  moveUnit(
    ctx: TenantContext,
    id: string,
    input: OrgUnitMove,
    expectedVersion?: number,
  ): Promise<OrgUnitDto> {
    return this.units.move(ctx, id, input, expectedVersion);
  }
  getUnit(ctx: TenantContext, id: string, asOf?: string): Promise<OrgUnitDto> {
    return this.units.get(ctx, id, asOf);
  }
  listUnits(
    ctx: TenantContext,
    filter?: { kind?: UnitKind; legalEntityId?: string; asOf?: string } & PageRequest,
  ): Promise<Page<OrgUnitDto>> {
    return this.units.list(ctx, filter);
  }

  // API-025
  unitTree(
    ctx: TenantContext,
    q?: { asOf?: string; rootId?: string; depth?: number },
  ): Promise<OrgTreeNode[]> {
    return this.units.tree(ctx, q);
  }

  /** Scope helpers for authz (`ORG_UNIT:{id}` includes descendants as of the evaluation date, §5.4.3). */
  unitAncestors(ctx: TenantContext, unitId: string, asOf?: string): Promise<string[]> {
    return this.units.ancestorsOf(ctx, unitId, asOf);
  }
  unitDescendants(ctx: TenantContext, unitId: string, asOf?: string): Promise<string[]> {
    return this.units.descendantsOf(ctx, unitId, asOf);
  }

  // API-026 / API-027
  createLocation(
    ctx: TenantContext,
    input: LocationCreate,
    opts?: ReadOptions,
  ): Promise<LocationDto> {
    return this.locations.create(ctx, input, opts);
  }
  updateLocation(
    ctx: TenantContext,
    id: string,
    patch: LocationPatch,
    expectedVersion: number,
    opts?: ReadOptions,
  ): Promise<LocationDto> {
    return this.locations.update(ctx, id, patch, expectedVersion, opts);
  }
  getLocation(ctx: TenantContext, id: string, opts?: ReadOptions): Promise<LocationDto> {
    return this.locations.get(ctx, id, opts);
  }
  listLocations(
    ctx: TenantContext,
    filter?: { legalEntityId?: string } & PageRequest,
    opts?: ReadOptions,
  ): Promise<Page<LocationDto>> {
    return this.locations.list(ctx, filter, opts);
  }

  // API-028
  createCostCentre(ctx: TenantContext, input: CostCentreCreate): Promise<CostCentreDto> {
    return this.costCentres.create(ctx, input);
  }
  updateCostCentre(
    ctx: TenantContext,
    id: string,
    patch: CostCentrePatch,
    expectedVersion: number,
  ): Promise<CostCentreDto> {
    return this.costCentres.update(ctx, id, patch, expectedVersion);
  }
  getCostCentre(ctx: TenantContext, id: string): Promise<CostCentreDto> {
    return this.costCentres.get(ctx, id);
  }
  listCostCentres(
    ctx: TenantContext,
    filter?: { legalEntityId?: string } & PageRequest,
  ): Promise<Page<CostCentreDto>> {
    return this.costCentres.list(ctx, filter);
  }
}

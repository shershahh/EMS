// EntitlementService / EntitlementFacade (R0 LLD §5.4.8, §10 row `t:{tid}:ent`, §18 facade list):
//   isEnabled(tenantId, moduleCode): Promise<boolean>
// Read path: redis-control bitmap -> on miss (or Redis failure) single-flight rebuild from the
// database (platform_ro) -> if Redis AND the database both fail, fail closed: deny every module that is
// not in `coreModules` (E2: the paid/core split is an owner decision; the default set is EMPTY, so
// everything is denied). A module code absent from `ref.modules` is always denied.
import {
  buildSnapshot,
  isEnabled,
  nextExpiryOf,
  type EntitlementSnapshot,
} from '../domain/entitlement-bitmap.js';
import type { EntitlementCache, EntitlementSource } from '../ports/index.js';

export interface EntitlementFacade {
  isEnabled(tenantId: string, moduleCode: string): Promise<boolean>;
}

export interface EntitlementServiceOptions {
  readonly cache: EntitlementCache;
  readonly source: EntitlementSource;
  /** Modules that stay allowed when Redis and the DB both fail. [OWNER-DECISION E2] default: empty. */
  readonly coreModules?: ReadonlySet<string>;
  readonly now?: () => Date;
}

export class EntitlementService implements EntitlementFacade {
  private readonly cache: EntitlementCache;
  private readonly source: EntitlementSource;
  private readonly coreModules: ReadonlySet<string>;
  private readonly now: () => Date;
  private catalogue: ReadonlyMap<string, number> | undefined;
  private catalogueFlight: Promise<ReadonlyMap<string, number>> | undefined;
  private readonly rebuilds = new Map<string, Promise<EntitlementSnapshot>>();

  constructor(options: EntitlementServiceOptions) {
    this.cache = options.cache;
    this.source = options.source;
    this.coreModules = options.coreModules ?? new Set<string>();
    this.now = options.now ?? (() => new Date());
  }

  async isEnabled(tenantId: string, moduleCode: string): Promise<boolean> {
    let catalogue: ReadonlyMap<string, number>;
    try {
      catalogue = await this.loadCatalogue();
    } catch {
      return this.failClosed(moduleCode);
    }
    const bit = catalogue.get(moduleCode);
    if (bit === undefined) return false;

    let snapshot: EntitlementSnapshot | null;
    try {
      snapshot = await this.cache.get(tenantId);
    } catch {
      snapshot = null; // redis-control down: fall through to the database
    }
    if (snapshot === null) {
      try {
        snapshot = await this.rebuild(tenantId);
      } catch {
        return this.failClosed(moduleCode);
      }
    }
    return isEnabled(snapshot.bitmap, bit);
  }

  /**
   * API-029 `modules[]`: every `ref.modules` code with the tenant's enabled flag (cache, else rebuild).
   * Unlike `isEnabled` this does not fail closed into a partial answer: it rejects when the database
   * is needed and unreachable.
   */
  async listModules(tenantId: string): Promise<{ code: string; enabled: boolean }[]> {
    const catalogue = await this.loadCatalogue();
    const cached = await this.cache.get(tenantId).catch(() => null);
    const snapshot = cached ?? (await this.rebuild(tenantId));
    const bitmap = snapshot.bitmap;
    return [...catalogue.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([code, bit]) => ({ code, enabled: isEnabled(bitmap, bit) }));
  }

  /**
   * Rebuilds `t:{tid}:ent` from the database (single-flight per tenant, in-process) and returns the
   * snapshot. Used on a miss and by the EVT-003 consumer. Rejects if the database fails; a failing
   * Redis write does not fail the rebuild (the next read rebuilds again).
   */
  rebuild(tenantId: string): Promise<EntitlementSnapshot> {
    const inFlight = this.rebuilds.get(tenantId);
    if (inFlight) return inFlight;
    const flight = this.doRebuild(tenantId).finally(() => {
      this.rebuilds.delete(tenantId);
    });
    this.rebuilds.set(tenantId, flight);
    return flight;
  }

  /**
   * E3: earliest `valid_until` in the future among the tenant's enabled rows, read from the database;
   * `null` when none. A scheduler (not part of this change) calls `rebuild` at that instant.
   */
  async nextExpiry(tenantId: string): Promise<Date | null> {
    const [catalogue, rows] = await Promise.all([
      this.loadCatalogue(),
      this.source.loadEntitlements(tenantId),
    ]);
    return nextExpiryOf(catalogue, rows, this.now());
  }

  private async doRebuild(tenantId: string): Promise<EntitlementSnapshot> {
    const catalogue = await this.loadCatalogue();
    const rows = await this.source.loadEntitlements(tenantId);
    const snapshot = buildSnapshot(catalogue, rows, this.now());
    try {
      await this.cache.set(tenantId, snapshot);
    } catch {
      // cache unavailable: the DB-derived answer is still correct for this call
    }
    return snapshot;
  }

  private failClosed(moduleCode: string): boolean {
    return this.coreModules.has(moduleCode);
  }

  // ref.modules is global seed data (migration 0002); loaded once per process, single-flight.
  private loadCatalogue(): Promise<ReadonlyMap<string, number>> {
    if (this.catalogue) return Promise.resolve(this.catalogue);
    this.catalogueFlight ??= this.source
      .loadModules()
      .then((mods) => {
        const map = new Map(mods.map((m) => [m.code, m.bitIndex] as const));
        this.catalogue = map;
        return map;
      })
      .finally(() => {
        this.catalogueFlight = undefined;
      });
    return this.catalogueFlight;
  }
}

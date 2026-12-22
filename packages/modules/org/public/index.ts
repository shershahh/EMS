// @ems/org public surface (R0 LLD §5.4.4, slice S09): OrgFacade, hierarchy, as-of queries, effective-dated
// writes. Controllers (API-020..028) live in apps/api (wave 2); the composition root builds `OrgFacade`.
export type * from '../ports/index.js';
export * from '../domain/model.js';
export { OrgFacade } from '../application/org-facade.js';
export type { OrgDeps } from '../application/runtime.js';
export { MAX_TREE_DEPTH } from '../application/org-unit-service.js';

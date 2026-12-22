// @ems/audit public surface (R0 LLD §4.4). S04-C2/C3: AuditFacade write path, tenant chainer (JOB-007 body),
// platform chain writer (PA-1), canonical encoding (A1) and the independent chain verifier.
// NOT here (blocked or later): AUDIT-B / KEK-B production adapters (S05 key hierarchy), export JOB-008
// (S05/S10), verify/read APIs 045..048 (API layer), the scheduler wiring (worker app).
export type * from '../ports/index.js';
export * from '../domain/canonical.js';
export * from '../application/audit-facade.js';
export * from '../application/chainer.js';
export * from '../application/platform-chain.js';
export * from '../application/exporter.js';
export * from '../application/platform-exporter.js';
export * from '../application/query-service.js';
export type * from '../ports/verification.js';
export * from '../application/verification-service.js';
export * from '../infrastructure/verification-adapters.js';

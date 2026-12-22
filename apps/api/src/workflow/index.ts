// Workflow HTTP surface (API-033..041, API-053): controller + dependency token. The composition root provides
// `WORKFLOW_DEPS` and lists `WORKFLOW_CONTROLLERS` (plus `WorkflowNestGuard` as a provider) in the Nest module.
import { WORKFLOW_DEPS, WorkflowController, WorkflowNestGuard } from './workflow.controller.js';

export { WORKFLOW_DEPS, WorkflowNestGuard };
export type { WorkflowApiDeps, WorkflowAudit, WorkflowTenantTx } from './workflow-deps.js';
export const WORKFLOW_CONTROLLERS = [WorkflowController] as const;

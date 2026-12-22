// WorkflowActionRegistry + WorkflowActionRunner (R0 LLD §5.2.5, §11.1, §14 "WorkflowActionRegistry.register").
// R0 `action` nodes call only in-process handlers registered by modules; no network actions. The LLD names no
// built-in R0 action handler, so this registry ships with ZERO built-ins; modules register theirs at composition.
import type { WorkflowActionRunner, WorkflowTx } from '../ports/runtime.js';
import type { WorkflowActionRegistry as ActionLookup } from '../ports/index.js';

export type WorkflowActionHandler = (
  tx: WorkflowTx,
  input: Parameters<WorkflowActionRunner['run']>[1],
) => Promise<void>;

export class UnknownWorkflowActionError extends Error {
  constructor(readonly handler: string) {
    super(`workflow action handler "${handler}" is not registered`);
    this.name = 'UnknownWorkflowActionError';
  }
}

export class InProcessWorkflowActionRegistry implements WorkflowActionRunner, ActionLookup {
  private readonly handlers = new Map<string, WorkflowActionHandler>();

  /** Registers a handler; duplicate keys are a composition error. */
  register(handlerKey: string, handler: WorkflowActionHandler): void {
    if (handlerKey.length === 0) throw new Error('handler key must not be empty');
    if (this.handlers.has(handlerKey))
      throw new Error(`workflow action "${handlerKey}" is already registered`);
    this.handlers.set(handlerKey, handler);
  }

  has(handler: string): boolean {
    return this.handlers.has(handler);
  }

  async run(tx: WorkflowTx, input: Parameters<WorkflowActionRunner['run']>[1]): Promise<void> {
    const handler = this.handlers.get(input.handler);
    if (!handler) throw new UnknownWorkflowActionError(input.handler);
    await handler(tx, input);
  }
}

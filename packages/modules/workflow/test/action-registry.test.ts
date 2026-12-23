// InProcessWorkflowActionRegistry (R0 LLD §5.2.5, §11.1; publish rule 9 uses `has`).
import { describe, expect, it, vi } from 'vitest';
import {
  InProcessWorkflowActionRegistry,
  UnknownWorkflowActionError,
  type WorkflowTx,
} from '../public/index.js';

const tx = {} as WorkflowTx;
const input = (handler: string) => ({
  handler,
  params: { a: 'b' },
  instance: { id: 'i', subjectType: 's', subjectId: 'x', context: {} },
});

describe('InProcessWorkflowActionRegistry', () => {
  it('ships with zero built-in handlers', () => {
    const r = new InProcessWorkflowActionRegistry();
    expect(r.has('leave.apply')).toBe(false);
  });

  it('registers and runs a handler with the tx and the input', async () => {
    const r = new InProcessWorkflowActionRegistry();
    const h = vi.fn(async () => undefined);
    r.register('leave.apply', h);
    expect(r.has('leave.apply')).toBe(true);
    await r.run(tx, input('leave.apply'));
    expect(h).toHaveBeenCalledWith(tx, input('leave.apply'));
  });

  it('rejects a duplicate key and an empty key (composition errors)', () => {
    const r = new InProcessWorkflowActionRegistry();
    r.register('a.b', async () => undefined);
    expect(() => r.register('a.b', async () => undefined)).toThrow(/already registered/);
    expect(() => r.register('', async () => undefined)).toThrow(/empty/);
  });

  it('an unregistered handler fails with UnknownWorkflowActionError (fail closed, handler never invoked)', async () => {
    const r = new InProcessWorkflowActionRegistry();
    await expect(r.run(tx, input('nope.nope'))).rejects.toBeInstanceOf(UnknownWorkflowActionError);
    await expect(r.run(tx, input('nope.nope'))).rejects.toMatchObject({ handler: 'nope.nope' });
  });

  it('propagates a handler failure unchanged', async () => {
    const r = new InProcessWorkflowActionRegistry();
    const boom = new Error('boom');
    r.register('a.b', async () => {
      throw boom;
    });
    await expect(r.run(tx, input('a.b'))).rejects.toBe(boom);
  });
});

import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { StaticEnvelopeKeyring, verifyEnvelope } from '../../envelope/index.js';
import { EnqueueService, type EnqueuePort } from '../enqueue.js';

const T = '0193e0a0-0000-7000-8000-0000000000a1';
const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });

describe('EnqueueService (R0 LLD §9.2)', () => {
  it('mints a tenant- and job-bound envelope over the payload and passes the dedupe job id', async () => {
    const calls: unknown[][] = [];
    const port: EnqueuePort = {
      add: (...a) => {
        calls.push(a);
        return Promise.resolve();
      },
    };
    await new EnqueueService({ port, keyring }).enqueue({
      queue: 'platform',
      jobName: 'eventing.relay.tenant',
      tenantId: T,
      jobId: `relay__${T}`,
      payload: { tenantId: T },
      actorId: 'system:scheduler',
    });
    const [queue, name, data, opts] = calls[0] as [
      string,
      string,
      { payload: unknown; envelope: unknown },
      { jobId: string; attempts: number },
    ];
    expect([queue, name, opts]).toEqual([
      'platform',
      'eventing.relay.tenant',
      { jobId: `relay__${T}`, attempts: 8 },
    ]);
    expect(() =>
      verifyEnvelope(keyring, {
        envelope: data.envelope,
        payload: data.payload,
        tenantId: T,
        jobName: name,
      }),
    ).not.toThrow();
    expect(() =>
      verifyEnvelope(keyring, {
        envelope: data.envelope,
        payload: data.payload,
        tenantId: T,
        jobName: 'other.job',
      }),
    ).toThrow();
    expect(() =>
      verifyEnvelope(keyring, { envelope: data.envelope, payload: { tenantId: 'x' }, tenantId: T }),
    ).toThrow();
  });

  it('rejects a job id with ":"', async () => {
    const svc = new EnqueueService({ port: { add: () => Promise.resolve() }, keyring });
    await expect(
      svc.enqueue({
        queue: 'platform',
        jobName: 'j',
        tenantId: T,
        jobId: 'a:b',
        payload: {},
        actorId: 'x',
      }),
    ).rejects.toThrow(/":"/);
  });
});

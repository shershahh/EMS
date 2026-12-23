import { randomBytes } from 'node:crypto';

import { EnvelopeInvalidError, EnqueueService, StaticEnvelopeKeyring } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config.js';
import { verifiedTenant } from '../src/jobs/envelope-guard.js';
import { startLoop } from '../src/jobs/platform-jobs.js';
import { connectionFromUrl } from '../src/redis-connection.js';

const T = '0193e0a0-0000-7000-8000-0000000000a1';
const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });

describe('worker config', () => {
  const ok = {
    DATABASE_URL: 'postgresql://u:p@h/db',
    PLATFORM_RO_DATABASE_URL: 'postgresql://u:p@h/db',
    CONTROL_RW_DATABASE_URL: 'postgresql://u:p@h/db',
    REDIS_QUEUE_URL: 'redis://h:6379',
    REDIS_CONTROL_URL: 'redis://h:6379/1',
    JOB_ENVELOPE_KEYRING_JSON: '{}',
  };
  it('applies defaults and validates', () => {
    expect(loadConfig(ok)).toMatchObject({ EMS_ENV: 'local', CONCURRENCY: 20 });
  });
  it('names the variable, never the secret value', () => {
    const bad = { ...ok, DATABASE_URL: 'mysql://user:topsecret@h/db' };
    try {
      loadConfig(bad);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).toContain('DATABASE_URL');
      expect((e as Error).message).not.toContain('topsecret');
    }
  });
});

describe('connectionFromUrl', () => {
  it('parses host, port, credentials, db and TLS', () => {
    expect(connectionFromUrl('rediss://user:p%40ss@cache.example:6380/2')).toEqual({
      host: 'cache.example',
      port: 6380,
      username: 'user',
      password: 'p@ss',
      db: 2,
      tls: {},
      maxRetriesPerRequest: null,
    });
    expect(connectionFromUrl('redis://h')).toEqual({
      host: 'h',
      port: 6379,
      maxRetriesPerRequest: null,
    });
  });
});

describe('verifiedTenant (TEST-017 at the worker door)', () => {
  const capture = async () => {
    let data: unknown;
    await new EnqueueService({
      keyring,
      port: { add: (_q, _n, d) => ((data = d), Promise.resolve()) },
    }).enqueue({
      queue: 'platform',
      jobName: 'j.a',
      tenantId: T,
      jobId: 'x',
      payload: { tenantId: T },
      actorId: 's',
    });
    return data as { payload: { tenantId: string }; envelope: unknown };
  };
  it('returns the signed tenant for a valid job', async () => {
    expect(verifiedTenant(keyring, 'j.a', { data: await capture() })).toBe(T);
  });
  it('rejects: wrong job name, tampered payload, other tenant in payload, missing envelope', async () => {
    const d = await capture();
    expect(() => verifiedTenant(keyring, 'j.b', { data: d })).toThrow(EnvelopeInvalidError);
    expect(() =>
      verifiedTenant(keyring, 'j.a', { data: { ...d, payload: { tenantId: T, x: 1 } } }),
    ).toThrow(EnvelopeInvalidError);
    expect(() =>
      verifiedTenant(keyring, 'j.a', {
        data: { ...d, payload: { tenantId: '0193e0a0-0000-7000-8000-0000000000b2' } },
      }),
    ).toThrow(EnvelopeInvalidError);
    expect(() => verifiedTenant(keyring, 'j.a', { data: { payload: d.payload } })).toThrow(
      EnvelopeInvalidError,
    );
    expect(() => verifiedTenant(keyring, 'j.a', { data: null })).toThrow(EnvelopeInvalidError);
  });
});

describe('startLoop', () => {
  it('never overlaps ticks, reports errors, and stop() waits for the running tick', async () => {
    let concurrent = 0;
    let max = 0;
    let runs = 0;
    const errors: string[] = [];
    const stop = startLoop(
      'x',
      5,
      async () => {
        concurrent++;
        max = Math.max(max, concurrent);
        runs++;
        await new Promise((r) => setTimeout(r, 30));
        concurrent--;
        if (runs === 2) throw new Error('boom');
      },
      (n, e) => errors.push(`${n}:${(e as Error).message}`),
    );
    await new Promise((r) => setTimeout(r, 150));
    await stop();
    expect(max).toBe(1);
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(errors).toEqual(['x:boom']);
    expect(concurrent).toBe(0);
  });
});

describe('JOB-008 handler envelope door', () => {
  it('a forged export job fails permanently before any tenant data or storage is touched', async () => {
    const { auditExportHandler } = await import('../src/jobs/export-jobs.js');
    let touched = false;
    const handler = auditExportHandler({
      keyring,
      tenantTx: (() => ((touched = true), Promise.reject(new Error('no')))) as never,
      wiring: {
        cipher: undefined as never,
        storeFor: () => ((touched = true), Promise.reject(new Error('no'))),
        wormMode: 'GOVERNANCE',
      },
    });
    await expect(
      handler({ data: { payload: { tenantId: T }, envelope: { forged: true } } }),
    ).rejects.toBeInstanceOf(EnvelopeInvalidError);
    expect(touched).toBe(false);
  });
});

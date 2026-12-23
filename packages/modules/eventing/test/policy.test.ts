// LLD-R0-TEST-065 (unit half): backoff schedule 5 s × 2 ±20 %, 8 attempts; queue routing; job ids.
import { describe, expect, it } from 'vitest';

import {
  MAX_ATTEMPTS,
  backoffDelayMs,
  dlqFor,
  jobIdFor,
  queueForJob,
  relayJobIdFor,
} from '../domain/policy.js';

describe('backoff (R0 LLD §9.2: delay = 5000 * 2^(n-1) * (0.8 + 0.4 * rand))', () => {
  it('is 8 attempts max', () => expect(MAX_ATTEMPTS).toBe(8));
  it('nominal schedule 5, 10, 20, 40, 80, 160, 320, 640 s at rand = 0.5', () => {
    expect(Array.from({ length: 8 }, (_, i) => backoffDelayMs(i + 1, () => 0.5))).toEqual(
      [5, 10, 20, 40, 80, 160, 320, 640].map((s) => s * 1000),
    );
  });
  it('jitter bounds are exactly ±20 %', () => {
    for (let n = 1; n <= 8; n++) {
      const nominal = 5000 * 2 ** (n - 1);
      expect(backoffDelayMs(n, () => 0)).toBe(Math.round(nominal * 0.8));
      expect(backoffDelayMs(n, () => 1)).toBe(Math.round(nominal * 1.2));
    }
  });
  it('real randomness stays inside the band', () => {
    for (let i = 0; i < 500; i++) {
      const d = backoffDelayMs(3);
      expect(d).toBeGreaterThanOrEqual(16_000);
      expect(d).toBeLessThanOrEqual(24_000);
    }
  });
  it('rejects attempt numbers that are not integers ≥ 1', () => {
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(() => backoffDelayMs(bad)).toThrow(RangeError);
  });
});

describe('routing', () => {
  it('maps consumer jobs to the §9.2 worker catalog queues', () => {
    expect(queueForJob('storage.scan')).toBe('documents');
    expect(queueForJob('storage.object.delete_provider')).toBe('documents');
    expect(queueForJob('notification.dispatch')).toBe('notifications');
    expect(queueForJob('audit.export.tenant')).toBe('exports');
    for (const j of [
      'identity.revoke_sessions',
      'workflow.on_user_deactivated',
      'authz.cache.invalidate',
    ]) {
      expect(queueForJob(j)).toBe('platform');
    }
  });
  it('dlq names are {queue}.dlq', () => expect(dlqFor('documents')).toBe('documents.dlq'));
  it('job ids carry no colon', () => {
    expect(jobIdFor('a.b', 'id-1')).toBe('a.b__id-1');
    expect(relayJobIdFor('t')).toBe('relay__t');
  });
});

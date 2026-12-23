// API-066 GET /api/v1/platform/kms/telemetry (R0 LLD §7.1): auth, role matrix, `month` validation, 404 for a
// month without snapshot. Nest on Fastify with fake deps (no Docker).
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KmsTelemetryDto } from '@ems/crypto';
import type { PlatformOperator, PlatformRole } from '@ems/identity';
import { ProblemError } from '@ems/kernel';

import {
  KMS_TELEMETRY_DEPS,
  KmsTelemetryController,
  type KmsTelemetryDeps,
} from '../src/platform-ops/kms/kms-telemetry.controller.js';
import { buildControllerApp } from './support/controller-app.js';

const op = (id: string, roles: PlatformRole[]): PlatformOperator => ({
  id,
  displayName: id,
  roles,
});
const OPERATORS = new Map<string, PlatformOperator>([
  ['sub-super', op('o1', ['SUPER_ADMIN'])],
  ['sub-sre', op('o2', ['PLATFORM_SRE'])],
  ['sub-ro', op('o3', ['PLATFORM_READONLY'])],
  ['sub-none', op('o4', [])],
]);

const DTO = {
  month: '2026-05',
  collectedAt: '2026-05-31T00:00:00.000Z',
} as unknown as KmsTelemetryDto;
const get = vi.fn<(m?: string) => Promise<KmsTelemetryDto | null>>();

const deps: KmsTelemetryDeps = {
  verifier: {
    verifyPlatform: (t) => {
      if (t === 'ghost') return Promise.resolve({ sub: 'sub-ghost' });
      if (!OPERATORS.has(`sub-${t}`)) throw new ProblemError('AUTH_TOKEN_INVALID');
      return Promise.resolve({ sub: `sub-${t}` });
    },
  },
  directory: { bySubject: (s) => Promise.resolve(OPERATORS.get(s) ?? null) },
  telemetry: { get },
};

let app: NestFastifyApplication;
const call = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: `/api/v1/platform/kms/telemetry${url}`, headers });
const as = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  app = await buildControllerApp(
    [KmsTelemetryController],
    [{ provide: KMS_TELEMETRY_DEPS, useValue: deps }],
  );
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  get.mockReset().mockResolvedValue(DTO);
});

describe('GET /api/v1/platform/kms/telemetry (API-066)', () => {
  it('401 envelope with no token, invalid token, or unknown operator', async () => {
    const none = await call('');
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ code: 'AUTH_TOKEN_MISSING' });
    expect((await call('', as('nope'))).statusCode).toBe(401);
    const ghost = await call('', as('ghost'));
    expect(ghost.statusCode).toBe(401); // directory miss: AUTH_TOKEN_INVALID, same as PlatformController
    expect(ghost.json()).toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ['super', 200],
    ['sre', 200],
    ['ro', 200],
    ['none', 403],
  ])('every operator role may read: %s -> %i', async (who, status) => {
    const r = await call('', as(who));
    expect(r.statusCode).toBe(status);
    if (status === 403) {
      expect(r.json()).toMatchObject({ code: 'AUTHZ_FORBIDDEN' });
      expect(get).not.toHaveBeenCalled();
    }
  });

  it('returns the DTO and defaults the month to undefined (service picks current UTC month)', async () => {
    const r = await call('', as('ro'));
    expect(r.json()).toEqual(DTO);
    expect(get).toHaveBeenCalledWith(undefined);
  });

  it('passes a valid month through', async () => {
    await call('?month=2026-05', as('sre'));
    expect(get).toHaveBeenCalledWith('2026-05');
  });

  it.each(['2026-13', '2026-00', '2026-5', '26-05', '2026-05-01', 'May', ''])(
    'bad month %j -> 422 VALIDATION_FAILED',
    async (m) => {
      const r = await call(`?month=${encodeURIComponent(m)}`, as('sre'));
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(get).not.toHaveBeenCalled();
    },
  );

  it('404 NOT_FOUND_RESOURCE for a month without a snapshot', async () => {
    get.mockResolvedValue(null);
    const r = await call('?month=2020-01', as('sre'));
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({ code: 'NOT_FOUND_RESOURCE' });
  });
});

// Platform-operator API configuration (R0 LLD §7.1 API-056..060, 069; CONF-IMPL-R0-17/18): the eight
// PLATFORM variables are all-or-nothing. None => the routes are not served; a partial set refuses to
// start; a complete set yields settings. Errors name variables, never values.
import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, platformSettings } from '../src/config.js';

const SECRET = 'zz-s3cr3t-value-9f8e7d';
const BASE = { DATABASE_URL: 'postgres://ems:base-pw@db.internal:5432/ems' };

const FULL: Record<string, string> = {
  PLATFORM_OIDC_ISSUER: 'https://idp.example.test/realms/platform',
  PLATFORM_OIDC_AUDIENCE: 'ems-platform-api',
  PLATFORM_OIDC_JWKS_URL: 'https://idp.example.test/realms/platform/jwks',
  PLATFORM_RO_DATABASE_URL: `postgres://platform_ro:${SECRET}@db.internal:5432/ems`,
  CONTROL_RW_DATABASE_URL: `postgres://control_rw:${SECRET}@db.internal:5432/ems`,
  REDIS_QUEUE_URL: `redis://:${SECRET}@redis.internal:6379/0`,
  REDIS_CONTROL_URL: `redis://:${SECRET}@redis.internal:6379/1`,
  JOB_ENVELOPE_KEYRING_JSON: JSON.stringify({ active: 'k1', keys: { k1: SECRET } }),
};
const NAMES = Object.keys(FULL);

const without = (...omit: string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(FULL).filter(([k]) => !omit.includes(k)));

function messageOf(env: Record<string, string>): string {
  try {
    loadConfig(env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as Error).message;
  }
  throw new Error('expected loadConfig to throw');
}

describe('platformSettings: all-or-nothing platform-operator API configuration', () => {
  it('none of the 8 PLATFORM variables set => config OK and settings undefined', () => {
    expect(NAMES).toHaveLength(8);
    expect(platformSettings(loadConfig(BASE))).toBeUndefined();
  });

  it('all 8 set => settings (defaults for env/region, optional KMS endpoint)', () => {
    const s = platformSettings(loadConfig({ ...BASE, ...FULL }));
    expect(s).toEqual({
      emsEnv: 'local',
      issuer: FULL['PLATFORM_OIDC_ISSUER'],
      audience: FULL['PLATFORM_OIDC_AUDIENCE'],
      jwksUrl: FULL['PLATFORM_OIDC_JWKS_URL'],
      platformRoDatabaseUrl: FULL['PLATFORM_RO_DATABASE_URL'],
      controlRwDatabaseUrl: FULL['CONTROL_RW_DATABASE_URL'],
      redisQueueUrl: FULL['REDIS_QUEUE_URL'],
      redisControlUrl: FULL['REDIS_CONTROL_URL'],
      envelopeKeyringJson: FULL['JOB_ENVELOPE_KEYRING_JSON'],
      kmsRegion: 'ap-south-1',
      // KMS telemetry (API-066) optional settings default to "no quota / no prices".
      kmsKeyQuota: null,
      kmsPrice: {},
    });
    expect(s).not.toHaveProperty('kmsEndpoint');
  });

  it('carries EMS_ENV, KMS_REGION and KMS_ENDPOINT through', () => {
    const s = platformSettings(
      loadConfig({
        ...BASE,
        ...FULL,
        EMS_ENV: 'staging',
        KMS_REGION: 'ap-south-2',
        KMS_ENDPOINT: 'http://localstack:4566',
      }),
    );
    expect(s).toMatchObject({
      emsEnv: 'staging',
      kmsRegion: 'ap-south-2',
      kmsEndpoint: 'http://localstack:4566',
    });
  });

  it.each(NAMES)('only %s missing => ConfigError naming exactly it, no values echoed', (name) => {
    const message = messageOf({ ...BASE, ...without(name) });
    expect(message).toContain(name);
    for (const other of NAMES.filter((n) => n !== name)) expect(message).not.toContain(other);
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain('base-pw');
  });

  it.each(NAMES)('only %s set => ConfigError naming the other 7, never the value', (name) => {
    const message = messageOf({ ...BASE, [name]: FULL[name]! });
    for (const other of NAMES.filter((n) => n !== name)) expect(message).toContain(other);
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain('idp.example.test');
    expect(message).not.toContain('ems-platform-api');
  });

  it('names several missing variables at once and still echoes nothing secret', () => {
    const message = messageOf({
      ...BASE,
      CONTROL_RW_DATABASE_URL: FULL['CONTROL_RW_DATABASE_URL']!,
      JOB_ENVELOPE_KEYRING_JSON: FULL['JOB_ENVELOPE_KEYRING_JSON']!,
    });
    for (const n of NAMES.filter(
      (x) => x !== 'CONTROL_RW_DATABASE_URL' && x !== 'JOB_ENVELOPE_KEYRING_JSON',
    ))
      expect(message).toContain(n);
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain('control_rw');
  });

  it('an invalid (not missing) credentialed URL is rejected without echoing its value', () => {
    const message = messageOf({
      ...BASE,
      ...FULL,
      CONTROL_RW_DATABASE_URL: `mysql://control_rw:${SECRET}@db/x`,
      REDIS_QUEUE_URL: `http://:${SECRET}@redis/0`,
    });
    expect(message).toMatch(/CONTROL_RW_DATABASE_URL/);
    expect(message).toMatch(/REDIS_QUEUE_URL/);
    expect(message).not.toContain(SECRET);
  });
});

describe('PLATFORM_OIDC_JWKS_URL transport policy', () => {
  const withJwks = (url: string) => ({ ...BASE, ...FULL, PLATFORM_OIDC_JWKS_URL: url });

  it.each([
    'https://idp.example.test/jwks',
    'https://idp.example.test:8443/realms/x/protocol/openid-connect/certs',
    'http://localhost:8080/jwks',
    'http://127.0.0.1:8080/jwks',
    'http://[::1]:8080/jwks',
  ])('accepts %s', (url) => {
    expect(platformSettings(loadConfig(withJwks(url)))?.jwksUrl).toBe(url);
  });

  it.each([
    'http://idp.example.test/jwks',
    'http://10.0.0.5/jwks',
    'http://localhost.evil.example/jwks',
    'http://127.0.0.1.evil.example/jwks',
    'http://user@localhost.evil.example/jwks',
    'ftp://idp.example.test/jwks',
    'file:///etc/passwd',
    'not a url',
  ])('rejects %s, naming the variable and not the value', (url) => {
    const message = messageOf(withJwks(url));
    expect(message).toContain('PLATFORM_OIDC_JWKS_URL');
    expect(message).not.toContain(url);
  });
});

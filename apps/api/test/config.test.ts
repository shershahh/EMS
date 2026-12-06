import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config.js';

const SECRET_URL = 'postgres://ems:s3cr3t-pw@db.internal:5432/ems';

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig({ DATABASE_URL: SECRET_URL })).toMatchObject({
      EMS_ENV: 'local',
      HOST: '127.0.0.1',
      PORT: 3000,
      LOG_LEVEL: 'info',
      READINESS_TIMEOUT_MS: 2000,
    });
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('names the invalid variable but never echoes values', () => {
    let message = '';
    try {
      loadConfig({ DATABASE_URL: 'mysql://ems:s3cr3t-pw@x/y', PORT: 'not-a-port' });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).toMatch(/PORT/);
    expect(message).not.toContain('s3cr3t-pw');
  });

  it('accepts an http(s) OTLP endpoint only', () => {
    expect(
      loadConfig({ DATABASE_URL: SECRET_URL, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318' })
        .OTEL_EXPORTER_OTLP_ENDPOINT,
    ).toBe('http://127.0.0.1:4318');
    expect(() =>
      loadConfig({ DATABASE_URL: SECRET_URL, OTEL_EXPORTER_OTLP_ENDPOINT: 'file:///etc/passwd' }),
    ).toThrow(ConfigError);
  });
});

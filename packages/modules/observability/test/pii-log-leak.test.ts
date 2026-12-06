// LLD-R0-TEST-055 (R0 LLD §15.1, §14.1; [BP] §1.9): known PII patterns are injected through every
// logging entry point and none reach the sink. Runs in the CI unit suite and fails the build on a leak.
import { describe, expect, it } from 'vitest';

import { createLogger, maskingDestination, redactString, type Logger } from '../src/index.js';
import { PII_SAMPLES, SECRET_VALUE, leakedValues } from './pii-corpus.js';

function capture(): { logger: Logger; lines: string[] } {
  const lines: string[] = [];
  const logger = createLogger({
    service: 'test',
    env: 'test',
    level: 'trace',
    destination: { write: (line: string) => void lines.push(line) },
  });
  return { logger, lines };
}

const samples = Object.entries(PII_SAMPLES);

describe('LLD-R0-TEST-055 PII log-leak', () => {
  it.each(samples)('masks %s in the message', (_name, value) => {
    const { logger, lines } = capture();
    logger.info(`user said ${value} today`);
    logger.warn(`line one\n${value}\ttabbed "${value}"`);
    logger.info('format arg %s', value);
    expect(lines).toHaveLength(3);
    expect(leakedValues(lines.join(''))).toEqual([]);
  });

  it.each(samples)('masks %s in fields, nested objects and arrays', (_name, value) => {
    const { logger, lines } = capture();
    logger.info({ note: value, nested: { deeper: [value, { v: value }] } }, 'fields');
    expect(leakedValues(lines.join(''))).toEqual([]);
  });

  it.each(samples)('masks %s in error messages and stacks', (_name, value) => {
    const { logger, lines } = capture();
    const error = new Error(`lookup failed for ${value}`);
    logger.error(error);
    logger.error({ err: error, code: 'EMS_TEST' }, 'wrapped');
    logger.error(new Error('outer', { cause: value }));
    expect(lines).toHaveLength(3);
    const out = lines.join('');
    expect(leakedValues(out)).toEqual([]);
    expect(out).toContain('lookup failed for [REDACTED:');
  });

  it('keeps the error class name', () => {
    const { logger, lines } = capture();
    logger.error({ err: new TypeError('bad input') }, 'typed');
    logger.error(new RangeError('out of range'));
    const records = lines.map((l) => JSON.parse(l) as { err: { type: string } });
    expect(records.map((r) => r.err.type)).toEqual(['TypeError', 'RangeError']);
  });

  it.each(samples)('masks %s in child-logger bindings', (_name, value) => {
    const { logger, lines } = capture();
    logger.child({ who: value }).info('from child');
    expect(leakedValues(lines.join(''))).toEqual([]);
  });

  it('replaces values under sensitive keys even when they match no pattern', () => {
    const { logger, lines } = capture();
    logger.info({ password: SECRET_VALUE, headers: { authorization: SECRET_VALUE } }, 'login');
    logger.child({ token: SECRET_VALUE }).info('child');
    expect(leakedValues(lines.join(''))).toEqual([]);
    expect(lines.join('')).toContain('[REDACTED]');
  });

  it('leaves no pattern-shaped text in any sink line (output is a fixed point of the masker)', () => {
    const { logger, lines } = capture();
    const everything = Object.values(PII_SAMPLES).join(' | ');
    logger.info({ everything, list: Object.values(PII_SAMPLES) }, everything);
    logger.error(new Error(everything));
    for (const line of lines) expect(redactString(line)).toBe(line);
  });

  it('pattern-masks a sink line that is not JSON', () => {
    const lines: string[] = [];
    const sink = maskingDestination({ write: (line: string) => void lines.push(line) });
    sink.write(`plain text ${PII_SAMPLES.aadhaarBare} ${PII_SAMPLES.email}\n`);
    expect(leakedValues(lines.join(''))).toEqual([]);
  });

  it('emits the R0 LLD §14.1 record shape and keeps identifiers intact', () => {
    const { logger, lines } = capture();
    logger.info({ code: 'EMS_OK' }, 'shape');
    const record = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({ level: 'info', msg: 'shape', service: 'test', env: 'test' });
    expect(record['code']).toBe('EMS_OK');
    expect(typeof record['ts']).toBe('string');
    expect(Number.isNaN(Date.parse(String(record['ts'])))).toBe(false);
  });
});

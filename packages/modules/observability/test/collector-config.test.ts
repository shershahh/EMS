// Structural guard for the local collector configuration (infra/otel/collector.local.yaml, S00-C10).
// The real collector also validated it (`otelcol validate`, exit 0); this test keeps the properties
// that matter from regressing without Docker: loopback by default, every pipeline wired to defined
// components, memory limiter first, and no exporter that ships telemetry off the machine (the backend
// is vendor-gated, OPEN-R0-03, and must keep telemetry in India).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const path = fileURLToPath(new URL('../../../../infra/otel/collector.local.yaml', import.meta.url));
const text = readFileSync(path, 'utf8');

interface Pipeline {
  receivers: string[];
  processors: string[];
  exporters: string[];
}
interface CollectorConfig {
  receivers: Record<string, { protocols: Record<string, { endpoint: string }> }>;
  processors: Record<string, unknown>;
  exporters: Record<string, unknown>;
  service: { pipelines: Record<string, Pipeline> };
}
const config = parse(text) as CollectorConfig;

describe('infra/otel/collector.local.yaml', () => {
  it('has trace, metric and log pipelines', () => {
    expect(Object.keys(config.service.pipelines).sort()).toEqual(['logs', 'metrics', 'traces']);
  });

  it('references only defined components, memory_limiter first', () => {
    for (const pipeline of Object.values(config.service.pipelines)) {
      for (const r of pipeline.receivers) expect(config.receivers).toHaveProperty(r);
      for (const p of pipeline.processors) expect(config.processors).toHaveProperty(p);
      for (const e of pipeline.exporters) expect(config.exporters).toHaveProperty(e);
      expect(pipeline.processors[0]).toBe('memory_limiter');
    }
  });

  it('binds receivers to loopback unless explicitly overridden', () => {
    for (const receiver of Object.values(config.receivers)) {
      for (const { endpoint } of Object.values(receiver.protocols)) {
        expect(endpoint).toMatch(/^\$\{env:OTELCOL_BIND:-127\.0\.0\.1\}:\d+$/);
      }
    }
  });

  it('exports nowhere off the machine until the backend vendor is decided (OPEN-R0-03)', () => {
    expect(Object.keys(config.exporters)).toEqual(['debug']);
  });

  it('documents a digest-pinned collector image', () => {
    expect(text).toMatch(/otel\/opentelemetry-collector:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}/);
  });
});

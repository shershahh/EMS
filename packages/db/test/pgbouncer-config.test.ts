// LLD-R0-ADR-003 item 6 guard: the frozen PgBouncer settings of the selected Mode A
// (infra/pgbouncer/pgbouncer.ini) match what the S00-C9 spike verified. A change here is an ADR-003
// change (Architecture Owner), not a tuning edit.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const path = fileURLToPath(new URL('../../../infra/pgbouncer/pgbouncer.ini', import.meta.url));

/** Minimal INI reader: `[section]` headers and `key = value` lines; `;` starts a comment line. */
function readIni(text: string): Record<string, Record<string, string>> {
  const sections: Record<string, Record<string, string>> = {};
  let current: Record<string, string> | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith(';')) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header?.[1] !== undefined) {
      current = sections[header[1]] = {};
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0 || current === undefined) throw new Error(`unparseable line: ${line}`);
    current[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return sections;
}

const ini = readIni(readFileSync(path, 'utf8'));
const bouncer = ini['pgbouncer'] ?? {};

describe('ADR-003 Mode A frozen PgBouncer configuration', () => {
  it('uses transaction pooling with protocol-level prepared statements disabled (Mode A)', () => {
    expect(bouncer['pool_mode']).toBe('transaction');
    expect(bouncer['max_prepared_statements']).toBe('0');
  });

  it('keeps the remaining spike-verified frozen settings', () => {
    expect(bouncer['server_reset_query']).toBe('');
    expect(bouncer['ignore_startup_parameters']).toBe('extra_float_digits,options');
    expect(bouncer['auth_type']).toBe('scram-sha-256');
  });

  it('carries no database target or credential (deployment-owned, S02)', () => {
    expect(ini['databases']).toEqual({});
    expect(readFileSync(path, 'utf8')).not.toMatch(/password\s*=/i);
  });
});

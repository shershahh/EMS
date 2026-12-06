// Database reachability for LLD-R0-API-054. A dedicated one-connection pool, separate from any
// request-path database access: the probe must not compete with, or be starved by, tenant work.
// It runs `SELECT 1` only — no tenant context, no table access.
import pg from 'pg';

import { runOutsideRequestContext, type Logger } from '@ems/observability';

import type { ReadinessCheck } from './readiness.js';

export class PostgresReadinessCheck implements ReadinessCheck {
  readonly name = 'db';
  private readonly pool: pg.Pool;

  constructor(connectionString: string, timeoutMs: number, logger: Logger) {
    this.pool = new pg.Pool({
      connectionString,
      max: 1,
      connectionTimeoutMillis: timeoutMs,
      idleTimeoutMillis: 30_000,
      query_timeout: timeoutMs,
      application_name: 'ems-api-readiness',
      allowExitOnIdle: true,
    });
    // An idle client can error when the server goes away; without a listener that would crash the
    // process. The next probe reports the outage. The event fires in the async context of whichever
    // request opened the connection, so it is logged outside any request.
    this.pool.on('error', (err) => {
      runOutsideRequestContext(() =>
        logger.warn({ dependency: this.name, err }, 'readiness pool client error'),
      );
    });
  }

  async check(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

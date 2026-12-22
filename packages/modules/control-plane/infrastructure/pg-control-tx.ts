// `control_rw` transaction runner (R0 LLD §8 "control tx"): BEGIN … COMMIT on one pooled connection with
// bounded lock/statement timeouts, then the post-commit hooks. A hook failure never fails the commit.
import type { Pool } from 'pg';

import type { ControlTx, ControlTxRunner } from '../ports/index.js';

export interface PgControlTxOptions {
  /** `SET LOCAL lock_timeout` (ms). Default 3 000 (§6.4 migration runner uses the same bound). */
  readonly lockTimeoutMs?: number;
  /** `SET LOCAL statement_timeout` (ms). Default 5 000 (§5.4.1 TenantTx bound). */
  readonly statementTimeoutMs?: number;
  readonly onHookError?: (error: unknown) => void;
}

export function pgControlTx(pool: Pool, options: PgControlTxOptions = {}): ControlTxRunner {
  const lock = Math.trunc(options.lockTimeoutMs ?? 3_000);
  const stmt = Math.trunc(options.statementTimeoutMs ?? 5_000);
  return async <T>(fn: (tx: ControlTx) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    const hooks: (() => void | Promise<void>)[] = [];
    let result: T;
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL lock_timeout = ${String(lock)}`);
      await client.query(`SET LOCAL statement_timeout = ${String(stmt)}`);
      const tx: ControlTx = {
        query: <R>(sql: string, params?: unknown[]) =>
          client.query(sql, params) as unknown as PromiseLike<{ rows: R[] }>,
        afterCommit: (hook) => void hooks.push(hook),
      };
      result = await fn(tx);
      await client.query('COMMIT');
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* the connection is broken; release(err) below discards it */
      }
      client.release(e instanceof Error ? e : new Error(String(e)));
      throw e;
    }
    client.release();
    for (const hook of hooks) {
      try {
        await hook();
      } catch (e) {
        options.onHookError?.(e);
      }
    }
    return result;
  };
}

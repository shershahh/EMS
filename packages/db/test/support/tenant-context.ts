// Test-only tenant-context harness (S00-C6). NOT the production TenantTx.
//
// The production `tenantTx` is an S01 deliverable (R0 LLD §17 row S01; §5.4.1 LLD-R0-DOM-001): it runs on
// Prisma and its pooling mode waits on the ADR-003 spike. This harness drives the same frozen database
// contract with the `pg` test driver so S00-C6 can prove what TenantTx relies on:
//   - the tenant id is validated before it is bound (§5.4.1 `assertUuid`);
//   - it is bound as a parameter, never interpolated;
//   - `set_config('app.current_tenant', <id>, true)` is TRANSACTION-local (§5.4.1, §6.3 step 2), so the
//     context ends with the transaction and a pooled connection cannot carry it to the next borrower.
// [LLD-DECISION] Canonical UUID text is accepted (any version); UUIDv7 generation is S01 (`packages/kernel/uuidv7`).
import type pg from 'pg';

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rejects anything that is not a canonical UUID before it can reach the database. */
export function assertTenantId(tenantId: string): void {
  if (!CANONICAL_UUID.test(tenantId)) {
    throw new TypeError('tenant id must be a canonical UUID');
  }
}

/**
 * Runs `fn` inside one transaction on one pooled connection with `app.current_tenant` set
 * transaction-locally. Commits on success, rolls back on any error, and destroys the connection
 * instead of returning it to the pool if the rollback itself fails.
 */
export async function withTenantContext<T>(
  pool: pg.Pool,
  tenantId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  assertTenantId(tenantId);
  const client = await pool.connect();
  let unusable: Error | undefined;
  try {
    await client.query('BEGIN');
    try {
      await client.query("SELECT set_config('app.current_tenant', $1, true)", [tenantId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        unusable =
          rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
      });
      throw error;
    }
  } finally {
    client.release(unusable);
  }
}

// Production TenantTx composition (R0 LLD §5.4.1, ADR-003 Mode A): Prisma 7 over @prisma/adapter-pg, no
// `statementNameGenerator`, schema `app`, behind PgBouncer transaction pooling. Raw SQL only (no models).
import { createTenantTx, type TenantTx } from '@ems/kernel';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

import { PrismaClient } from '../generated/prisma/client.js';

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];
/** The transaction client every module's raw-SQL code receives (`$queryRaw`, `$executeRaw`, `afterCommit`). */
export type AppTenantTx = TenantTx<Tx>;

export interface PrismaTenantTxOptions {
  /** `app_rw` connection string, through PgBouncer in deployments. */
  readonly connectionString: string;
  /** Pool size (default 10). */
  readonly poolMax?: number;
  readonly onAfterCommitError?: (error: unknown) => void;
}

export interface PrismaTenantTxHandle {
  readonly tenantTx: AppTenantTx;
  close(): Promise<void>;
}

export function createPrismaTenantTx(opts: PrismaTenantTxOptions): PrismaTenantTxHandle {
  const pool = new pg.Pool({
    connectionString: opts.connectionString,
    max: opts.poolMax ?? 10,
    connectionTimeoutMillis: 30_000,
  });
  // An idle-client error must not crash the process; the next acquire reconnects.
  pool.on('error', () => undefined);
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: 'app' }) });
  const tenantTx = createTenantTx<Tx>({
    primary: prisma,
    ...(opts.onAfterCommitError ? { onAfterCommitError: opts.onAfterCommitError } : {}),
  });
  return {
    tenantTx,
    async close() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}

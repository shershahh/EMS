// Ephemeral PostgreSQL for integration tests (S00-C5).
// R0 LLD §15.1 [LLD-DECISION]: integration tests run on Testcontainers PostgreSQL 16.
// The image is pinned to an exact minor so every run (local and CI) uses the same server.
// Credentials are the Testcontainers module's throwaway defaults; the container is
// created per test run and removed on stop, so nothing here is a real secret.
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

export const POSTGRES_IMAGE = 'postgres:16.16-alpine';

// First run on a fresh machine includes the image pull.
const STARTUP_TIMEOUT_MS = 120_000;

/**
 * Starts a PostgreSQL container on a random host port and resolves once the server is ready
 * (the module waits for its `pg_isready` health check and the listening port).
 * Callers must `stop()` it; Testcontainers' Ryuk reaper removes it if the process dies first.
 */
export function startPostgres(): Promise<StartedPostgreSqlContainer> {
  return new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(STARTUP_TIMEOUT_MS).start();
}

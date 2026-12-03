// Test-only tenant-isolation fixture (S00-C6). Applied to a throwaway Testcontainers database only.
// It is NOT a migration: canonical migrations (`packages/db/migrations`, 0001/0002) are S01 (R0 LLD §6.4, §17).
//
// What is copied verbatim from the frozen contract (R0 LLD §6.2.1 LLD-R0-DB-000, §6.2 conventions; FC-R0-v1.0):
//   - roles `migrator` (table owner) and `app_rw` (NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE);
//   - schema `app` owned by `migrator`, no PUBLIC access, USAGE to `app_rw`;
//   - helper `app.current_tenant()` (unset or '' => NULL => no rows);
//   - ENABLE + FORCE ROW LEVEL SECURITY and the `tenant_isolation` policy template;
//   - PK `(tenant_id, id)` and composite FK `(tenant_id, x_id) REFERENCES … (tenant_id, id)`.
// [LLD-DECISION] Test-only tables `app.c6_probe` / `app.c6_probe_child` stand in for business tables so no
// S01 entity is created. `app_rw` gets a random per-run password; no other role can log in.
import { randomUUID } from 'node:crypto';

import type pg from 'pg';

export const APP_ROLE = 'app_rw';
export const OWNER_ROLE = 'migrator';
export const PROBE_TABLES = ['c6_probe', 'c6_probe_child'] as const;

/** The policy expression the R0 template requires (also what Gate 1 checks, LLD §6.2.1, F-11). */
export const POLICY_EXPRESSION = '(tenant_id = app.current_tenant())';
/** Body of `app.current_tenant()`, the Blueprint §1.1 expression (DB_CONTRACTS CONF-R0-01). */
export const CURRENT_TENANT_BODY =
  "SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid";

const fixtureSql = (appRolePasswordLiteral: string): string => `
CREATE ROLE ${OWNER_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${appRolePasswordLiteral};

CREATE SCHEMA app AUTHORIZATION ${OWNER_ROLE};
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO ${APP_ROLE};

SET ROLE ${OWNER_ROLE};

CREATE FUNCTION app.current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ ${CURRENT_TENANT_BODY} $$;

CREATE TABLE app.c6_probe (
  tenant_id uuid NOT NULL,
  id        uuid NOT NULL,
  payload   text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
ALTER TABLE app.c6_probe ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.c6_probe FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.c6_probe
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());

CREATE TABLE app.c6_probe_child (
  tenant_id uuid NOT NULL,
  id        uuid NOT NULL,
  probe_id  uuid NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, probe_id) REFERENCES app.c6_probe (tenant_id, id)
);
ALTER TABLE app.c6_probe_child ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.c6_probe_child FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.c6_probe_child
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());

GRANT SELECT, INSERT, UPDATE, DELETE ON app.c6_probe, app.c6_probe_child TO ${APP_ROLE};

RESET ROLE;
`;

/**
 * Creates the fixture through a superuser (container admin) connection and returns the
 * throwaway password of `app_rw`, the role every isolation test connects as.
 */
export async function applyTenantIsolationFixture(admin: pg.Client): Promise<string> {
  const password = randomUUID();
  await admin.query(fixtureSql(admin.escapeLiteral(password)));
  return password;
}

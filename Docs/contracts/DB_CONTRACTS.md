# EMS — Database Contracts

R0 DDL designed: `Docs/master/EMS_LLD_R0_v1.0.md` §6.2 (+ P3-PATCH-01 in §18.2). PostgreSQL DDL is canonical; Prisma is a mapping only. Part of FC-R0-v1.0 (FROZEN, approved 2026-12-01).

## Blueprint-mandated database rules [BP-CONSTRAINT] §1.1 pp14-15 unless noted

- Every tenant table: `tenant_id uuid NOT NULL` in the PK and as the leading column of every composite index (CONF-R0-03).
- `ENABLE` + `FORCE ROW LEVEL SECURITY`; policy `tenant_isolation` `USING/WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid)` (CONF-R0-01).
- Composite FKs `(tenant_id, parent_id) REFERENCES parent (tenant_id, id)`; PKs UUIDv7.
- Roles: `migrator`, `app_rw` (NOBYPASSRLS, NOSUPERUSER, no CREATE), `platform_ro`, `analytics_ro`.
- `statement_timeout` 15 s, `lock_timeout` 3 s per role; **TenantTx ≤ 5 s with no exception profile**. Payroll calculation runs outside any transaction; the Blueprint's 60 s payroll `statement_timeout` is a statement-ceiling backstop only, never a transaction budget (CONF-R0-05, ERRATA-R0-01).
- No role has `BYPASSRLS`. `control` schema tables are an explicit allowlist read through `platform_ro` / control-plane role, with no `app_rw` grants (CONF-R0-04).
- Migrations run as `migrator` over a direct (non-PgBouncer) connection; the pooled prepared-statement mode is fixed by the R0 spike ADR (CONF-R0-14).
- Partitioned tables: uniqueness designed per table family (partition key in the unique key, or a non-partitioned dedupe/registry table in the same transaction) (CONF-R0-13).
- Ledger tables: `REVOKE UPDATE, DELETE, TRUNCATE` from `app_rw` + mutation-rejecting trigger (§1.4 p16).
- Money `NUMERIC(15,4)` line, `NUMERIC(20,4)` aggregate; leave balance `NUMERIC(10,4)` (§1.3 p16, CONF-R0-02).
- `custom_fields jsonb NOT NULL DEFAULT '{}'` with `CHECK (octet_length(custom_fields::text) <= 8192)` + `schema_version int` on core tables (§3.3 p24).
- Monthly partitioning for audit, ledgers, punches (§11.6 p47, CONF-R0-13).
- Data dictionary: every column classified (class, PII flag, retention); CI fails on unclassified column (§11.6 p47).
- Expand/contract migrations, backward compatible with previous app version, run as `migrator` (§11.6 p46).

## Blueprint-named tables (signatures only — inputs for LLD)

| Table | Signature per Blueprint | Source | Release |
|---|---|---|---|
| `control.tenants` | `status` is source of truth | §2.3 p21 | R0 |
| `control.tenant_routing` | `(tenant_id, db_cluster, schema, cell, storage_config_id)` | §1.1 p15 | R0 |
| `capability_matrix` | `(state, capability, mode)` | §2.2 p21 | R0 |
| `outbox_events` | see EVENT_CONTRACTS.md | §1.2 p15 | R0 |
| `inbox_events` | `(consumer_name, event_id)` unique | §1.2 p16 | R0 |
| `audit_events` | `(tenant_id, seq, actor, action, resource, before_hash, after_hash, prev_hash, hash, at)` | §1.4 p16 | R0 |
| `storage_objects` | `(tenant_id, id, class, provider_id, key, sha256, size, content_type, scan_status, encryption{kek_ref, dek_wrapped, iv}, legal_hold, created_by, created_at)` | §3.4.3 p25 | R0 |
| `tenant_storage_configs` | `(tenant_id, residency_mode, primary_provider, fallback_provider, endpoint, bucket_map jsonb, credentials_ref, migration_state, active_since, legal_hold_default)` | §3.4.8 p26 | R0 (single provider, CONF-R0-08) / R2b |
| `person_pii` | encrypted identifiers | §1.4 p17 | R0 contract / R1 |
| `retention_policies` | `(record_type, class, retention_basis, retention_period, legal_basis_ref, reviewed_by, reviewed_at)` | §9.1 p41 | R0 |
| `custom_field_definitions` | `(tenant_id, entity, key, type, version, pii_class, reportable, required, validation)` | §3.3 p24 | R0 registry |
| `custom_field_values` | `(tenant_id, entity, entity_id, field_id, v_text, v_num numeric, v_date)` | §3.3 p24 | R1 |
| `inbox_items` | `(tenant_id, assignee_id, kind, ref_type, ref_id, state, due_at, created_at, summary)` | §6.3 p32 | R1 |
| `import_jobs` | `(tenant_id, id, kind, status, source_file, dry_run, summary, errors)` | §6.6 p33 | R1 |
| `attendance_punches` | full column table §6.2 | §6.2 pp31-32 | R1 |
| `channel_identities` | `(tenant_id, person_id, channel, external_id, verified_at, status)` | §6.5 p33 | R5 |
| `tenant_usage_ledger` | `(tenant_id, usage_event_id UNIQUE, metric, quantity, occurred_at, source)` | §4.4 p27 | R2b |
| `payroll_runs`, `payroll_input_snapshot`, `payroll_periods`, `arrears_item`, `payout_attempts`, `statutory_rule_set`, `salary_structure_versions`, `payroll_components`, `person_statutory_profile`, `loans`, `loan_schedule`, `payroll_certifications` | §1.5-1.6, §7 | pp17-36 | R2a/R2b |

## Catalogue

| ID | Table | Plane | Owner module | Release | Status |
|---|---|---|---|---|---|
| LLD-R0-DB-000..064 | 65 catalog entries: DB-000 (roles, schemas, extension, functions) + 64 logical tables (19 control, 11 ref, 34 app); 157 physical DDL objects (R0 LLD §6.2.7) | control / ref / app | per R0 LLD §5.1 | R0 | FROZEN (approved 2026-12-01) |

## R1 (APPROVED / FROZEN 2026-12-02 — FC-R1-v1.0)

R1 DDL (LLD-R1-DB-000..082: 56 app, 21 control, 5 ref tables; `ext` schema with PostGIS + btree_gin; R1-P3-PATCH-01/02/04 in §18.2: DB-011 code regex, DB-034 nullable `requester_user_id`, DB-008 reviewer CHECK + FK, DB-045 `requested_by_user_id`, DB-048/051 `requested_by` FKs) designed in `Docs/master/EMS_LLD_R1_v1.0.md` §6.2; snapshot FC-R1-v1.0 FROZEN 2026-12-02 (§20; was FROZEN-PENDING-APPROVAL). No R0 contract changed (TEST-080).

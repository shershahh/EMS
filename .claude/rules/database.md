---
paths:
  - 'packages/db/**'
---

# Database rules

- Migrations are numbered `NNNN_name.sql` + `NNNN_name.down.sql` pairs. A committed migration is immutable (the guard hook blocks edits); change = new migration. Schema must match active-release LLD §6.2 / `Docs/contracts/DB_CONTRACTS.md`; changes to frozen tables need the ADR process.
- Tenant tables: RLS with the tenant context; control/ref/app plane separation as in the LLD. Respect `gate1-control-allowlist.json`.
- Never run destructive DB/migration operations (reset, drop, truncate, `db push --force`) against data of unclear ownership; integration tests use Testcontainers only.
- Verify with `pnpm --filter @ems/db test:integration` (needs Docker).

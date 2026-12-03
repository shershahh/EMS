# EMS — Enterprise Employee Management System

Multi-tenant EMS monorepo. **Canonical architecture, contracts and decisions live in [`Docs/`](Docs/)** (Blueprint, R0/R1 LLDs, frozen contracts, ADRs). This README only describes the repository.

## Status

| Item               | State                                              |
| ------------------ | -------------------------------------------------- |
| Current checkpoint | `CKPT-R0-S00-C4` — CI foundation                   |
| Next checkpoint    | `S00-C5` — Test foundation                         |
| Business features  | none (R0 S01–S13 and R1 not started)               |
| Lint / format      | ESLint + Prettier (S00-C3)                         |
| CI                 | GitHub Actions `.github/workflows/ci.yml` (S00-C4) |
| Tests              | not yet (S00-C5)                                   |

## CI

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`, read-only permissions, with Node
from `.nvmrc` and pnpm from `packageManager`. Gates, in order: `pnpm install --frozen-lockfile`, `pnpm lint`,
`pnpm format:check`, `pnpm typecheck`, `pnpm build`. Any failing gate fails the run. Run the same sequence
locally before pushing.

## Requirements

- Node.js 26 (Active LTS, see `.nvmrc`)
- pnpm 12.25.1 (`packageManager` in `package.json`)

## Workspace

```text
apps/
  web/              @ems/web        React 19 + Vite + TypeScript 5 SPA shell
packages/
  contracts/        @ems/contracts  shared contracts (empty shell)
  db/               @ems/db         SQL-first database package (empty shell)
```

Package boundaries:

- `@ems/web` may depend on `@ems/contracts` only, never on `@ems/db`.
- `@ems/contracts` and `@ems/db` depend on no workspace package.
- No circular dependencies.
- Enforced by ESLint `no-restricted-imports` (`eslint.config.mjs`): no `@ems/db` from web or contracts, no
  importing apps, no deep `@ems/<pkg>/<path>` imports, no relative paths into another workspace.

## Commands

```sh
pnpm install --frozen-lockfile   # install exactly the locked dependency set
pnpm typecheck                   # turbo run typecheck
pnpm build                       # turbo run build
pnpm lint                        # eslint, zero warnings allowed
pnpm format                      # prettier --write (Docs/ is excluded)
pnpm format:check                # prettier --check
pnpm --filter @ems/web dev       # run the web shell locally
```

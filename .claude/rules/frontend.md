---
paths:
  - 'apps/web/**'
---

# Frontend rules (apps/web: Vite + React)

- May depend on `@ems/contracts` and `@ems/ui`; never `@ems/db`, `@ems/api`, or server modules (lint-enforced). React Hooks lint rules apply.
- Request/response shapes come from the API contracts (active-release LLD §7); do not invent endpoints. Money, tenant and permission semantics follow the LLD; UI hiding is never the authorization control.
- `apps/web` is the real console (TanStack Query, Zustand, RHF+Zod, History-API router, `features/*` + `console/*`; decisions D-52..D-58): follow those patterns, add every string to the EN and HI catalogs, keep axe clean. Confirm the slice is in the active release scope per the release execution plan before building UI. Shared primitives live in `packages/ui` (`@ems/ui`); the main session edits that package, not the frontend agent.
- Verify with `pnpm --filter @ems/web typecheck` and `build`, plus `pnpm lint`.

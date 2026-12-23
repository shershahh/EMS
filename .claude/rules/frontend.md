---
paths:
  - 'apps/web/**'
---

# Frontend rules (apps/web: Vite + React)

- May depend on `@ems/contracts` only; never `@ems/db`, `@ems/api`, or server modules (lint-enforced). React Hooks lint rules apply.
- Request/response shapes come from the API contracts (active-release LLD §7); do not invent endpoints. Money, tenant and permission semantics follow the LLD; UI hiding is never the authorization control.
- `apps/web` is currently a stub (`src/main.tsx`): confirm the slice is in the active release scope per `EXECUTION_CHECKPOINT.md` before building UI.
- Verify with `pnpm --filter @ems/web typecheck` and `build`, plus `pnpm lint`.

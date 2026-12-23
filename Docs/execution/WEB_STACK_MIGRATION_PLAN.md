# Web console stack migration plan (closes DEV-R0-WEB-01 / D-49)

Status: P0-P6 DONE locally 2026-12-23 (commits listed below); P7 docs/gates/push in the checkpoint CKPT-R0-WEB-MIGRATION-DONE-1. Source requirement: R0 LLD §12 (lines 2715-2719). Frozen docs are not edited.
Rule: behaviour must not change; every phase is gated by typecheck + lint + unit + the Playwright E2E suite (P0) against the
real local stack, and the E2E suite is the acceptance oracle (the specs use roles/labels, not CSS classes or implementation).

| Phase | Change | Gate |
|---|---|---|
| P0 | Safety net: Playwright E2E (`apps/web/e2e`, `@playwright/test`, `@axe-core/playwright`) covering every console flow in EN and HI, plus axe (WCAG 2.2 AA). Written and run green BEFORE any migration. Closes TEST-070/071 locally. | E2E green on the current build |
| P1 | Server state -> TanStack Query. `useLoad`/`useAction` keep their public API (screens unchanged); query keys `[tenantId, resource, params]`; cache cleared on tenant/session change; mutations invalidate. | E2E green |
| P2 | UI state -> Zustand store (shell, theme, locale); no server data in the store. Adds an explicit theme switch (light/dark/system). | E2E green |
| P3 | Routes -> History API paths `/admin/*` (tenant) and `/console/*` (platform); old `#/t/*`, `#/p/*` hashes redirect. OIDC callback stays on `/` (registered redirect URI in API and dev IdP; changing it needs a restart of processes outside this session) and `/login/callback` is accepted as well. | E2E green |
| P4 | Forms -> React Hook Form + Zod. LLD says schemas come from `packages/contracts`, but R0 contracts only hold event/job schemas (no API DTO schemas), so form schemas live in `apps/web/src/forms` mirroring the server rules (CONF recorded). Server 4xx remain the authority. | E2E green + unit tests of schemas |
| P5 | UI kit -> `packages/ui` (shadcn/ui pattern: Tailwind v4, cva, tailwind-merge) consumed by the screens; existing tokens/dark mode/WCAG fixes preserved. | E2E green + axe 0 violations |
| P6 | Folder layout -> `features/{identity,authz,org,config,workflow,notification,files,audit}` + `console/*` per LLD §12. | E2E green |
| P7 | Docs: decisions, checkpoint, memory; full gates; commit; push; CI check. | all gates |

Challenged decisions: (a) no router library (LLD names none; a 40-line History API router covers the route table) ; (b) Radix is
not pulled in: native `<select>`/checkbox are kept (best a11y, and the E2E suite relies on real selects); (c) a PR per phase is
not possible in this session, so one commit per phase on the same branch gives a revertable history; (d) the dev Vite server is
restarted by Vite itself when `tools/dev/vite.dev.config.mjs` changes (no process is killed).

## Outcome (verified locally, 2026-12-23)
| Phase | Commit | Evidence |
|---|---|---|
| P0 | `e4a31ae` | Playwright suite on the pre-migration code: 28/28 |
| P1 | `2ec19cc` | E2E 28/28 |
| P2 | `48a0a48` | E2E 29/29 (incl. dark-theme axe on every tenant page) |
| P3 | `20ed71b` | E2E 31/31 (new routing spec) |
| P4 batch 1 / 2 | `184466d` / `e4de176` | E2E 31/31; web unit 29/29 (schemas) |
| P5 | `293061a` | E2E 31/31, build CSS contains the utilities |
| P6 | `557d113` | E2E 31/31, typecheck, lint, build |

Deviations from the plan above (honest): P1 keeps `useAction` state-based (D-56); P4 migrated six create/save forms, not "about 20" (GAP-R0-WEB-02); P5 ships Button/Badge/Panel/cn and uses Badge and Panel in screens, Button variants are not yet used; the first E2E runs found test-side defects (rate limits, paged tenant list, accumulated data), all fixed in the specs, and two real defects in my new code (form error inside the label changed the accessible name; helper split across feature files).

Follow-up 2026-12-23 (D-58): the forms and `useAction` deviations above were closed afterwards; see BLOCKERS GAP-R0-WEB-02.

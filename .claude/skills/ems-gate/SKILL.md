---
name: ems-gate
description: Run the EMS verification gates in order and report with evidence classes. Use when asked to verify, run gates, check CI-readiness, or before claiming a task complete. Optional argument - quick (no integration) or full.
argument-hint: '[quick|full]'
allowed-tools: Bash(pnpm *), Bash(git status*), Bash(git diff*), Read, Grep
---

Do not run integration suites of several packages at once on a loaded host (Testcontainers timeouts are an infrastructure class, PERF-R0-01). Confirm each script exists in the root `package.json` first. Run in order, stopping to report on first failure unless told otherwise:

`pnpm format:check` · `pnpm lint` · `pnpm typecheck` · `pnpm build` · `pnpm test:unit` · `pnpm test:ci-policy` · `pnpm test:lint-policy` · `pnpm test:feature-matrix` · `pnpm validate:feature-matrix` · (`full` only) `pnpm test:integration` (needs Docker/Testcontainers) and `pnpm test:alerts` (promtool via Docker; only if `infra/alerts` changed). While iterating, prefer `pnpm --filter <pkg> typecheck|test:unit|test:integration` and run the root gates once at the end.

Report a table: command, exit/outcome, counts. For failures: first error lines, and classify product vs infrastructure (Docker down, host load); re-run a failing integration suite once alone before concluding. Evidence level is "locally verified" at most; never claim CI or external verification. Do not alter tests or config to pass. No git mutations.

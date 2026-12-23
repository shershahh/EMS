---
paths:
  - '**/test/**'
  - '**/*.test.ts'
  - '**/*.test.mjs'
  - 'tools/**'
---

# Testing rules

- Vitest projects `unit` and `integration` (`*.int.test.ts`, Testcontainers). Policy suites under `tools/*` run with `node --test`; each governance lint/CI rule needs a failing and a passing fixture.
- Never weaken, skip, or mock away a test to get green; never loosen CI-policy pins. A red test is reported with its output and classified product vs infrastructure failure.
- Prefer focused runs (`pnpm --filter <pkg> test:unit`) while iterating; run broader gates at integration points. Record exact commands and outcomes.

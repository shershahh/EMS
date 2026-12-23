---
name: ems-decide
description: Challenge a non-trivial design or execution decision before acting, then record the verdict. Use before choosing between approaches, before any plan/slice/migration/API-shape choice the LLD does not dictate, when a spec is silent or conflicting, or when asked to "challenge" or "best decision".
allowed-tools: Read, Grep, Glob, Edit, Bash(git status*), Bash(git diff*), Bash(git log*)
---

Goal: the best decision with evidence, recorded once, never re-litigated (no rework).

1. **Is it already decided?** Search before thinking: the active LLD (section/ID), `FROZEN_CONTRACTS`/ADRs, `Docs/decisions/*`, `Docs/execution/*_EXECUTION_PLAN.md` §9, `BLOCKERS.md`. If decided, cite it and stop. If a frozen spec dictates it, follow it. If the spec is silent or conflicts: do not invent - go to step 5.
2. **State the decision and the facts it rests on**, each fact with `path:line` or LLD section. Mark anything unverified as unverified; verify cheaply first (grep, read, run a command) instead of assuming.
3. **Challenge it**: list at least two real alternatives (include "do nothing/defer") and the strongest objection to your preferred one. Check: tenant isolation/RLS, authz, audit, idempotency, fail-closed, transaction/I-O rules, migration contiguity, cross-release contracts, test evidence available, reversibility, effort vs risk.
4. **Verdict**: pick one; say what would make you revisit it. Reversible and local -> decide and proceed. Irreversible, cross-release, money/PII/security, or touching a frozen contract -> escalate to the owner with the options and your recommendation.
5. **Spec silent/conflicting** -> `/ems-deviation` (CONF entry, `AWAITING-OWNER`); continue unrelated work; never fill the gap by invention.
6. **Record** (append, never a new status file): `Docs/decisions/<REL>-DELEGATED-DECISIONS.md` (create with the same table columns as `R0-DELEGATED-DECISIONS.md`: ID | Decision | Rationale | Rejected alternative; IDs `D-<REL>-NN`, derived decisions flagged DERIVED for owner ratification). Mention it in the next `/ems-checkpoint`.

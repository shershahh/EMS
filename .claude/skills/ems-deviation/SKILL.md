---
name: ems-deviation
description: Record a conflict with a frozen specification (LLD, ADR, frozen contract, Blueprint) instead of editing it. Use when implementation cannot follow, contradicts, or finds a gap/error in a frozen document, or when asked to change one.
allowed-tools: Read, Grep, Glob, Edit, Bash(git diff*), Bash(git log*)
---

Frozen specs are immutable during implementation (a hook denies edits). Never work around that denial.

1. Stop implementing the affected point; do not invent behaviour. Continue unrelated work.
2. Gather evidence: the exact spec text (document, section ID, quoted line) and the conflicting code/test/other document with `path:line`.
3. Append one entry to `Docs/execution/BLOCKERS.md` (existing CONF numbering for the active release): ID, status `AWAITING-OWNER`, evidence, impact (packages, contracts, tests, other releases), options considered, recommended correction as proposed text (do not apply it), and what is blocked.
4. Reflect it in `NEXT_ACTIONS.md` only if it changes the single next action; run `/ems-checkpoint` conventions.
5. Ask the owner for an explicit decision. Only after explicit approval does the owner start a session with `EMS_FROZEN_EDIT_APPROVED=1` for the controlled revision; then record the revision and re-freeze note in `progress.md` and `FROZEN_CONTRACTS.md`'s snapshot history per its rules.

---
name: ems-session-start
description: EMS session-start protocol. Use at the start of an EMS session, after compaction, or when asked for current state/next action - verifies the execution checkpoint against live Git and code before any work.
allowed-tools: Read, Grep, Glob, Bash(git status*), Bash(git log*), Bash(git diff*), Bash(git branch*)
---

Follow CLAUDE.md "Session-start requirements" without repeating broad discovery:

1. `git status --short --branch`, `git log --oneline -5`; note counts of modified/untracked paths. Do not modify any.
2. Read `Docs/execution/EXECUTION_CHECKPOINT.md` §0 and §6, then the top of `NEXT_ACTIONS.md` and `BLOCKERS.md` (open items only).
   2b. If `Docs/execution/*_EXECUTION_PLAN.md` exists for the active release, read its §1 gate status, §8 next action and §9 decisions; do not re-decide what §9 already settled. Check the auto-memory state pointer against the checkpoint; if they disagree, the checkpoint (verified against Git) wins and the pointer is corrected at the next `/ems-checkpoint`.
3. Verify 2-3 load-bearing checkpoint claims against code/Git (e.g. path counts, wiring claims, last gate result); list any stale or contradictory entry.
4. Output: branch/HEAD, uncommitted count, verified vs unverified claims, the single authoritative next action, blockers that gate it. Nothing else; start no implementation.

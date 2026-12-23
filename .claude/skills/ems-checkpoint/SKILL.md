---
name: ems-checkpoint
description: Synchronise the EMS execution records (Docs/execution checkpoint, NEXT_ACTIONS, BLOCKERS, progress) with verified reality. Use proactively after a milestone, decision, failed or passed validation, new blocker, interruption, or before stopping or compaction; also when a hook reports stale state.
allowed-tools: Read, Write, Edit, Bash(git status*), Bash(git diff*), Bash(git log*)
---

Integrate with the existing mechanism; never create another status document. Verified facts only - an unverified claim is written as unverified, never as done.

1. Inspect `git status`, the diff and `git log` since the last checkpoint (committed work counts - a clean tree does not mean current records). Gather exact commands/outcomes from this session; if you cannot point to the command that produced a number, re-run it or write the number as unverified. Never copy counts from an older record. Skip the sync only if nothing meaningful changed (say so in one line).
2. `EXECUTION_CHECKPOINT.md`: update §0 (branch/HEAD, changed-path count, per-item status using implemented / runtime-wired / locally verified / CI verified / externally verified) and §6 (one next executable action). Move superseded text under a labelled history heading; keep history.
3. `NEXT_ACTIONS.md`: put the single AUTHORITATIVE next action first; label the previous one "(Superseded by <ID>)".
4. `BLOCKERS.md`: add new CONF/open decisions and deviations; close resolved ones with evidence. `progress.md`: append one entry with a new ID `CKPT-<release>-<slice>`.
5. Decisions: append any new decision to `Docs/decisions/<REL>-DELEGATED-DECISIONS.md` (see `/ems-decide`); do not leave decisions only in chat or the plan.
6. Auto-memory (`~/.claude/projects/<project>/memory/`): update the existing state-pointer note (do not add a duplicate) with the new checkpoint ID, branch/HEAD fact and open items; add a `feedback`/`reference` note only for durable non-derivable facts; keep `MEMORY.md` to one line each. Facts that the repo already records (code layout, git history) are not memory.
7. Re-read what you wrote: every status word matches the evidence level, every "next" is one executable action, superseded entries are labelled.
8. Never claim release readiness unless the release gate passed. Do not commit. Keep entries short; link evidence instead of pasting logs.

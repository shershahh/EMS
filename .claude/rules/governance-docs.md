---
paths:
  - 'Docs/**'
---

# Docs and execution records

- Read-only: `EMS_Master_Blueprint_v5.1.pdf`. Frozen (hook-denied; only an owner-approved controlled revision lifts it): release LLDs, `Docs/contracts/*`, ADRs. Conflicts go through `/ems-deviation`.
- `Docs/execution/*` is the in-house memory/checkpoint mechanism: `EXECUTION_CHECKPOINT.md` §0/§6 is authoritative; `NEXT_ACTIONS.md` holds one authoritative next action; `progress.md` and `BLOCKERS.md` are append-style history. Label superseded entries, never create competing status files. Use `/ems-checkpoint`.
- Use status words precisely: implemented · runtime-wired · locally verified · CI verified · externally verified.
- New release LLDs are drafted as `Docs/master/EMS_LLD_<REL>_v<N>-DRAFT.md` (not hook-frozen); once independently validated and owner-approved, rename to `_v<N>.md` - from then on it is frozen.

---
paths:
  - 'packages/contracts/**'
  - 'Docs/contracts/**'
---

# Contracts and events

- `packages/contracts` is shared by web and backend: no `@ems/db`, no apps, no infrastructure imports.
- Event names, versions, payloads, envelopes and queue semantics derive from active-release LLD §9 and `Docs/contracts/EVENT_CONTRACTS.md` (see `Docs/execution/S03-C2a_EVENT_CONTRACT_DERIVATION.md`). Do not invent payload fields; ambiguity goes to `BLOCKERS.md`.
- `Docs/contracts/FROZEN_CONTRACTS.md` is frozen: edits need ADR + compatibility analysis + explicit human authorization (the permission layer asks).

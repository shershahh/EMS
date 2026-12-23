---
name: ems-slice
description: Run one release slice (SLC-<REL>-NN) end to end - entry gate, acceptance criteria, challenged plan, delegation to the right ems-* agents, independent verification, records. Use whenever starting or resuming a numbered slice or a bounded multi-file feature; not for one-line fixes.
argument-hint: '<slice id, e.g. SLC-R1-02>'
allowed-tools: Read, Grep, Glob, Edit, Write, Bash, Agent
---

Follow CLAUDE.md. The release plan lives in `Docs/execution/<REL>_EXECUTION_PLAN.md`; the slice row is in the active LLD (§17 Development Execution Plan). Do each step in order; do not skip the evidence.

1. **Entry check (no code yet).** `/ems-session-start` state is fresh. Slice dependencies merged (cite commits). The slice's entry gate and owner inputs (plan §3/§6) are met - if not, stop and report which one, do not proceed on assumption. Branch `r1/slc-NN-<name>` from `origin/main`, never from another slice branch unless the plan says so.
2. **Acceptance criteria.** Delegate DoR to `ems-architect` (read-only) with the slice's LLD sections named (DOM/§5.4, DDL §6.2, API §7, events §9, security §13, tests §15.1). Required output: criteria as TEST-IDs, packages and allowed edges, frozen-contract touchpoints, CONF/gaps. Anything it marks "not specified" becomes a `/ems-deviation` or `/ems-decide` item, not an invention.
3. **Reuse scan (no rework).** Before writing: grep existing ports/adapters/helpers/composition roots for the pattern the slice needs (e.g. how `tenant-compose.ts`, jobs `startLoop`, `EnqueueService`, RLS migrations are done) and reuse them. Record the file paths in the workpack.
4. **Challenge the plan** with `/ems-decide` for every choice the LLD does not dictate (record it).
5. **Workpack** (just-in-time, only this slice): path ownership, per-agent brief, TEST-IDs, owner inputs. Put it in `Docs/execution/` as a section of the plan/workpacks file, not a new status doc.
   5b. **New package scaffold** (e.g. `packages/modules/core-hr`): the main session creates `package.json`, tsconfigs, vitest config, the ESLint boundary entries and runs `pnpm install` first - agents cannot run installs and must never loosen `eslint.config.mjs`. Only then hand the empty package to `ems-backend`.
6. **Delegate** (max 2 concurrent writers, disjoint paths; the main session owns shared files: `compose.ts`, `tenant-compose.ts`, contracts catalog, authz seed registries, web router, lockfile, migration numbers):
   - ledger/money slices: `ems-qa` writes invariant/property tests first;
   - `ems-backend` migration + domain + API + events/jobs **with runtime wiring**;
   - `ems-qa` tests (independent of the implementer);
   - `ems-security` review (mandatory list in the plan §6) with the diff, never with your conclusion;
   - `ems-frontend` last, only against endpoints in the LLD catalog.
     Brief each agent with exact paths, LLD IDs, the reuse paths, the "stop and report if the spec is silent" rule and the report format. If the `Agent` call returns "no verdict ... a hook changed this call's input", reissue the exact call once; if still refused do the work directly.
7. **Verify independently** - never trust a report: read the diff, check wiring (composition root, `main.ts`, route registration), run focused tests, then `/ems-gate`. Check the agent claims you rely on against `path:line`.
8. **Migration rules** (if any): number = next free at merge (contiguous from 0001), `-- ems:phase/-- ems:reversible/-- ems:rollback` headers, `.down.sql`, RLS block, `gate1-control-allowlist.json` for control tables, never edit a committed migration.
9. **Close.** `/ems-checkpoint` (records + decisions + auto-memory pointer), then commit only on explicit owner authorization. Status words exactly: implemented / runtime-wired / locally verified / CI verified. State what was NOT verified.

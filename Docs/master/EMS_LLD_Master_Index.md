# EMS — LLD Master Index

Blueprint: `Docs/EMS_Master_Blueprint_v5.1.pdf` (v5.1, canonical). Updated after every release.

| Release | Status | Version | Scope | Feature IDs | Dependencies | Prerequisites | Design Decisions | Unresolved Decisions | Cross-Release Dependencies | Traceability | Implementation Readiness |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Phase 0 | COMPLETE | 1.0 | Readiness audit | all 221 (baseline) | — | — | 21 CONF items resolved/accepted; OPEN-R0-04/05 closed; ERRATA-R0-01/02 (decision closure 2026-12-01) | OPEN-R0-01..03, -06, -07; OPEN-R1-01..03; OPEN-R2a-01..02 | §D of audit | Baseline 221/221 REQ IDs | R0 LLD READY |
| R0 | APPROVED (Architecture Owner, 2026-12-01); baseline FROZEN | 1.0 | Platform foundation, security, control plane | PA-01..07, PA-09, PA-13, PA-21, PA-23, PA-26, PA-28, PA-29 | none outside R0 | Phase 0 (CKPT-PHASE0-03) | LLD-R0-ADR-001..010 APPROVED (latest ADR-010); CONF-R0-19 APPROVED; CONF-R0-20 and config hierarchy PROVISIONAL; snapshot FC-R0-v1.0 FROZEN; checkpoint CKPT-R0-REM-03 | OPEN-R0-01, -02 (vendor), -03, -06, -07 | Feeds R1–R5 via FC-R0-v1.0 (§19, §20) | 14/14 features design-traced; 62 REQ; 48 TRC; 73 tests | IMPLEMENTATION IN PROGRESS (synced 2026-12-10, CKPT-R0-SYNC-05): S00–S05 partly implemented on `r0-consolidated-release` (PR #13); per-slice status in `Docs/execution/EXECUTION_CHECKPOINT.md`; R0 release gate NOT passed. (History: the 2026-12-02 S00 sequencing pause was lifted 2026-12-02; the ADR-003 spike is resolved, Mode A selected 2026-12-06.) |
| R1 | **APPROVED (Architecture Owner, 2026-12-02); baseline FROZEN** (FC-R1-v1.0, provisional portions preserved); LLD Sections 1–20 incl. R1-P3-PATCH-01..04 | 1.0 | Core HR, leave, basic attendance, tickets, billing, free tier | 51 features (verified 51/51 2026-12-02) | R0 | FC-R0-v1.0 (consumed unchanged) | LLD-R1-ADR-001..005 APPROVED 2026-12-02 (ADR-004 spike-gated); CONFIG-HIERARCHY APPROVED; R1-P3-PATCH-01..04 | OPEN-R1-01..08 (07 → SLC-R1-13, 08 → SLC-R1-14); OPEN-R0-01, -03, -06, -07 | BL-01/02 before paid packs; AT-01, ES-08, ES-11 in R1; R2a hooks: ArrearsRoutingPort, punch columns, ledger | 51/51 features, 118 REQ, 51 TRC, 82 tests | DESIGN APPROVED / FROZEN; IMPLEMENTATION AUTHORIZED BY OWNER WITH EXCEPTION (2026-12-23, D-R1-01; BLK-R1-01) — the R0 release gate has NOT passed (soak, AWS, IdP vendor, observability emitters are backlog and gate R1's own release); plan `Docs/execution/R1_EXECUTION_PLAN.md`; first slice = SLC-R1-01 after plan steps A1–A3 (done 2026-12-23) and owner ratification of CONF-R1-IMPL-01..07 (history: 2026-12-10 "IMPLEMENTATION BLOCKED") |
| R2a | NOT_STARTED | — | Attendance depth, payroll core | 38 features | R0, R1 | R1 | — | OPEN-R2a-01, OPEN-R2a-02 | AM-01..03 → PY-22 | 0/38 | NOT READY |
| R2b | NOT_STARTED | — | Tax, exit, expenses, privacy, extensibility | 30 features | R0–R2a | R2a | — | — | PA-18 with PY-25 | 0/30 | NOT READY |
| R3 | NOT_STARTED | — | Mobile, talent | 33 features | R0–R2b | R2b | — | — | — | 0/33 | NOT READY |
| R4 | NOT_STARTED | — | Departmental operations | 41 features | R0–R3 | R3 | — | — | — | 0/41 | NOT READY |
| R5 | NOT_STARTED | — | Omnichannel bots, AI | 14 features | R0–R4 | R4 | — | — | — | 0/14 | NOT READY |

## Documents

| Document | Path | Status |
|---|---|---|
| Phase 0 audit | [EMS_Phase0_Readiness_Audit.md](../quality/EMS_Phase0_Readiness_Audit.md) | COMPLETE |
| R0 LLD | [EMS_LLD_R0_v1.0.md](EMS_LLD_R0_v1.0.md) | APPROVED 2026-12-01 |
| R1 design kickoff (pre-LLD analysis) | [EMS_R1_Design_Kickoff.md](EMS_R1_Design_Kickoff.md) | Turn 1 COMPLETE (2026-12-02; corrections header added at Turn 2) |
| R1 design kickoff Turn 2 | [EMS_R1_Design_Kickoff_Turn2.md](EMS_R1_Design_Kickoff_Turn2.md) | COMPLETE (2026-12-02) — candidate analysis, not approved |
| R1 LLD | [EMS_LLD_R1_v1.0.md](EMS_LLD_R1_v1.0.md) | APPROVED 2026-12-02; FC-R1-v1.0 FROZEN (CKPT-R1-APPROVAL) |
| EMS_LLD_R2a_v1.0.md … EMS_LLD_R5_v1.0.md | `Docs/master/` | NOT_STARTED |

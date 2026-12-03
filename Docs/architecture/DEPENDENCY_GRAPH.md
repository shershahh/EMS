# EMS — Dependency Graph

Source: Blueprint §14 matrix `Depends on` column (pp52-59), §8.3-8.5 (pp38-39). Machine-checked in Phase 0: 0 dangling, 0 cycles, 0 release-rule or priority-rule violations.

## Release order

```mermaid
flowchart LR
  R0["R0 wk 1-6"] --> R1["R1 wk 7-16"] --> R2a["R2a wk 17-28"] --> R2b["R2b wk 29-36"] --> R3["R3 wk 37-46"] --> R4["R4 wk 47-56"] --> R5["R5 wk 57-66"]
```

## R0 internal graph

```mermaid
flowchart TD
  PA01["PA-01 Identity"] --> PA02["PA-02 RBAC/ABAC"]
  PA01 --> PA04["PA-04 Tenancy"]
  PA04 --> PA05["PA-05 Audit"]
  PA04 --> PA07["PA-07 Notifications"]
  PA04 --> PA09["PA-09 Flags, entitlements"]
  PA04 --> PA13["PA-13 Lifecycle, kill-switch"]
  PA04 --> PA21["PA-21 Storage, malware"]
  PA04 --> PA23["PA-23 Key hierarchy"]
  PA04 --> PA29["PA-29 Outbox, queues"]
  PA02 --> PA06["PA-06 Workflow runtime"]
  PA03["PA-03 Org config"] --> PA06
  PA07 --> PA06
  PA26["PA-26 Observability"]
  PA28["PA-28 SecOps"]
```

## Critical path [BP] §8.4 p39

`PA-04 → PA-23 → HR-01 → AT-05 → PY-19 → PY-04 → PY-06 → PY-23 → PY-13/14 → PY-22`

## Cross-release rules [BP] §8.5 p39

1. BL-01, BL-02 (R1) before any paid pack.
2. AM-01..03 (R2a) before PY-22 FnF (R2b).
3. PY-11 ships with PY-06.
4. AT-01, ES-08, ES-11 in R1 (free tier).
5. PA-18 ships with PY-25; customer plugins off until Gate 16.

## R0 fan-out

See [Phase 0 audit §D.3](../quality/EMS_Phase0_Readiness_Audit.md). Highest-leverage R0 contracts: PA-06 (18 dependents), PA-21 (11), PA-03 (9).

## Known edge gaps

CONF-R0-16: matrix omits PA-23 → HR-01 and PY-23 → PY-13/14 edges shown on the critical path; LLD treats PA-23 as a dependency of every feature storing Class A/B data.

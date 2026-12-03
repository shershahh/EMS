# EMS — API Contracts

R0 catalogue designed: `Docs/master/EMS_LLD_R0_v1.0.md` §7 (LLD-R0-API-001..069, error taxonomy §7.4), part of FC-R0-v1.0 (FROZEN, approved 2026-12-01; SCIM paging exception CONF-R0-20 PROVISIONAL, not frozen).

## Blueprint-mandated API standards [BP-CONSTRAINT] §11.1 p45 (inputs, not LLD decisions)

| Standard | Rule |
|---|---|
| Versioning | URL major version `/api/v1/`; additive = non-breaking; removing/changing field, enum value or semantics = new major |
| Deprecation | `Deprecation` and `Sunset` headers; ≥ 6 months overlap; changelog + tenant notice |
| Errors | RFC 9457 `application/problem+json` with `type`, `title`, `status`, `code`, `detail`, `instance`, `correlationId` |
| Pagination | Cursor/keyset only, `?cursor=&limit=`, max 200; offset prohibited. Protocol-boundary exception: `/scim/v2/*` uses RFC 7644 `startIndex`/`count` (CONF-R0-20, PROVISIONAL — not included in the R0 approval) |
| Idempotency | Every non-GET accepts `Idempotency-Key`; key + response stored 24 h and replayed |
| Concurrency | `ETag`; updates use `If-Match`; mismatch → 412 |
| Types | Money = string; timestamps ISO-8601 with offset; IDs UUIDv7 |
| Contract | OpenAPI is source of truth; CI contract tests; generated clients for Web, Mobile, Bots |
| Rate limits | §11.2 p45 tiers; 429 + `Retry-After`; sliding windows on `redis-cache`; degrade open for reads, closed for auth |
| Channels | Web, PWA, React Native and bots use the same `/api/v1` (Law 8 §1.8 p18) |

## Blueprint-named endpoints (not yet designed)

| Endpoint | Source | Release |
|---|---|---|
| `POST /api/v1/leave/requests` | A2.3 p10 | R1 |
| `GET /api/v1/inbox` | §6.3 p32 | R1 |
| `POST /api/v1/inbox/bulk-action` | §6.3 p32 | R1 |
| `/api/v1/commands/leave-balance`, `/apply-leave`, `/latest-payslip`, `/pending-approvals`, `/approve` | §6.5 p33 | R5 |

## Catalogue

| ID | Method | Route | Release | Status |
|---|---|---|---|---|
| LLD-R0-API-001..069 | see R0 LLD §7.1 | `/api/v1/*`, `/scim/v2/*`, `/healthz`, `/readyz` | R0 | FROZEN (approved 2026-12-01) |

## R1 (APPROVED / FROZEN 2026-12-02 — FC-R1-v1.0)

R1 API catalogue (LLD-R1-API-001..102, new error codes §7.4; R0 API-055 reused with provider `razorpay`). Patches: R1-P3-PATCH-01 (API-021 policy `code` = `^[a-z][a-z_]{1,40}$`; per-policy approval definitions), R1-P3-PATCH-02 (API-054 on-behalf tickets may have no requester user), R1-P3-PATCH-04 (API-068/073/078 are JWT-user only; generated objects pass the R0 storage lifecycle) designed in `Docs/master/EMS_LLD_R1_v1.0.md` §7; snapshot FC-R1-v1.0 FROZEN 2026-12-02 (§20; was FROZEN-PENDING-APPROVAL). No R0 contract changed (TEST-080).

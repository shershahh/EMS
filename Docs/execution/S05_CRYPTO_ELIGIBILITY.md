# S05 Crypto — Eligibility Gate and S05-C1 Record (2026-12-09)

Source rows: LLD §17 S05 (line 3248), TRC-R0-034..038, §5.4.9 / §5.4.9.1, ADR-010, §6.4 row 0006, §9.2 JOB-018/019, §7 API-066, §15 TEST-051..056, PV-01/02 (§9.3 provisioning saga).
Labels: `[SPECIFIED]` = in the approved LLD. `[DERIVED]` = engineering reading, needs owner ratification. `[OPEN-DECISION]` = owner must decide. `[BLOCKED]` = waits on a named dependency.

## 1. Eligibility matrix

| Component | Approved specification | Dependencies | Missing decision | Local implementation eligible? | Done in S05-C1 |
|---|---|---|---|---|---|
| Migration 0006 (DB-018 `control.tenant_keys`, DB-019 `control.provisioning_jobs`) | §6.4 row 0006; DDL verbatim in LLD | 0003 (control schema, roles) | Data-dictionary rows (see TEST-054) | IMPLEMENT NOW | Yes, DDL only, no seed |
| Encryption context `{ems:tenant, ems:class, ems:purpose}` + decrypt-side comparison | §5.4.9 | — | Purpose string grammar is not written down | PARTIALLY IMPLEMENTABLE | Yes; purpose regex is `[DERIVED]` |
| ESDK v2 committing suite, REQUIRE_ENCRYPT_REQUIRE_DECRYPT | ADR-010, §5.4.9 | — | — | IMPLEMENT NOW | Yes |
| Caching CMM (300 s, 10 000 msgs, 100 MiB) | §5.4.9.1 | — | Cache capacity (entries) not specified | IMPLEMENT NOW | Yes; capacity 1 000 `[DERIVED]` |
| KMS adapter (retry standard ×3, metrics `kms_requests_total`, `kms_throttled_total`) | §11.5, §14.1 | — | Metric label values not listed | IMPLEMENT NOW | Yes; labels `[DERIVED]` |
| Class C platform key `alias/ems/{env}/platform/class-c` | §5.4.9 | — | — | IMPLEMENT NOW | Yes (resolver, 300 s TTL) |
| Tenant KEK lookup (ACTIVE / DECRYPT_ONLY only, cache ≤ 300 s) | §5.4.9.1 | 0006 | — | IMPLEMENT NOW | Yes (`PlatformRoTenantKeySource`) |
| CryptoFacade `encryptField` / `decryptField` | §20 (frozen) | above | — | IMPLEMENT NOW | Yes |
| CRYPTO_UNAVAILABLE 503 after cache miss | §7.4, TEST-052 | — | — | IMPLEMENT NOW | Yes |
| `scheduleClassShred` | §20 (frozen), R0 = 501 | — | — | IMPLEMENT NOW (501 stub per spec) | Yes, `CRYPTO_SHRED_NOT_AVAILABLE` |
| `blindIndex` + HMAC-A/B keys | §20 signature, §5.4.9 | PV-02 keys | `normalize()` per field is not defined | BLOCKED BY OWNER DECISION | No |
| JOB-018 `crypto.hmac.reindex` + TEST-053 | §9.2 | blindIndex, S03-C2b worker | `normalize()` | BLOCKED BY OWNER DECISION | No |
| PV-01 KEK creation step / PV-02 HMAC + AUDIT-B key generation | §9.3 saga table | S02 provisioning saga JOB-016 (PA-1, OPEN-R0-02) | Key policy document partly specified | BLOCKED BY UPSTREAM DEPENDENCY | No (test fixture only creates keys) |
| Key events → platform audit | §17 S05 | PA-1 | PA-1 | BLOCKED BY OWNER DECISION | No |
| TEST-054 data dictionary covers every column | §6.5, [BP] §11.6 | — | 0001–0005 shipped no dictionary rows; record types for new columns unspecified | BLOCKED BY OWNER DECISION | No |
| JOB-019 telemetry, API-066, TEST-056, `kms_keys_total`, cost estimate | §9.2, §7, §14.1 | S03-C2b worker, PJWT (OPEN-R0-02) | Configured prices | BLOCKED BY UPSTREAM DEPENDENCY | No |
| Console KMS screen, KMS dashboard | §17 S05 | Console shell, D-3 backend | — | BLOCKED BY UPSTREAM DEPENDENCY | No |
| TEST-022 idempotency response encryption | S01 | CryptoFacade (now available) | Purpose label (schema prefix ambiguous) + hashed header list | BLOCKED BY OWNER DECISION | No |
| Exit "A/B/C hierarchy operating" on real KMS (multi-Region ap-south-1 → ap-south-2) | §17 S05 | D-4 staging AWS account | — | STAGING ONLY | Local equivalent only (LocalStack) |

## 2. S05-C1 derived choices — CONF-IMPL-R0-07 (needs owner ratification)

1. Keyring: `buildAwsKmsMrkAwareStrictMultiKeyringNode` (strict, MRK-aware) so a replica ARN decrypts primary ciphertext.
2. Any non-transient failure maps to `CryptoError` (fail closed; surfaces as 500). Transient KMS errors (throttle, KMSInternal, DependencyTimeout, network, 5xx) map to `CRYPTO_UNAVAILABLE` 503.
3. Local materials cache capacity: 1 000 entries.
4. Decrypt rejects any algorithm suite other than the committing suite, even if ESDK would accept it.
5. Purpose grammar: `object` or `<table>.<column>` (lower snake case, no schema prefix).
6. Metric label values: `op` = KMS command name, `result` ∈ `ok | throttled | error`.
7. "Retry standard 3" read as `maxAttempts: 3` (one call plus two retries).
8. No KEK set is cached when the tenant has no ACTIVE row, so a newly provisioned tenant works at once.

## 3. Evidence (local)

- `@ems/crypto` unit: 18 tests. Integration (LocalStack 4.9.2 pinned by digest + PostgreSQL 16): 8 tests covering TEST-051 and TEST-052.
- `@ems/db` integration: `crypto-tables.int.test.ts` (7 tests) for 0006 grants, constraints, role negatives, down/up.
- Mutation checks, each caught and then restored: context check removed; status filter widened; partial unique index removed.
- Note: mutation M1 showed Class C cross-tenant separation rests only on the encryption-context check (one shared platform key).
- Minor: DB-019 lists an `HMAC_CREATED` step that the §5.2.2 step list does not; DDL copied verbatim, not reconciled.

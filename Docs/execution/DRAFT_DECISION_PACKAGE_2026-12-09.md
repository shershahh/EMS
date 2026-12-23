# [DRAFT — AWAITING OWNER APPROVAL] EMS R0 Decision Package (2026-12-09)

> **Status:** DRAFT. No decision in this file is approved, and nothing in it authorizes implementation.
> It is not a canonical architecture document. FC-R0-v1.0, the LLD and the ADRs stay authoritative.
> **Source:** session scratchpad `EMS_R0_DECISION_PACKAGE_2026-12-09.md`, written 2026-12-09 11:32. The scratchpad is preserved unchanged.
> The body (Part B) is copied verbatim. Part A records what was re-checked against the canonical documents on 2026-12-09,
> and every place where the body is now outdated or inaccurate. Where Part A and Part B disagree, Part A is the later evidence.

## Part A — Reconciliation (re-verified 2026-12-09, after S05-C1 local work)

| # | Item | Body says | Re-check result | Label |
|---|---|---|---|---|
| R1 | PR #13 CI per-job result (§1 row "Per-job result") | NOT VERIFIED | Both jobs (Quality gates, Security gates) concluded `success` on head `8bb31b0` (Actions API, jobs endpoint) | [VERIFIED] |
| R2 | PA-1 (§3) | 3 options, `[MISSING]` tenant-row write path | Unchanged. Still an owner decision. Also blocks the S05 "key events → platform audit" step | [OPEN-DECISION] |
| R3 | Genesis row (§4) | G-options; §6.4 numbering frozen (0006 = S05) | Unchanged. 0006 is now used by S05-C1 exactly as §6.4 lists it (DB-018, DB-019). A genesis migration still needs a change-control number | [OPEN-DECISION] |
| R4 | A1 (§5) | A1.1–A1.10 open | Unchanged. S05-C1 does not touch audit encoding | [OPEN-DECISION] |
| R5 | O1, O7 (§6) | O1 placement conflict (§6.4 vs §6.5) | Unchanged | [OPEN-DECISION] |
| R6 | d6 (§7) | API-058 contract conflict | Unchanged | [OPEN-DECISION] |
| R7 | CONF-IMPL-R0-06 (§8 row) | Four derived TenantGuard behaviours | Checked each one. (1) Matrix load failure → 503 uses `TENANT_STATUS_UNAVAILABLE`, which exists in LLD §7.4 (error catalogue), so the error code is `[SPECIFIED]` but choosing it for this path is `[DERIVED]`. (2) LRU 10 000 = `DEFAULT_LOCAL_MAX_ENTRIES = 10_000` in code; no LLD number, so `[DERIVED]`. (3) HEAD as WRITE is the literal §5.4.7 reading (only GET is listed as read), so `[DERIVED]`, literal reading. (4) No tenant row → 403 is derived from CONF-R0-17, so `[DERIVED]`. Ratification is still needed for all four | [DERIVED] |
| R8 | D-3 vs S05 KMS (§8 note line "record inconsistency") | S05 is not vendor-blocked | **Confirmed by implementation.** S05-C1 ran on LocalStack 4.9.2 KMS with no D-3 input. LLD §5.4.9 names AWS KMS directly, so D-3 (secret store, observability, email/push) does not cover KMS. Real KMS needs D-4 (staging accounts) | [VERIFIED] (local) |
| R9 | S05 row (§9 item 1, caveat c) | LocalStack multi-Region / ReplicateKey NOT VERIFIED | LocalStack 4.9.2 community: CreateKey MultiRegion=true and ReplicateKey to ap-south-2 both work (fixture test in `packages/modules/crypto/test/crypto-service.int.test.ts`) | [VERIFIED] (local) |
| R10 | S05 own gaps (not in body) | Body lists only PA-1, saga, D-4 | S05 also has its own spec gaps. (a) `normalize()` for blind-index input is not defined anywhere, so `blindIndex`, JOB-018 and TEST-053 are blocked. (b) §6.5 says data-dictionary rows ship with each column's migration, but 0001–0005 shipped none and the retention record types are unspecified, so TEST-054 is `[OPEN-DECISION]`. (c) The PV-01/02 key-policy document is only partly specified | [BLOCKED] / [OPEN-DECISION] |
| R11 | TEST-022 purpose label (§8 row) | `purpose` needs a decision | The §5.4.9 purpose format `<table.column>` suggests `idempotency_keys.response_body_enc`, but whether the table name carries the schema prefix is ambiguous. The hashed-header list is still unspecified. Remains an owner decision | [OPEN-DECISION] |
| R12 | §17 S05 seed "retention" (§9 item 1, caveat d) | Needs a check | 0002 already seeds `ref.retention_policies` (LLD-R0-DB-061, seed values pending counsel, OPEN-R0-06). Migration 0006 seeds nothing; see R10(b) | [VERIFIED] |

Full S05 classification: `Docs/execution/S05_CRYPTO_ELIGIBILITY.md`.

---

## Part B — Body (verbatim copy of the scratchpad)


Status: PREPARED FOR OWNER REVIEW. Nothing here is decided or approved. No repository file was changed while preparing it.
Tags: `[SPECIFIED]` stated in an approved source · `[DERIVED]` follows from approved sources without a choice, or is an engineering reading the owner may reject · `[MISSING]` no approved source says it · `[CONFLICT]` approved sources disagree · `[OWNER DECISION REQUIRED]`.
Sources: R0 LLD v1.0 (`Docs/master/EMS_LLD_R0_v1.0.md`, cited as §x / line), Blueprint v5.1 PDF ([BP], text extracted with pdftotext), migrations `packages/db/migrations/0002..0005`, execution records in `Docs/execution/`.

---

## 1. Verified Git / PR / CI state (checked 2026-12-09)

| Item | Evidence | State |
|---|---|---|
| Branch | `git status -sb` | `r0-consolidated-release`, tracking origin, working tree clean |
| HEAD | `git rev-parse HEAD origin/r0-consolidated-release` (after `git fetch`) | both `8bb31b0e175a…` → local = remote |
| `main` | public GitHub API | `fcb2756`, protected = true |
| PR #13 | public GitHub API | open, not merged, base `main`, head `8bb31b0` |
| Latest CI | public GitHub API, runs on branch | run 48127681970, `pull_request`, head `8bb31b0`, completed / success |
| Per-job result (Quality gates / Security gates) for that run | not queried this session | NOT VERIFIED (run-level conclusion only) |

Reported state matches the repository.

## 2. R0 slice status S00–S13 (from execution records + code; §17 completion criteria)

| Slice | Status | Done (evidence) | Remaining / blocked by |
|---|---|---|---|
| S00 | PARTIAL | C0–C10 merged to `main` | secret store + TEST-060, backend exporter, dashboards → D-3; revert-pipeline demonstration NOT STARTED |
| S01 | PARTIAL | 0001, 0002, kernel, rate limiter, Gate 1 (CI) | TEST-022 → S05 + crypto purpose/header decisions; TEST-023 mechanism-only; PERF-R0-01 |
| S02 | IN PROGRESS | 0003 (CI), S02-C2a TenantGuard + kill-switch (CI, `11e61e0`) | transitions TL-01..12, approvals, provisioning saga, platform audit, JOB-003/009/016/017, API-056..060/069 → PA-1, genesis, A1, d6, O1/O7, OPEN-R0-02, S05, D-4 |
| S03 | IN PROGRESS | 0004 (CI), IdempotencyStore adapter (CI) | S03-C2a → O1–O8; S03-C2b relay/inbox/EnqueueService → O1, O7, D-3 (envelope keys "in secret store", §9.2) |
| S04 | IN PROGRESS | 0005 (CI) | S04-C2 AuditFacade → S05 (AUDIT-B, KEK-B); S04-C3 chainer → A1 + S03-C2b; JOB-008 export → S05, S10, OPEN-R0-06 |
| S05–S12 | NOT STARTED | — | see §8 |
| S13 | NOT STARTED | — | everything above + 7-day staging soak + OPEN-R0-01/07 |

R0 release gate: NOT PASSED.

---

## 3. PA-1 — Platform audit row write mechanism

**Question.** When a tenant lifecycle transition (or any other platform action) writes its platform audit row, is the row (A) chained inline in the writer's `control_rw` transaction, or (B) written to a platform audit staging table and chained later by JOB-009?

**What is specified**
- `[SPECIFIED]` [BP] §2.1 p20: "Every transition is written to the hash-chained audit log and emits a TenantStatusChanged event."
- `[SPECIFIED]` LLD §5.2.1 Rules (line 482): every transition writes `control.tenant_status_history`, a platform audit row, a tenant audit row (when the tenant has key material) and a `control.outbox_events` row.
- `[SPECIFIED]` LLD §8.2 row "Tenant status (control)" (line 2416): "one `control_rw` tx: tenant row, history row, control outbox row, **platform audit staging**"; lock order "tenant row → history → outbox" (no audit step listed).
- `[SPECIFIED]` DB-006 `control.platform_audit_events` (§6.2.2, 0003): `seq bigint PRIMARY KEY`, `prev_hash`, `hash` `bytea NOT NULL CHECK (octet_length = 32)`. Grants: `control_rw` SELECT, INSERT only.
- `[SPECIFIED]` DB-024 `control.platform_audit_head`: single row (`id = 1`), `control_rw` SELECT, UPDATE (no INSERT).
- `[SPECIFIED]` JOB-009 `audit.platform.chain_export` (§9.2 line 2557): scheduler "5 s / daily", worker `control_rw`, idempotency "head row".
- `[SPECIFIED]` §13.4: platform audit (Class C) covers console actions, approvals, transitions, flag/entitlement edits, DLQ replays, probe runs; "own chain + daily WORM export (JOB-009)".
- `[SPECIFIED]` §8.1: "A transaction never touches both `control` and `app` schemas (different roles and pools)."

**What is missing or contradictory**
- `[CONFLICT]` §8.2 names "platform audit staging" and JOB-009 runs every 5 s, both pointing to the asynchronous pattern used for tenants (`app.audit_pending` → chainer JOB-007). But §6.2.2 / 0003 has no staging table, and DB-006 cannot hold an unchained row (seq/prev_hash/hash NOT NULL at INSERT).
- `[MISSING]` The hash formula for the platform chain. §13.4 gives one formula, in the tenant-audit paragraph. Using the same formula for the platform chain is `[DERIVED]`, not stated.
- `[MISSING]` How the transition's tenant audit row is written. §8.1 forbids one transaction across `control` and `app`, so it cannot be in the transition transaction. Nothing says whether it is written by a second TenantTx after commit (not atomic: the row can be lost) or by an EVT-001 consumer through the inbox (at-least-once, delayed). The tenant row also needs S04 `AuditFacade` and the AUDIT-B key (S05).
- `[MISSING]` Where a platform-audit step sits in the §8.1 / §8.2 lock order (relevant for option A, which locks the head row).
- `[DERIVED]` (observation only) `control.platform_audit_events` has no immutability trigger in DDL. Immutability comes from grants only (`control_rw` has no UPDATE/DELETE). The tenant table has REVOKE plus triggers (§13.4). This is not a blocker. It is listed so the owner can see it.

**Options the architecture supports**

| | A. Inline chaining | B. Staging table + JOB-009 chains |
|---|---|---|
| Mechanism | In the transition tx: lock head row (`FOR UPDATE`), seq = last_seq+1, compute hash, INSERT DB-006 row, UPDATE head | INSERT into a new `control` staging table in the transition tx; JOB-009 (5 s) chains it into DB-006 and advances the head |
| Contract change | None to DDL. Needs genesis row (§4) and A1 (§5) first. JOB-009 becomes export (and possibly verify) only; its 5 s cadence has no chaining role | New table DDL + grants + Gate 1 allowlist entry = change to FC-R0-v1.0 §6.2.2. 0003 is committed and cannot be edited, so it needs a new migration number. §6.4 numbering is frozen (0006 = S05), so this has the same change-control problem as O1 |
| Matches | DB-006 / DB-024 grants as written | §8.2 "staging" wording and JOB-009 cadence; tenant pattern (ADR-007) |
| Consistency | Strongest: a row is never unchained; audit commits atomically with the transition | Atomic staging. Chain lags up to ~5 s. A crash between staging and chaining is recovered by the next JOB-009 run |
| Contention | Singleton head row serialises every platform audit writer (transitions, approvals, flag edits, DLQ replays, probe runs). Platform volume is low, but JOB-017 runs every 10 s `[ASSUMPTION]` | No hot row in request transactions; one chainer |
| Security | Smallest tamper window | Pending rows are mutable until chained unless grants forbid UPDATE/DELETE (same class as R-06) |
| Ops | Fewer moving parts | Extra job duty, lag metric, alert |

Not valid under the approved text: writing the platform audit row after commit, outside the transition tx. That breaks §5.2.1 / §8.2 atomicity.

**Blocked by PA-1:** TL-01..12, API-058, API-060 execution (APPROVED → TL-10/12), API-056 ("platform W"), API-069 (reads the chain), JOB-009, TEST-042, TEST-046, TEST-030, and every later platform-audit writer (S05 key events, S06 flag/entitlement edits, S03 DLQ replay audit).

**`[OWNER DECISION REQUIRED]`**
1. PA-1a: choose A (inline) or B (staging table). If B: approve the table's DDL and grants, and the change-control path for its migration number.
2. PA-1b: state how the transition's tenant audit row is written: (i) an EVT-001 consumer in the tenant plane through the inbox, or (ii) a separate TenantTx after commit, accepting that the row can be lost.
3. PA-1c: confirm that the §13.4 chain formula also applies to the platform chain. Under A, also say where the head-row lock sits in the lock order.

---

## 4. `control.platform_audit_head` genesis row

**Question.** Who inserts the single head row, when, and with which initial `last_seq` / `last_hash`?

- `[SPECIFIED]` DB-024: `id smallint PK CHECK (id = 1)`, `last_seq bigint NOT NULL`, `last_hash bytea NOT NULL` (no default, no length CHECK), `last_exported_seq` default 0.
- `[SPECIFIED]` Grants: `control_rw` SELECT, UPDATE; no runtime role has INSERT.
- `[SPECIFIED]` §6.4 row 0003 lists "platform audit + head"; §6.5 has no seed row for it. 0003 deliberately did not seed it (header comment line 12, `[OPEN-DECISION]`).
- `[SPECIFIED]` §13.4 "genesis `prev_hash = 0^32`", in the tenant-chain sentence. `app.audit_chain_heads` defaults are `last_seq 0`, `last_hash 0^32` (`-- genesis`, DB-040).
- `[DERIVED]` Because no runtime role can INSERT the head, the row must be created by `migrator`, in a migration or a migrator-run step. The chainer cannot create it lazily.
- `[DERIVED]` Candidate values by analogy with DB-040: `(1, 0, 0^32)`. The first row would then get `seq = 1`. (DB-006 has no `seq >= 1` CHECK; the tenant table has one.) This analogy is not stated for the platform chain.
- Constraint: 0003 is committed, CI-verified and in PR #13. Your rule "never modify existing migrations" applies.

| Option | What | Pros | Cons |
|---|---|---|---|
| G1 | New migration that seeds the row | In migration history, checksum-locked, reversible | Needs a migration number. §6.4 is frozen (0006 = S05), so this is change control. Could be combined with PA-1 option B's migration |
| G2 | Deploy/release-time seed step as `migrator`, `INSERT … ON CONFLICT DO NOTHING` | No numbering change. §6.5 has a precedent: storage providers are "seeded by deployment job, not migration" | Not in migration history. Every environment and the test harness must run it. Risk of drift between environments |
| G3 | Grant INSERT on the head to `control_rw`; the chainer creates the row on first use | No seed step | Grant change to a frozen DDL. Widens a runtime role's rights on the chain head |
| (G0) | Amend 0003 | — | NOT AVAILABLE: breaks your "never modify existing migrations" rule and the frozen artefact |

**Blocked:** every platform audit write under PA-1 A or B (the chainer needs a head either way); TEST-030.

**`[OWNER DECISION REQUIRED]`**
- Choose G1, G2 or G3.
- Approve the genesis values: `(last_seq 0, last_hash 0^32)` by analogy with DB-040, or other values you supply.

---

## 5. A1 — Audit canonical encoding

**Question.** How is a database row turned into the exact bytes that get hashed, so that the chainer (JOB-007 / JOB-009), the verification API (API-046) and any external verifier reading the WORM export compute the same hash?

- `[SPECIFIED]` [BP] §1.4 p15: `hash = SHA-256(prev_hash + canonical_row)`. No canonical form is defined there.
- `[SPECIFIED]` LLD §5.4.5: `hash = SHA-256(prev_hash || JCS(canonical_row))`. §13.4: `hash = SHA-256(prev_hash ‖ JCS(row without hash/prev_hash/chained_at))`; genesis `prev_hash = 0^32`.
- `[SPECIFIED]` `before_hash` / `after_hash` = `HMAC-SHA256(AUDIT-B key, JCS(state))`. Verification job API-046 recomputes the chain and compares it with the last export head.
- `[DERIVED]` "JCS" is read as RFC 8785 (JSON Canonicalization Scheme). The LLD never cites RFC 8785. JCS defines the canonical form of JSON values only, so each SQL column must first be mapped to a JSON value. No source defines that mapping.
- Note: the `canonicalJson` in `apps/api/src/http/idempotency/idempotency.ts` is explicitly PROVISIONAL (S01-C4c, S05 decision). It is not an approved answer for audit.

**Undefined points** (all `[MISSING]`). Columns are from DB-039 `app.audit_events` and DB-006 `control.platform_audit_events`.

| # | Point | Columns affected | Why it matters | Choices the owner can pick from |
|---|---|---|---|---|
| A1.1 | bytea → JSON | before_hash, after_hash, client_ip_enc, user_agent_sha256 | Different strings give different hashes | lowercase hex · base64 · base64url |
| A1.2 | timestamptz → JSON | `at` | PostgreSQL stores µs; a JS `Date` holds ms. A recomputation that drops µs breaks verification | UTC `Z` with fixed 6 fractional digits · ms precision (writers must then supply ms-precision `at`) · other |
| A1.3 | bigint → JSON | `seq` | RFC 8785 serialises numbers as IEEE-754 doubles, which are exact only to 2^53 | JSON number · decimal string |
| A1.4 | NULL handling | nullable columns (before/after_hash, fields_read, reason, client_ip_enc, target_tenant_id, source_ip…) | "key with null" and "key absent" give different hashes. Mixing them makes the encoding ambiguous | always include the key with `null` · omit null keys |
| A1.5 | text[] → JSON | `fields_read` | Element order and empty-vs-null | JSON array, order preserved; `{}` → `[]` vs `null` |
| A1.6 | Key names | all | — | DB column names (snake_case) · DTO names (camelCase) |
| A1.7 | Byte framing of "‖" | prev_hash + JCS output | Hashing raw 32 bytes and hashing a hex string give different results | 32 raw bytes ‖ UTF-8 bytes of the JCS text · hex(prev_hash) ‖ text |
| A1.8 | Column set | which columns enter the hash | §13.4 excludes hash, prev_hash, chained_at, so tenant_id, seq and `at` are included. DB-006 has no `chained_at` | confirm the tenant set; define the platform set |
| A1.9 | Platform-only types | `source_ip inet`, `detail jsonb` | inet has several text forms (IPv6 compression, IPv4-mapped). jsonb normalises keys and numbers, so a JS round-trip can change number text | PostgreSQL `host()` text · normalised form; detail: forbid non-integer numbers or encode via JCS of the stored jsonb |
| A1.10 | Test vectors | — | Cross-language verifiers need fixed examples | approve a small published vector set as part of the spec |

Security and integrity implications: an encoding where two different rows map to the same bytes (A1.4, A1.5) weakens tamper evidence. An encoding that loses precision (A1.2, A1.3) makes honest rows fail verification, so the TEST-026 / API-046 alarms become noise.

**Blocked by A1:** S04-C3 chainer (JOB-007), TEST-026, API-046 verification, JOB-008 manifest head hash, the platform chain under either PA-1 option (JOB-009, TEST-030), and `before_hash`/`after_hash` in S04-C2 (which also needs AUDIT-B from S05).

**`[OWNER DECISION REQUIRED]`** One answer per row A1.1–A1.10, recorded as an ERRATA or contract patch, since §5.4.5 / §13.4 are frozen text being clarified. Ideally one ruling covers both chains and also O3 (§6).

---

## 6. O1–O8 — S03 event contract decision matrix

Sources: `S03-C2a_EVENT_CONTRACT_DERIVATION.md`, re-checked against LLD §9.1, §9.2, §6.4, §6.5, DB-064. This session found two new facts (marked **NEW**).

| # | Plain-language ambiguity | LLD refs | Derivable without assumption | Needs owner | Blocks | Exact question |
|---|---|---|---|---|---|---|
| O1 | Where the 22 v1 registry rows get inserted | §6.4 row 0004 (frozen: idempotency/outbox/inbox), §17 S03 Seed "event registry", **NEW `[CONFLICT]`: §6.5 row `ref.event_registry` says migration "0002"**; 0002 (merged to `main`) deferred the seed to S03 | Registry columns `producer_module`, `status='ACTIVE'`, `since_release='R0'`, version 1 | Placement | S03-C2a seed, TEST-067, S03-C2b validation and routing | Seed the registry via (a) a new migration (number = change control), (b) a release-time seed step as `migrator`, or (c) another path you name? (Amending 0002 or 0004 is excluded by your rule.) |
| O2 | Quota numbers `numeric(20,4)` lose precision as JSON numbers | EVT-003, EVT-004; §4.5 | `MoneyString` covers the NUMERIC(20,4) range but is branded for money | Encoding | EVT-003/004 schemas (S06) | Encode quota `limit`/`used` as a decimal string (`MoneyString`-like but unbranded) or as a JSON number? |
| O3 | EVT-019 `sha256` is `bytea(32)`; JSON form not stated | EVT-019; DB-042 | **NEW `[DERIVED]` precedent:** §7.2 upload example shows `"sha256": "…64 hex…"`, and envelope `payloadHash` is length 64. Both point to lowercase hex. An example is not a schema | Confirmation | EVT-019 schema (S10) | Confirm lowercase hex, 64 characters (ideally the same ruling as A1.1)? |
| O4 | `change` values for EVT-009/011/012 and EVT-009 `fields[]` element type are not listed | §9.1 rows 009/011/012 (EVT-010 lists CREATED/UPDATED/MOVED/CLOSED) | Nothing | Enums | EVT-009/011/012 schemas (S09) | Give the `change` value set for legal entity, location and cost centre, and the `fields[]` element type (column names? DTO field names?) |
| O5 | EVT-019 `classification`: payload says `A\|B\|public`, DDL says `'PUBLIC'` | [BP] §6.4 via §9.1; DB-042 CHECK | Both frozen | Which wins | EVT-019 (S10) | Payload value `public` (Blueprint text) or `PUBLIC` (DDL), recorded as ERRATA? |
| O6 | EVT-019 `docVersion`, `source`, `piiFlags[]`, `aclRoles[]` have no types | §9.1 row 019 | Nothing | Types / value sets | EVT-019 (S10) | Supply the type for each (and the value set for `source`, `piiFlags`, `aclRoles`) |
| O7 | Registry `consumers` must hold job names; §9.1 names R0 consumers descriptively | §9.1 consumers column; §9.2 relay `consumer.jobName`; **NEW: the §9.2 worker catalog names some consumers** | **`[SPECIFIED]`:** EVT-001 → JOB-020 `identity.revoke_sessions` (SECURITY_LOCK); EVT-007 → JOB-020, JOB-023 `workflow.on_user_deactivated`, JOB-024 `authz.cache.invalidate`; EVT-008, EVT-010 → JOB-024; EVT-019 → JOB-010 `storage.scan`. **`[DERIVED]`:** §5.4.7 says the control relay itself republishes the kill-switch message, so the EVT-001 "kill-switch republisher" may be JOB-003 and not a queue consumer | Names for the rest | S03-C2b routing; consumers in S06/S09/S11 | Approve job names for the unnamed R0 consumers: EVT-001 kill-switch republisher (confirm: inside JOB-003?), EVT-002/004/005/015/016/017/018 notification consumers, EVT-003 entitlement bitmap rebuild, EVT-009 config cache, EVT-013 config cache invalidation, EVT-022 security alerting. Also: may each owning slice append its consumers to the registry later, instead of all at S03? |
| O8 | EVT-015 `dueAt` is required in the payload but the column is nullable | §9.1 row 015; DB-050 `workflow_tasks.due_at` | Nothing | Nullability | EVT-015 (S12) | Make `dueAt` nullable in the payload, or forbid tasks without a due date when the event is emitted? |

Notes: (1) S03 itself needs only O1 and O7, plus D-3 for the envelope keys. O2–O6 and O8 matter only when their producer slices (S06, S09, S10, S12) are built, so they are not on S03's critical path. (2) EVT-001's payload is fully derivable (row 001).

---

## 7. d6 — API-058 request contract conflict

**Sources.** §7.1 catalog row API-058 (line 2213) vs §7.2 OpenAPI fragment (lines 2291–2316).

| Aspect | §7.1 catalog | §7.2 OpenAPI | Tag |
|---|---|---|---|
| Body | `{target, reason, emergency?, expectedStatusVersion}` | `required: [target, reason]`; properties `target`, `reason`, `emergency` (default false); **no `expectedStatusVersion`** | `[CONFLICT]` |
| Precondition | Validation column: "`If-Match` = status_version"; ETag column `IM` | `If-Match` header `required: true`, `W/"<status_version>"` | Consistent on the header |
| Version in two places | Catalog carries the version both in the body and in If-Match | Header only | `[CONFLICT]` (catalog is redundant within itself) |
| `target` values | "§5.2.1 table" | enum `TRIAL, ACTIVE, PAST_DUE, RESTRICTED, SECURITY_LOCK, OFFBOARDING, UNLOCK` | `UNLOCK` is not a tenant status. It names TL-12, whose target is `status_before_lock` (§5.2.1). The approval DDL has `action_type 'TENANT_SECURITY_UNLOCK'` (DB-004) |

Relevant conventions: `[SPECIFIED]` API_CONTRACTS.md "updates use `If-Match`; mismatch → 412"; §8.1 `If-Match = W/"{version}"` → 412 `CONFLICT_VERSION_MISMATCH`; 428 when missing; unknown body fields → 422 `VALIDATION_UNKNOWN_FIELD` (§7.2). Consequence: under the OpenAPI schema with strict unknown-field rejection, a client sending `expectedStatusVersion` gets 422. `[MISSING]` There is no precedence rule between §7.1 and §7.2 anywhere in the LLD. HTTP semantics (RFC 9110 §13.1.1): If-Match is the standard lost-update precondition, and two carriers of the same token invite disagreement (which one wins if they differ?).

| Option | Body | If-Match | `target` | Notes |
|---|---|---|---|---|
| D6-1 | as OpenAPI (no `expectedStatusVersion`) | required | keep `UNLOCK` as a command value; document it as "TL-12, resolves to `status_before_lock`" | One version carrier; matches API_CONTRACTS and TEST-023's catalog-generated IM checks. Needs an ERRATA correcting the §7.1 row |
| D6-2 | as catalog (with `expectedStatusVersion`) | required | same | Two carriers. Needs a rule for when they differ (e.g. 412 unless equal). OpenAPI patched |
| D6-3 | body version only | not required | same | Contradicts the `IM` column, API_CONTRACTS and TEST-023. Not recommended by any source |
| `target` sub-choice | — | — | (i) keep `UNLOCK` · (ii) separate field such as `action` · (iii) separate unlock endpoint | (ii) and (iii) change the frozen path or schema more |

**Blocked:** API-058 implementation and its TEST-023 case. API-058 is also blocked by PA-1 (and by OPEN-R0-02 for PJWT).
**`[OWNER DECISION REQUIRED]`** Choose D6-1, D6-2 or D6-3, and the `UNLOCK` sub-choice. Record it as ERRATA to §7.1 or §7.2.

---

## 8. Remaining R0 blocker / dependency matrix

| ID | What | Decider | Type | Blocks | Can existing docs resolve it? |
|---|---|---|---|---|---|
| D-3 / OPEN-R0-03 | Vendors: secret store, observability backend, email/push (§16.3) | You + security | Owner decision + external vendor accounts | S00 completion (TEST-060, dashboards, exporter); S03-C2b envelope signing keys ("keys in secret store", §9.2); S11 adapters | No |
| D-4 | Staging cloud accounts (AWS incl. KMS, Cloudflare R2, WAF) | You | External accounts | S02 completion (probe p99 on staging, TEST-044), S05 "operating" exit on real KMS, S10 CF-R2 E2E, 7-day soak, Gate 2 | No |
| OPEN-R0-01 | RPO/RTO approval | You (business owner) | Owner decision | R0 exit only | No (proposals exist in [BP] §11.3) |
| OPEN-R0-02 | IdP vendor | You | Owner decision + vendor | PJWT on every platform API (API-056..060, 069), S07 → S08 → S09 → S12 critical path | No |
| OPEN-R0-06 | Retention seed values | Counsel + Compliance Owner | External legal review | WORM COMPLIANCE retention (JOB-008); "before R1 launch" per §16.3, so not an R0 code blocker; R-05 says prod COMPLIANCE starts after review | No |
| OPEN-R0-07 | Super-Admin #2 (distinct human) | You | Governance (a person) | TL-10/TL-12 in production; R0 exit evidence for two-person flows | No |
| PERF-R0-01 | 1 000-burst start refusals (0–999 per round, host-load dependent) vs spike "0 failures" | Architecture Owner | Owner decision | S01 PARTIAL label; S02 pool sizing | Partly: evidence is in BLOCKERS; the reading of ADR-003 item 4 is an owner call |
| CONF-IMPL-R0-02 | Non-auth writes fail open when redis-cache is down | Security / Architecture (you) | Security approval | Nothing in code now; must be closed before release | No: [BP]/LLD are silent on non-auth writes |
| TEST-022 | Idempotency response encryption | Engineering + you (crypto `purpose`, hashed headers = S05 design decisions) | Engineering, then owner decision | S01 completion | **Partly, NEW:** encryption needs S05 CryptoFacade, and S05 can be built locally (see note below). The `purpose` label and header list still need a decision |
| CONF-IMPL-R0-06 | TenantGuard derived behaviours (no tenant row → 403; HEAD as WRITE; matrix load failure → 503; LRU 10 000) | You (ratify) | Owner ratification | Nothing blocked. Code exists (`11e61e0`); ratification removes a `[DERIVED]` label | No |
| d1–d5 | HTTP error mappings (400/405/413/415, If-Match `*`) | You | Owner decision | Nothing blocked now (behaviour implemented as `[DERIVED]`) | No |
| Kill-switch SET race | §5.4.7 plain SET is not version-guarded | You | Optional spec change | Nothing blocked | No |

**NEW: record inconsistency.** Several BLOCKERS / NEXT_ACTIONS entries say S05 / TEST-022 wait on "D-3 / OPEN-R0-03 KMS". But:
- §16.3 OPEN-R0-03 lists email/push, observability, secret store, GSP and e-sign. It does not list KMS.
- KMS is decided: AWS KMS (ADR-010, approved).
- §14.5 `local` and §15.1 tooling specify **LocalStack KMS** in docker-compose and Testcontainers.

So S05 code and integration tests are not vendor-blocked. Only staging/prod KMS needs D-4. The secret store (D-3) is still needed for the S03 envelope keys. It is not needed for tenant HMAC/AUDIT-B keys, which are KMS-wrapped and stored in `control.tenant_keys` (PV-02).

---

## 9. Safe parallel engineering shortlist (nothing started; each needs your explicit go-ahead)

Ranked by critical-path impact, then downstream unblock, then readiness, then ambiguity risk.

| Rank | Task | Why eligible | What it unblocks | Remaining risk / limits | Classification |
|---|---|---|---|---|---|
| 1 | **S05 Crypto core**: KMS adapter, ESDK v2 committing suite, encryption context, blind-index HMAC, CryptoFacade (frozen §20 signatures), migration 0006 (tenant keys, provisioning jobs), TEST-051..054/056 where local | §17 S05 depends on S02. The parts of S02 that S05 consumes are the 0003 tables. §5.4.9 / §5.4.9.1 / ADR-010 are approved. LocalStack KMS is specified (§14.5, §15.1) | S04-C2 AuditFacade (AUDIT-B, KEK-B), TEST-022 encryption half, S06 (S02 + S05), S07 (with OPEN-R0-02), S10 | Needs an eligibility gate first: (a) "key events platform audit" waits on PA-1; (b) PV-01/02 run inside the provisioning saga (S02, JOB-016), so only the steps' service code is eligible; (c) LocalStack support for multi-Region keys / ReplicateKey is NOT VERIFIED; (d) §17 S05 seed "retention" vs 0002 already seeding retention needs a check; (e) exit "A/B/C hierarchy operating" on real KMS needs D-4 | Requires your explicit approval (largest critical-path gain) |
| 2 | **Revert-pipeline demonstration** (S00 closure evidence: a `git revert` PR through protected `main`) | §17 S00 rollback; fully specified | S00 closure item | You must merge the PR. It touches `main` only through the normal protected flow | Requires your approval (and your merge) |
| 3 | **Partition-maintenance pipeline script** (S13 deliverable: monthly, as `migrator`, partitions 12 months ahead with the RLS block), tested on Testcontainers | §6.4 line 2067 specifies it; 0005 exists | S13 item; JOB-022 later | Running it against a real database needs D-4. Scheduling it as CI uses GitHub Actions (available) | Safe to implement on approval; low ambiguity |
| 4 | **Event catalogue metadata constant** (IDs, types, versions, producers, field names; no types) plus the O7 consumer↔job mapping that is already specified (§6 above) | Verbatim LLD data | Shrinks O7 to the unnamed consumers | Low value on its own; does not unblock TEST-067 | Safe; low priority |
| 5 | **Control idempotency store** `ctl:idem:{operatorId}:{key}` on redis-control (§8.2 `[LLD-DECISION]`, §10) | Specified | API-058/060 later | No consumer until PA-1 / d6 / OPEN-R0-02 close: adds an unused component | Requires approval; low priority |

Not eligible now (each named blocker must close first): tenant transitions / approvals (PA-1, genesis, A1, d6); S03-C2a/b (O1, O7, D-3); S04-C2/C3 (S05, A1, S03-C2b); S06 (S05); S07–S09, S12 (OPEN-R0-02); S10 (S05, S06, S03; D-4 for CF-R2); S11 (D-3, S07, S03).

---

## 10. Recommended critical path to `R0 RELEASE GATE PASSED`

**Owner decisions remaining:** PA-1a/b/c, genesis (G-option + values), A1.1–A1.10, O1, O7 (then O2–O6, O8 before S06/S09/S10/S12), d6, PERF-R0-01, CONF-IMPL-R0-02, ratify CONF-IMPL-R0-06, d1–d5, crypto `purpose` + hashed headers (TEST-022).
**External dependencies remaining:** D-3 vendors (secret store, observability, email/push), D-4 staging accounts (AWS incl. KMS, Cloudflare R2), OPEN-R0-02 IdP vendor, OPEN-R0-07 second Super-Admin (a person), OPEN-R0-06 counsel review (before R1 launch; prod WORM COMPLIANCE).
**Engineering remaining:** rest of S02, S03-C2a/b, S04-C2/C3/export, all of S05–S12, S13 verification items, S00 secret store / dashboards / revert demo.
**Testing and staging remaining:** TEST-022/023/026–030/042/044/046 and every S05–S12 test; staging deploy, Gate 2 kill-switch p99 ≤ 5 s over 7 days (TEST-044); 7-day SLO soak.
**Mandatory release gates:** §17 S13: R0 exit criteria + Gates 1, 2, 3, 4, 10, 12, 13 green; 7-day staging SLO green; [BP] §8.1 previous-release defects above severity 2 closed; OPEN-R0-01 approved; OPEN-R0-07 in place for two-person flows.

**Sequence (dependency-based; steps on one line can run in parallel)**

1. **Now, owner, about 1 sitting:** decide PA-1, genesis, A1, d6, O1, O7. Start D-4 account setup and the OPEN-R0-02 / D-3 vendor selections (long lead times).
   **In parallel, engineering (if you approve):** S05 eligibility gate → S05 crypto core on LocalStack.
2. **After the step-1 decisions:** platform audit write path + genesis → TL-01..12, approvals, API-058/059/060 service layer, JOB-009, TEST-042/046/030.
   **In parallel:** S03-C2a schemas + registry seed + TEST-067 → S03-C2b OutboxFacade/inbox. The relay signer needs D-3 keys: build it against a key-provider port now, wire the real store when D-3 lands (needs approval).
3. **After S05 + S03-C2b:** S04-C2 AuditFacade → S04-C3 chainer (A1) → TEST-026; JOB-008 export waits for S10 (WORM adapter) and the D-4 bucket.
   **In parallel:** S06 config and entitlements (S02 + S05).
4. **After OPEN-R0-02:** S07 identity (PJWT/JWT binding, TenantGuard HTTP binding, PV-05/06), then API-056 provisioning saga end to end → S08 → S09.
   **In parallel:** S10 storage (S05, S06, S03; D-4 for CF-R2), S11 notifications (D-3 email/push, S07, S03).
5. S12 workflow (S08, S09, S11).
6. **D-4 staging live:** deploy; TEST-044 7-day kill-switch run; TEST-060 rotation drill; dashboards (D-3).
7. S13: TEST-014/015/018/021/058/069..073, all gates, 7-day SLO soak; OPEN-R0-01 and OPEN-R0-07 closed → **R0 RELEASE GATE PASSED**.

Biggest schedule risks: OPEN-R0-02 (gates S07–S12, the longest chain), D-4 (gates all staging criteria and both 7-day windows), D-3 (gates S03 relay signing and S11).

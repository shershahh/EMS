// LLD-R0-TEST-059 (CI policy, S00-C7): the PR pipeline contains SAST, dependency, container and secret
// scans and the RLS suite, and none of them can be skipped or made non-blocking.
// Source: R0 LLD §15.3 (dependency, security, RLS rows), REQ-R0-055, Blueprint §11.8.
// Built-in `node:test` only (no dependency); the workflow is read as text and split per job and step.
// Whether these jobs are *required* status checks on `main` is a repository ruleset setting and is
// verified outside the repository (ruleset `protect-main`).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');

const workflow = read('.github/workflows/ci.yml');

/** Splits `jobs:` into { id: { header, steps: [{ name, body }] } } using the file's 2/6-space layout. */
function parseJobs(text) {
  const body = text.slice(text.indexOf('\njobs:\n') + '\njobs:\n'.length);
  const jobs = {};
  let job;
  let step;
  for (const line of body.split('\n')) {
    const jobMatch = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      job = { header: '', steps: [] };
      jobs[jobMatch[1]] = job;
      step = undefined;
      continue;
    }
    if (!job) continue;
    const stepMatch = /^ {6}- name: (.+)$/.exec(line);
    if (stepMatch) {
      step = { name: stepMatch[1].trim(), body: '' };
      job.steps.push(step);
    } else if (step) {
      step.body += `${line}\n`;
    } else {
      job.header += `${line}\n`;
    }
  }
  return jobs;
}

const jobs = parseJobs(workflow);
const stepOf = (jobId, name) => {
  const step = jobs[jobId]?.steps.find((s) => s.name === name);
  assert.ok(step, `job "${jobId}" must have step "${name}"`);
  return step;
};
// Folded `>-` scalars: compare on single-spaced text.
const flat = (s) => s.replace(/\s+/g, ' ');

describe('TEST-059 CI policy', () => {
  it('runs on every pull request and on pushes to main', () => {
    assert.match(workflow, /\non:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n/);
  });

  it('keeps the existing quality gates in job "Quality gates"', () => {
    assert.match(jobs.quality?.header ?? '', /name: Quality gates\n/);
    const expected = {
      'Install (frozen lockfile)': 'pnpm install --frozen-lockfile',
      Lint: 'pnpm lint',
      'Lint policy': 'pnpm test:lint-policy',
      'Feature matrix validator tests': 'pnpm test:feature-matrix',
      'Feature matrix (TEST-061)': 'pnpm validate:feature-matrix',
      'Format check': 'pnpm format:check',
      Typecheck: 'pnpm typecheck',
      Build: 'pnpm build',
      'Unit tests': 'pnpm test:unit',
      'Integration tests (Testcontainers)': 'pnpm test:integration',
    };
    for (const [name, command] of Object.entries(expected)) {
      assert.match(stepOf('quality', name).body, new RegExp(`run: ${command}\\n`));
    }
  });

  it('runs the RLS suite inside the integration gate', () => {
    // Vitest's integration project collects test/**/*.int.test.ts in @ems/db.
    assert.match(
      read('packages/db/vitest.config.ts'),
      /include: \['test\/\*\*\/\*\.int\.test\.ts'\]/,
    );
    assert.match(
      read('packages/db/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
    const suite = read('packages/db/test/tenant-isolation.int.test.ts');
    assert.match(suite, /FORCE RLS binds the table owner/);
    assert.match(suite, /cross-tenant access \(forced RLS, no tenant filter in SQL\)/);
  });

  it('runs Gate 1 (TEST-013), role hygiene (TEST-020), the migration runner and the ref seeds inside the integration gate', () => {
    // S01 completion criterion "Gate 1 scanner live" (R0 LLD §17): the scanner runs on every PR.
    const gate1 = read('packages/db/test/gate1.int.test.ts');
    assert.match(gate1, /LLD-R0-TEST-013 Gate 1 RLS scanner/);
    assert.match(gate1, /the migrated schema has zero violations against the reviewed allowlist/);
    assert.match(read('packages/db/test/roles.int.test.ts'), /LLD-R0-TEST-020 role hygiene/);
    assert.match(read('packages/db/test/migrate.int.test.ts'), /S01-C1 migration runner/);
    assert.match(
      read('packages/db/test/ref-seeds.int.test.ts'),
      /S01-C2 migration 0002: ref tables and seeds/,
    );
    assert.match(
      read('packages/db/test/control.int.test.ts'),
      /S02-C1 migration 0003: control plane core/,
    );
    assert.match(
      read('packages/db/test/eventing-tables.int.test.ts'),
      /mutation check: with the policy weakened to USING \(true\)/,
    );
    // S04-C1 (CKPT-R0-S04-C1): migration 0005 audit tables — RLS, immutability triggers, partitions.
    const audit = read('packages/db/test/audit-tables.int.test.ts');
    assert.match(audit, /S04-C1 migration 0005: audit pending, events, chain heads, exports/);
    assert.match(audit, /immutability: the owning role is stopped by the reject_mutation triggers/);
    assert.match(audit, /mutation check: with the audit_events policy weakened to USING \(true\)/);
    // S05-C1 (CKPT-R0-S05-C1): migration 0006 tenant keys + provisioning jobs — grants, constraints.
    const cryptoTables = read('packages/db/test/crypto-tables.int.test.ts');
    assert.match(cryptoTables, /S05-C1 migration 0006: tenant keys, provisioning jobs/);
    assert.match(cryptoTables, /mutation check: an injected grant to app_rw is caught/);
    // S06-C1 (CKPT-R0-S06-C1): migration 0007 config & entitlements — control grants, app RLS.
    const configTables = read('packages/db/test/config-tables.int.test.ts');
    assert.match(configTables, /S06-C1 migration 0007: entitlements, quotas, flags/);
    assert.match(configTables, /mutation check: an injected grant to app_rw is caught/);
    assert.match(configTables, /mutation check: with the policy weakened to USING \(true\)/);
    // S07-C1 (CKPT-R0-S07-C1): migration 0008 identity tables — control grants, app RLS, tenant FK.
    const identityTables = read('packages/db/test/identity-tables.int.test.ts');
    assert.match(identityTables, /S07-C1 migration 0008: persons, person_pii, user_accounts/);
    assert.match(identityTables, /mutation check: an injected grant to app_rw is caught/);
    assert.match(identityTables, /mutation check: with the policy weakened to USING \(true\)/);
    assert.match(identityTables, /composite FK binds person_pii \/ user_accounts to a person/);
    // S08-C1 (CKPT-R0-S08-C1): migration 0009 authz tables — app RLS, tenant FKs, SoD CHECK.
    const authzTables = read('packages/db/test/authz-tables.int.test.ts');
    assert.match(authzTables, /S08-C1 migration 0009: roles, role permissions, role assignments/);
    assert.match(authzTables, /mutation check: with the policy weakened to USING \(true\)/);
    assert.match(authzTables, /incl\. SoD no self-grant/);
    // S09-C1 (CKPT-R0-S09-C1): migration 0010 org tables — app RLS, tenant FKs, parent EXCLUDE.
    const orgTables = read('packages/db/test/org-tables.int.test.ts');
    assert.match(orgTables, /S09-C1 migration 0010: legal entities, org units, parents/);
    assert.match(orgTables, /mutation check: with the policy weakened to USING \(true\)/);
    assert.match(orgTables, /composite FKs bind org data to the SAME tenant/);
    // S10-C1 (CKPT-R0-S10-C1): migration 0011 storage — control grants, app RLS, R0 single provider.
    const storageTables = read('packages/db/test/storage-tables.int.test.ts');
    assert.match(storageTables, /S10-C1 migration 0011: storage providers, tenant storage configs/);
    assert.match(storageTables, /mutation check: an injected grant to app_rw is caught/);
    assert.match(storageTables, /mutation check: with the policy weakened to USING \(true\)/);
    assert.match(storageTables, /incl\. the R0 single-provider rule/);
    // S11-C1 (CKPT-R0-S11-C1): migration 0012 notification tables — app RLS, tenant FKs, dedupe.
    const notificationTables = read('packages/db/test/notification-tables.int.test.ts');
    assert.match(notificationTables, /S11-C1 migration 0012: notification channel configs/);
    assert.match(notificationTables, /mutation check: with the policy weakened to USING \(true\)/);
    assert.match(notificationTables, /composite FKs bind notifications and push subscriptions/);
    // S12-C1 (CKPT-R0-S12-C1): migration 0013 workflow — app RLS, tenant FKs, version freeze, timeline.
    const workflowTables = read('packages/db/test/workflow-tables.int.test.ts');
    assert.match(
      workflowTables,
      /S12-C1 migration 0013: workflow definitions, versions, instances/,
    );
    assert.match(workflowTables, /mutation check: with the policy weakened to USING \(true\)/);
    assert.match(
      workflowTables,
      /a published version is frozen \(EMS_WORKFLOW_VERSION_IMMUTABLE\)/,
    );
    assert.match(workflowTables, /the instance timeline is append-only/);
    for (const file of [
      'gate1',
      'roles',
      'migrate',
      'ref-seeds',
      'control',
      'eventing-tables',
      'audit-tables',
      'crypto-tables',
      'config-tables',
      'identity-tables',
      'authz-tables',
      'org-tables',
      'storage-tables',
      'notification-tables',
      'workflow-tables',
    ])
      assert.doesNotMatch(
        read(`packages/db/test/${file}.int.test.ts`),
        /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/,
      );
  });

  it('runs TEST-068 and the ADR-003 acceptance on the production TenantTx inside the integration gate', () => {
    // S01-C3: TenantTx 5 s abort + I/O guard (LLD-R0-TEST-068) through PgBouncer with the frozen
    // Mode A config; the kernel's integration script generates its test Prisma client first.
    const suite = read('packages/kernel/tenant-tx/test/tenant-tx.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-068 \+ ADR-003 acceptance/);
    assert.match(suite, /aborts at 5 s with SYSTEM_TIMEOUT/);
    assert.match(suite, /I\/O guard throws SYSTEM_IO_IN_TRANSACTION/);
    assert.match(suite, /1 000 concurrent TenantTx/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/kernel/tenant-tx/test/support/stack.ts'),
      /infra\/pgbouncer\/pgbouncer\.ini/,
    );
    assert.match(
      read('packages/kernel/package.json'),
      /"test:integration": "pnpm run generate && vitest run --project integration"/,
    );
  });

  it('runs the PostgreSQL IdempotencyStore adapter suite (R0 LLD §8.3) inside the integration gate', () => {
    // CKPT-R0-IDEM-STORE: app.idempotency_keys as app_rw through PgBouncer Mode A, in TenantTx.
    // Not TEST-022 (blocked on S05 crypto); this pins the persistence half so it cannot silently drop.
    const suite = read('packages/kernel/idempotency/test/idempotency-store.int.test.ts');
    assert.match(suite, /S03 IdempotencyStore adapter \(R0 LLD §8\.3\)/);
    assert.match(suite, /50 simultaneous begins on one key insert exactly once/);
    assert.match(suite, /tenant B's calls never read, complete, release, take over or expire/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
  });

  it('runs TEST-025 (rate limits per tier) against a real redis-cache inside the integration gate', () => {
    // S01-C4a: Blueprint §11.2 tiers, 429 + Retry-After, cache down -> reads open, auth closed.
    const suite = read('apps/api/test/rate-limit.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-025 rate limits per tier/);
    assert.match(suite, /auth endpoints fail closed/);
    assert.match(suite, /redis:7\.4\.7-alpine@sha256:[0-9a-f]{64}/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
  });

  it('runs the S02-C2a TenantGuard suite (TEST-043, TEST-045 mechanism) on real PostgreSQL + redis-control', () => {
    // S02-C2a: capability matrix from the 0003 seed read as platform_ro, kill-switch pub/sub, outages.
    const suite = read('packages/modules/control-plane/test/tenant-guard.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-043 capability matrix/);
    assert.match(suite, /LLD-R0-TEST-045 mechanism/);
    assert.match(suite, /redis:7\.4\.7-alpine@sha256:[0-9a-f]{64}/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/control-plane/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs the S05-C1 crypto suite (TEST-051, TEST-052) on LocalStack KMS + PostgreSQL', () => {
    // S05-C1: ESDK v2 envelope encryption under per-tenant KEK-A / KEK-B and the Class C key.
    const suite = read('packages/modules/crypto/test/crypto-service.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-051 key hierarchy/);
    assert.match(suite, /LLD-R0-TEST-051 decrypt with the wrong tenant context fails/);
    assert.match(suite, /LLD-R0-TEST-052 DEK cache limits honoured/);
    assert.match(suite, /LLD-R0-TEST-052 KMS throttling/);
    assert.match(suite, /localstack\/localstack:4\.9\.2@sha256:[0-9a-f]{64}/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/crypto/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs the S10-C2 storage suite (TEST-047 mechanism, presign rules) on LocalStack S3 + PostgreSQL', () => {
    // S10-C2: IStorageProvider adapter conformance, presign pinning, capability probe incl. Object
    // Lock deny-delete, StorageRouterService on control tables read as platform_ro.
    const suite = read('packages/modules/storage/test/storage-provider.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-047 adapter conformance/);
    assert.match(suite, /PASS with Object Lock deny-delete on a WORM bucket/);
    assert.match(suite, /PUT works only with the pinned content type and SHA-256/);
    assert.match(suite, /S3_SKIP_SIGNATURE_VALIDATION: '0'/);
    assert.match(suite, /localstack\/localstack:4\.9\.2@sha256:[0-9a-f]{64}/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/storage/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs the S06-B1 entitlement suites (TEST-038 bitmap rebuild + fail-closed halves) on PostgreSQL + Redis', () => {
    // S06-B1: bitmap codec/service units and the platform_ro + redis-control integration suite.
    const unit = read('packages/modules/config/test/entitlement-service.test.ts');
    assert.match(unit, /fail closed \(E2\): Redis AND database failing/);
    assert.match(unit, /N concurrent isEnabled on a cold tenant => exactly 1 source load/);
    const suite = read('packages/modules/config/test/entitlement.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-038 halves/);
    assert.match(suite, /fail closed: DB pool ended \+ Redis cold => denied/);
    assert.match(suite, /redis:7\.4\.7-alpine@sha256:[0-9a-f]{64}/);
    for (const text of [unit, suite])
      assert.doesNotMatch(text, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/config/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs the S11-C2a notification suites (TEST-037, TEST-036 request half) on PostgreSQL', () => {
    // S11-C2a: template renderer (escaping, whitelist, locale fallback) and NotificationFacade.request.
    const unit = read('packages/modules/notification/test/template-renderer.test.ts');
    assert.match(unit, /LLD-R0-TEST-037 template escaping \(HTML email escaped by default\)/);
    assert.match(unit, /LLD-R0-TEST-037 variable whitelist/);
    assert.match(unit, /LLD-R0-TEST-037 locale fallback/);
    const suite = read('packages/modules/notification/test/notification-facade.int.test.ts');
    assert.match(suite, /LLD-R0-TEST-036 dedupe/);
    assert.match(suite, /TEST SETUP ONLY \(N1\)/);
    for (const s of [unit, suite])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/notification/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs the S12-C2a workflow graph validator suite (TEST-031) with a fixed seed', () => {
    // S12-C2a: R0 LLD §11.1 publish-time validation rules 1-10 on random and fixed graphs.
    const suite = read('packages/modules/workflow/test/graph-validator.test.ts');
    assert.match(suite, /LLD-R0-TEST-031 workflow validator: random graphs/);
    assert.match(suite, /const SEED = \d+;/);
    assert.match(suite, /rejects a split\/join mismatch/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/workflow/package.json'),
      /"test:unit": "vitest run --project unit"/,
    );
  });

  it('runs the S03-C2a/C2b eventing suites (TEST-017, 062..065, 067) unskipped', () => {
    // S03-C2a: event registry contract (TEST-067); S03-C2b: envelope (TEST-017), relay/inbox (TEST-062,
    // TEST-064), BullMQ + Redis path (TEST-063, TEST-065, TEST-017 to DLQ).
    const contract = read('packages/contracts/test/registry.test.ts');
    assert.match(contract, /TEST-067 registry contract/);
    assert.match(contract, /the committed 0014 files equal the generated output \(no drift\)/);
    const envelope = read('packages/kernel/envelope/test/envelope.test.ts');
    assert.match(envelope, /TEST-017 permanent failures/);
    const relay = read('packages/modules/eventing/test/eventing.int.test.ts');
    assert.match(relay, /relay \(TEST-062\)/);
    assert.match(relay, /crash between publish and ack: no loss/);
    assert.match(relay, /InboxFacade \(TEST-064, TEST-017 end to end\)/);
    const bull = read('packages/modules/eventing/test/bullmq.int.test.ts');
    assert.match(bull, /TEST-065: a handler that always fails is attempted 8 times/);
    assert.match(bull, /TEST-063: a lost work signal is delivered by the sweep within 30 s/);
    assert.match(bull, /TEST-017: an invalid envelope fails permanently on the first attempt/);
    const policy = read('packages/modules/eventing/test/policy.test.ts');
    for (const s of [contract, envelope, relay, bull, policy])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/eventing/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
    assert.match(
      read('packages/contracts/package.json'),
      /"test:unit": "vitest run --project unit"/,
    );
  });

  it('runs the S02-C2b lifecycle, approval and control-relay suites unskipped', () => {
    const unit = read('packages/modules/control-plane/test/lifecycle.test.ts');
    const life = read('packages/modules/control-plane/test/lifecycle.int.test.ts');
    const relay = read('packages/modules/control-plane/test/control-relay.int.test.ts');
    assert.match(unit, /resolveTransition \(§5\.2\.1\)/);
    assert.match(life, /two-person approval \(TEST-046\)/);
    assert.match(life, /rollback: a failure after the status update/);
    assert.match(life, /concurrent approvals of one request: exactly one executes/);
    assert.match(relay, /JOB-003 control relay/);
    assert.match(relay, /replaying an OLD row never lowers the kill-switch status/);
    assert.match(relay, /a blocked head blocks its aggregate/);
    for (const s of [unit, life, relay])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
  });

  it('runs the worker composition suite (JOB-001..007, control relay, DLQ) and EnqueueService unskipped', () => {
    const int = read('apps/worker/test/worker.int.test.ts');
    const unit = read('apps/worker/test/worker.test.ts');
    const enq = read('packages/kernel/enqueue/test/enqueue.test.ts');
    assert.match(int, /control relay: a transition publishes the kill-switch/);
    assert.match(int, /audit chain: staged rows are chained by JOB-006/);
    assert.match(int, /TEST-017: a job without a valid envelope fails permanently/);
    assert.match(int, /JOB-004 cleanup: deletes only expired/);
    assert.match(unit, /verifiedTenant \(TEST-017 at the worker door\)/);
    assert.match(enq, /EnqueueService \(R0 LLD §9\.2\)/);
    for (const x of [int, unit, enq])
      assert.doesNotMatch(x, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('apps/worker/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs the JOB-008 audit export suites (exporter logic, worker end-to-end on S3 Object Lock + KMS) and the S05-C2 crypto adapters unskipped', () => {
    const audit = read('packages/modules/audit/test/audit.int.test.ts');
    const e2e = read('apps/worker/test/export.int.test.ts');
    const secrets = read('packages/modules/crypto/test/tenant-secrets.int.test.ts');
    const jcs = read('packages/modules/crypto/test/jcs.test.ts');
    assert.match(audit, /JOB-008 export \(fake WORM store/);
    assert.match(audit, /tampered chain: nothing is written to WORM/);
    assert.match(
      e2e,
      /exports the chain to the WORM bucket: encrypted under KEK-B, Object Lock COMPLIANCE/,
    );
    assert.match(secrets, /AUDIT-B \/ KEK-B adapters on LocalStack KMS/);
    assert.match(jcs, /JCS \(RFC 8785\)/);
    for (const s of [audit, e2e, secrets, jcs])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
  });

  it('runs the S02 provisioning saga suite (PV-01..06 on PostgreSQL + LocalStack KMS) and the JOB-016 worker path unskipped', () => {
    const saga = read('packages/modules/control-plane/test/provisioning.int.test.ts');
    const e2e = read('apps/worker/test/export.int.test.ts');
    assert.match(saga, /runs PV-01\.\.06 to COMPLETE/);
    assert.match(saga, /concurrent runners of one tenant converge/);
    assert.match(saga, /FAILED_NEEDS_OPERATOR after 8 attempts/);
    assert.match(e2e, /JOB-016: a signed provisioning job is consumed by the worker/);
    for (const s of [saga, e2e])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
  });

  it('runs the S07-C2a token-verifier suite and the platform API (API-056..060, 069) integration suite unskipped', () => {
    const tv = read('packages/modules/identity/test/token-verifier.test.ts');
    const api = read('apps/api/test/platform.int.test.ts');
    assert.match(tv, /AUTH_STEP_UP_REQUIRED/);
    assert.match(api, /API-058 transitions \(d6 resolution\)/);
    assert.match(api, /lock needs a second operator; UNLOCK resolves to the pre-lock state/);
    for (const s of [tv, api])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
  });

  it('runs the S04-C2/C3 audit suites (chainer, platform chain, canonical vectors) unskipped', () => {
    const unit = read('packages/modules/audit/test/canonical.test.ts');
    const int = read('packages/modules/audit/test/audit.int.test.ts');
    assert.match(unit, /S04 canonical audit encoding \(A1\)/);
    assert.match(int, /tenant chainer \(JOB-007\)/);
    assert.match(int, /platform chain \(PA-1 inline, genesis seeded by 0015\)/);
    assert.match(int, /concurrent chainers never assign a seq twice/);
    for (const s of [unit, int])
      assert.doesNotMatch(s, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(
      read('packages/modules/audit/package.json'),
      /"test:integration": "vitest run --project integration"/,
    );
  });

  it('runs TEST-024 (RFC 9457 envelope fuzz) on the real api composition, with a fixed seed', () => {
    // S01-C4d: every error response is a frozen-catalog envelope with 0 leaks.
    const suite = read('apps/api/test/error-envelope.fuzz.test.ts');
    assert.match(suite, /LLD-R0-TEST-024/);
    assert.match(suite, /const SEED = \d+;/);
    assert.match(suite, /createHarness\(\)/);
    assert.doesNotMatch(suite, /\b(?:it|describe)\.(?:skip|todo|only)\b|\bit\.skipIf\b/);
    assert.match(read('apps/api/src/app.ts'), /useGlobalFilters\(new ProblemExceptionFilter/);
  });

  describe('job "Security gates"', () => {
    it('exists', () => {
      assert.match(jobs.security?.header ?? '', /name: Security gates\n/);
    });

    it('detects secrets over the whole git history', () => {
      assert.match(jobs.security.steps[0]?.body ?? '', /fetch-depth: 0\n/);
      const run = flat(stepOf('security', 'Secret detection (gitleaks)').body);
      assert.match(run, /"\$GITLEAKS_IMAGE" git \/repo /);
      assert.match(run, /--exit-code 1/);
      assert.match(run, /--redact/);
    });

    it('runs SAST that fails on high-severity findings', () => {
      const run = flat(stepOf('security', 'SAST (Semgrep)').body);
      assert.match(run, /"\$SEMGREP_IMAGE" semgrep scan /);
      assert.match(run, /--error --severity ERROR/);
      for (const pack of ['p/javascript', 'p/typescript', 'p/nodejs', 'p/github-actions']) {
        assert.ok(run.includes(`--config ${pack}`), `SAST config ${pack}`);
      }
    });

    it('audits dependencies (pnpm audit + SCA), failing on high or critical', () => {
      assert.match(
        stepOf('security', 'Dependency audit (pnpm audit)').body,
        /run: pnpm audit --audit-level high\n/,
      );
      const sca = flat(stepOf('security', 'Dependency SCA (Trivy)').body);
      assert.match(
        sca,
        /"\$TRIVY_IMAGE" fs --scanners vuln --severity HIGH,CRITICAL --exit-code 1 /,
      );
    });

    it('scans container and IaC configuration, failing on high or critical', () => {
      const run = flat(stepOf('security', 'Container and IaC scan (Trivy)').body);
      assert.match(run, /"\$TRIVY_IMAGE" config --severity HIGH,CRITICAL --exit-code 1 /);
    });

    it('checks this policy on every run', () => {
      assert.match(stepOf('security', 'CI policy (TEST-059)').body, /run: pnpm test:ci-policy\n/);
    });

    it('pins every scanner image by sha256 digest', () => {
      for (const name of ['GITLEAKS_IMAGE', 'SEMGREP_IMAGE', 'TRIVY_IMAGE']) {
        assert.match(jobs.security.header, new RegExp(`${name}: \\S+:\\S+@sha256:[0-9a-f]{64}\\n`));
      }
    });
  });

  it('has no way to skip or soften a gate', () => {
    assert.doesNotMatch(workflow, /continue-on-error/);
    assert.doesNotMatch(workflow, /\|\|\s*(true|:|exit 0)/);
    assert.doesNotMatch(workflow, /--exit-code 0|--audit-level (critical|moderate|low|info)/);
    for (const [id, job] of Object.entries(jobs)) {
      assert.doesNotMatch(job.header, /^ {4}if:/m, `job ${id} must not be conditional`);
      for (const step of job.steps) {
        assert.doesNotMatch(step.body, /^ {8}if:/m, `step "${step.name}" must not be conditional`);
      }
    }
  });

  it('suppresses secret findings only by exact fingerprint', () => {
    const entries = read('.gitleaksignore')
      .split('\n')
      .filter((l) => l.trim() !== '' && !l.startsWith('#'));
    assert.ok(entries.length > 0);
    for (const entry of entries) {
      assert.match(entry, /^[0-9a-f]{40}:[^:\s]+:[a-z0-9-]+:\d+$/, `fingerprint: ${entry}`);
    }
  });
});

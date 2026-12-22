// Integration test (needs Docker): JOB-009 `audit.platform.chain_export` (platformChainExportTick ->
// exportPlatformAudit) against REAL PostgreSQL 16 (control.platform_audit_events / _head as control_rw, chain
// appended with appendPlatformAudit) and LocalStack S3 with Object Lock (the production S3StorageProvider +
// wormStoreFromProvider). Asserts NDJSON content, manifest head hash, head-row ledger, write-once idempotency,
// incremental chaining, concurrency, tamper refusal. LocalStack is not proof of real AWS/R2 behaviour.
//
// The second describe ("digit-length boundary") pins a PRODUCT DEFECT: platform-exporter.ts selects
// `seq::text AS seq ... ORDER BY seq`, which PostgreSQL resolves to the OUTPUT (text) column, so rows sort
// lexically ('10' < '9') and any export range crossing a digit-length boundary fails CHAIN_INTEGRITY (GAP).
import { createHash } from 'node:crypto';

import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  GetObjectRetentionCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  AuditExportError,
  appendPlatformAudit,
  verifyChain,
  type ChainLink,
  type PlatformAuditRow,
  type PlatformExportManifest,
} from '@ems/audit';
import { pgControlTx } from '@ems/control-plane';
import { S3StorageProvider } from '@ems/storage';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { wormStoreFromProvider } from '../src/jobs/export-jobs.js';
import { platformChainExportTick } from '../src/jobs/audit/platform-chain-export.js';
import { LOCALSTACK_IMAGE, startPg, type PgInfra } from './support/infra.js';

const REGION = 'ap-south-1';
const CREDS = { accessKeyId: 'test', secretAccessKey: 'test' }; // LocalStack only
const PREFIX = 'platform-audit/';
/** 02:30 IST on 2026-12-16 (export window opens at 02:00 IST). */
const AFTER_2AM_IST = Date.parse('2026-12-15T21:00:00Z');
const BEFORE_2AM_IST = Date.parse('2026-12-15T20:00:00Z');
const GENESIS = '00'.repeat(32);

let localstack: StartedTestContainer;
let endpoint: string;
let s3: S3Client;

/** One isolated platform chain: its own PostgreSQL, its own Object-Lock bucket. */
async function makeRig(bucket: string) {
  const pgi: PgInfra = await startPg();
  const tx = pgControlTx(pgi.pool('control_rw'));
  await s3.send(
    new CreateBucketCommand({
      Bucket: bucket,
      CreateBucketConfiguration: { LocationConstraint: REGION },
      ObjectLockEnabledForBucket: true,
    }),
  );
  const provider = new S3StorageProvider({
    id: `localstack-worm-${bucket}`,
    kind: 'S3',
    endpoint,
    region: REGION,
    forcePathStyle: true,
    bucketMap: { WORM: bucket },
    credentials: CREDS,
    capabilities: { objectLock: true },
  });
  let n = 0;
  const rig = {
    pgi,
    provider,
    bucket,
    async append(count: number) {
      for (let i = 0; i < count; i++) {
        n += 1;
        await tx((t) =>
          appendPlatformAudit(t as never, {
            actorType: 'PLATFORM_OPERATOR',
            actorId: 'op-1',
            action: 'tenant.state.change',
            resourceType: 'tenant',
            resourceId: `res-${String(n)}`,
            detail: { n },
            correlationId: `corr-${String(n)}`,
            sourceIp: '198.51.100.7',
          }),
        );
      }
    },
    newTick: (
      now = AFTER_2AM_IST,
      o: { mode?: 'COMPLIANCE' | 'GOVERNANCE'; chunkRows?: number } = {},
    ) =>
      platformChainExportTick({
        tx: tx as never,
        store: wormStoreFromProvider(provider),
        wormMode: o.mode ?? 'COMPLIANCE',
        ...(o.chunkRows !== undefined ? { chunkRows: o.chunkRows } : {}),
        now: () => now,
      }),
    async head() {
      return (
        await pgi.admin.query<{ last_seq: string; last_exported_seq: string; last_hash: string }>(
          `SELECT last_seq::text, last_exported_seq::text, encode(last_hash,'hex') AS last_hash
             FROM control.platform_audit_head WHERE id = 1`,
        )
      ).rows[0]!;
    },
    async objects(): Promise<string[]> {
      const out = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: PREFIX }));
      return (out.Contents ?? []).map((o) => o.Key!).sort();
    },
    async getObject(key: string): Promise<Buffer> {
      const out = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: key.replace(/^WORM\//, '') }),
      );
      return Buffer.from(await out.Body!.transformToByteArray());
    },
    async hashOfSeq(seq: number) {
      return (
        await pgi.admin.query<{ h: string }>(
          `SELECT encode(hash,'hex') AS h FROM control.platform_audit_events WHERE seq = $1`,
          [seq],
        )
      ).rows[0]!.h;
    },
  };
  return rig;
}
type Rig = Awaited<ReturnType<typeof makeRig>>;

const links = (nd: Buffer): ChainLink<PlatformAuditRow>[] =>
  nd
    .toString('utf8')
    .trim()
    .split('\n')
    .map((l) => {
      const { prev_hash, hash, ...row } = JSON.parse(l) as Record<string, unknown>;
      return { row, prev_hash, hash } as unknown as ChainLink<PlatformAuditRow>;
    });
const keyOf = (from: number, to: number, ext: string) =>
  `WORM/platform-audit/${String(from).padStart(12, '0')}-${String(to).padStart(12, '0')}.${ext}`;

beforeAll(async () => {
  localstack = await new GenericContainer(LOCALSTACK_IMAGE)
    .withEnvironment({ SERVICES: 's3' })
    .withExposedPorts(4566)
    .withWaitStrategy(Wait.forLogMessage('Ready.'))
    .start();
  endpoint = `http://${localstack.getHost()}:${String(localstack.getMappedPort(4566))}`;
  s3 = new S3Client({ region: REGION, endpoint, credentials: CREDS, forcePathStyle: true });
}, 300_000);
afterAll(async () => {
  s3?.destroy();
  await localstack?.stop();
});

describe('JOB-009 platform audit chain export on real PostgreSQL + LocalStack S3 Object Lock', () => {
  let r: Rig;
  beforeAll(async () => {
    r = await makeRig('ems-test-worm');
  }, 240_000);
  afterAll(async () => {
    await r?.pgi.stop();
  });

  it('empty chain: nothing exported, no objects, head untouched', async () => {
    expect(await r.newTick()()).toEqual([]);
    expect(await r.objects()).toEqual([]);
    expect(await r.head()).toMatchObject({
      last_seq: '0',
      last_exported_seq: '0',
      last_hash: GENESIS,
    });
  });

  it('before 02:00 IST the tick exports nothing even with rows pending', async () => {
    await r.append(2);
    expect(await r.newTick(BEFORE_2AM_IST)()).toEqual([]);
    expect(await r.objects()).toEqual([]);
    expect((await r.head()).last_exported_seq).toBe('0');
  });

  it('exports the chain: NDJSON verifies from genesis, manifest carries the head hash and object sha256, head ledger advances, Object Lock applied', async () => {
    await r.append(3); // 5 rows total
    const results = await r.newTick()();
    expect(results).toEqual([
      { exported: true, fromSeq: 1, toSeq: 5, objectKey: keyOf(1, 5, 'ndjson') },
    ]);
    expect(await r.objects()).toEqual([
      'platform-audit/000000000001-000000000005.manifest.json',
      'platform-audit/000000000001-000000000005.ndjson',
    ]);

    const nd = await r.getObject(keyOf(1, 5, 'ndjson'));
    const chain = links(nd);
    expect(chain.map((l) => l.row.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(chain[0]!.prev_hash).toBe(GENESIS);
    expect(chain[0]!.row).toMatchObject({
      actor_type: 'PLATFORM_OPERATOR',
      actor_id: 'op-1',
      action: 'tenant.state.change',
      source_ip: '198.51.100.7',
      detail: { n: 1 },
    });
    const v = verifyChain(chain);
    expect(v).toMatchObject({ ok: true, checked: 5 });
    expect(v.headHash).toBe(await r.hashOfSeq(5));
    // NDJSON: one object per line, keys sorted, trailing newline
    expect(nd.toString().endsWith('\n')).toBe(true);
    const keys = Object.keys(JSON.parse(nd.toString().split('\n')[0]!) as object);
    expect(keys).toEqual([...keys].sort());

    const manifest = JSON.parse(
      (await r.getObject(keyOf(1, 5, 'manifest.json'))).toString(),
    ) as PlatformExportManifest;
    expect(manifest).toEqual({
      version: 1,
      chain: 'platform',
      from_seq: 1,
      to_seq: 5,
      rows: 5,
      prev_hash: GENESIS,
      head_hash: await r.hashOfSeq(5),
      sha256: createHash('sha256').update(nd).digest('hex'),
    });
    expect((await r.head()).last_exported_seq).toBe('5');

    // Object Lock: COMPLIANCE retention = ref.retention_policies('platform_security_audit') = 7 years
    const objKey = 'platform-audit/000000000001-000000000005.ndjson';
    const ret = await s3.send(new GetObjectRetentionCommand({ Bucket: r.bucket, Key: objKey }));
    expect(ret.Retention?.Mode).toBe('COMPLIANCE');
    expect(ret.Retention!.RetainUntilDate!.getUTCFullYear()).toBe(new Date().getUTCFullYear() + 7);
    const obj = await s3.send(new GetObjectCommand({ Bucket: r.bucket, Key: objKey }));
    await expect(
      s3.send(
        new DeleteObjectCommand({ Bucket: r.bucket, Key: objKey, VersionId: obj.VersionId! }),
      ),
    ).rejects.toThrow();
  });

  it('idempotent re-run: a same-day second tick and a fresh tick (restart) export nothing and write no objects', async () => {
    const before = await r.objects();
    const tick = r.newTick();
    expect(await tick()).toEqual([]); // nothing pending
    expect(await tick()).toEqual([]); // already done today
    expect(await r.newTick()()).toEqual([]); // "restart"
    expect(await r.objects()).toEqual(before);
    expect((await r.head()).last_exported_seq).toBe('5');
  });

  it('is incremental: new rows export as the next range, chained from the previous export head', async () => {
    await r.append(3); // seq 6..8
    const results = await r.newTick()();
    expect(results.map((x) => [x.exported, x.fromSeq, x.toSeq])).toEqual([[true, 6, 8]]);
    const chain = links(await r.getObject(results[0]!.objectKey!));
    expect(chain[0]!.prev_hash).toBe(await r.hashOfSeq(5));
    expect(verifyChain(chain, Buffer.from(await r.hashOfSeq(5), 'hex'), 6).ok).toBe(true);
    const m = JSON.parse(
      (await r.getObject(keyOf(6, 8, 'manifest.json'))).toString(),
    ) as PlatformExportManifest;
    expect(m).toMatchObject({ from_seq: 6, to_seq: 8, rows: 3, prev_hash: await r.hashOfSeq(5) });
    expect(m.head_hash).toBe((await r.head()).last_hash);
    expect((await r.head()).last_exported_seq).toBe('8');
  });

  it('a tampered pending row is refused: CHAIN_INTEGRITY, no objects written, head not advanced; repaired chain then exports', async () => {
    await r.append(1); // seq 9
    // control_rw cannot update (immutable); tamper as the superuser with the guard trigger disabled
    await r.pgi.admin.query('ALTER TABLE control.platform_audit_events DISABLE TRIGGER USER');
    await r.pgi.admin.query(
      `UPDATE control.platform_audit_events SET detail = '{"n": 999}'::jsonb WHERE seq = 9`,
    );
    await r.pgi.admin.query('ALTER TABLE control.platform_audit_events ENABLE TRIGGER USER');
    const before = await r.objects();
    await expect(r.newTick()()).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof AuditExportError &&
        e.code === 'CHAIN_INTEGRITY' &&
        /seq 9: HASH/.test(e.message),
    );
    expect(await r.objects()).toEqual(before);
    expect((await r.head()).last_exported_seq).toBe('8');
    // repair (original detail of seq k is {"n": k})
    await r.pgi.admin.query('ALTER TABLE control.platform_audit_events DISABLE TRIGGER USER');
    await r.pgi.admin.query(
      `UPDATE control.platform_audit_events SET detail = jsonb_build_object('n', seq) WHERE seq = 9`,
    );
    await r.pgi.admin.query('ALTER TABLE control.platform_audit_events ENABLE TRIGGER USER');
  });

  it('two concurrent exporters over the same pending row: exactly one records the export, head advances once', async () => {
    const [a, b] = await Promise.all([r.newTick()(), r.newTick()()]);
    const flat = [...a, ...b];
    expect(flat.filter((x) => x.exported)).toHaveLength(1);
    for (const x of flat.filter((y) => !y.exported)) expect(x.skipped).toBe('CONCURRENT');
    expect((await r.head()).last_exported_seq).toBe('9');
    const chain = links(await r.getObject(keyOf(9, 9, 'ndjson')));
    expect(verifyChain(chain, Buffer.from(await r.hashOfSeq(8), 'hex'), 9).ok).toBe(true);
  });

  it('a differing pre-existing WORM object is a conflict, not an overwrite (write-once); head not advanced', async () => {
    await r.append(1); // seq 10 (single pending row: no digit-length crossing)
    const key = keyOf(10, 10, 'ndjson');
    const planted = Buffer.from('not the export\n');
    await r.provider.putObject(key, planted, {
      sha256: createHash('sha256').update(planted).digest(),
      contentType: 'application/x-ndjson',
      contentLength: planted.length,
      metadata: {},
      retention: { mode: 'GOVERNANCE', retainUntil: new Date(Date.now() + 86_400_000) },
    });
    await expect(r.newTick()()).rejects.toSatisfy(
      (e: unknown) => e instanceof AuditExportError && e.code === 'OBJECT_CONFLICT',
    );
    expect((await r.getObject(key)).toString()).toBe('not the export\n');
    expect((await r.head()).last_exported_seq).toBe('9');
  });
});

describe.each([
  { name: 'one contiguous range 1..12', bucket: 'ems-test-worm-x1', chunkRows: undefined },
  { name: 'three chunks of 4 (1-4, 5-8, 9-12)', bucket: 'ems-test-worm-x2', chunkRows: 4 },
])(
  'JOB-009 12 pending rows cross the seq 9 -> 10 digit-length boundary [PRODUCT DEFECT regression]: $name',
  ({ bucket, chunkRows }) => {
    let r: Rig;
    beforeAll(async () => {
      r = await makeRig(bucket);
      await r.append(12);
    }, 240_000);
    afterAll(async () => {
      await r?.pgi.stop();
    });

    it('exports them contiguously and the exported chain verifies', async () => {
      const results = await r.newTick(AFTER_2AM_IST, chunkRows ? { chunkRows } : {})();
      const ranges = chunkRows
        ? [
            [1, 4],
            [5, 8],
            [9, 12],
          ]
        : [[1, 12]];
      expect(results.map((x) => [x.fromSeq, x.toSeq])).toEqual(ranges);
      expect(results.every((x) => x.exported)).toBe(true);
      expect((await r.head()).last_exported_seq).toBe('12');
      let prev = GENESIS;
      for (const [from, to] of ranges) {
        const chain = links(await r.getObject(keyOf(from!, to!, 'ndjson')));
        expect(chain.map((l) => l.row.seq)).toEqual(
          Array.from({ length: to! - from! + 1 }, (_, i) => from! + i),
        );
        expect(verifyChain(chain, Buffer.from(prev, 'hex'), from!).ok).toBe(true);
        prev = chain[chain.length - 1]!.hash;
      }
      expect(prev).toBe(await r.hashOfSeq(12));
    });
  },
);

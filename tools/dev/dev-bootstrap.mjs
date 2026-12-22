// Idempotent local-development bootstrap (DEV ONLY). Mirrors the setup the integration harnesses prove
// (apps/api/test/tenant-compose.int.test.ts, apps/worker/test/export.int.test.ts):
//   1. cluster roles (packages/db/bootstrap, once) + throwaway LOGIN passwords, 2. migrations as `migrator`,
//   3. KMS platform Class C key + alias, 4. S3 buckets (WORM bucket with Object Lock), 5. storage provider row,
//   6. platform operators (owner + a second SUPER_ADMIN so two-person approvals are possible), 7. `.env.dev`.
// Prerequisite: docker compose -f tools/dev/docker-compose.dev.yml up -d --wait ; pnpm build
// Usage: node tools/dev/dev-bootstrap.mjs   (env: DEV_OWNER_EMAIL, DEV_APPROVER_EMAIL, DEV_PG_URL, DEV_LOCALSTACK_URL)
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DATA_DIR, ENV_FILE, formatEnv, importFrom, readEnvFile, uuidv7, waitFor } from './lib.mjs';

const env = process.env;
const REGION = 'ap-south-1';
const EMS_ENV = 'local';
const PG_ADMIN = env.DEV_PG_URL ?? 'postgresql://postgres:ems-dev-superuser@127.0.0.1:15433/ems';
const PG_HOST = new URL(PG_ADMIN);
const LOCALSTACK = env.DEV_LOCALSTACK_URL ?? 'http://127.0.0.1:4566';
const OWNER_EMAIL = env.DEV_OWNER_EMAIL ?? 'owner@example.test';
const APPROVER_EMAIL = env.DEV_APPROVER_EMAIL ?? 'approver@example.test';
const OWNER_SUB = 'dev-platform-owner';
const APPROVER_SUB = 'dev-platform-approver';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'];
const BUCKETS = {
  A: 'ems-dev-a',
  B: 'ems-dev-b',
  PUBLIC: 'ems-dev-public',
  QUARANTINE: 'ems-dev-quarantine',
  WORM: 'ems-dev-worm',
};
const CREDS = { accessKeyId: 'test', secretAccessKey: 'test' };

const prev = readEnvFile();
const secret = (key, make) => prev[key] ?? make();
const hex = () => randomBytes(18).toString('hex');

const pg = (await importFrom('apps/worker', 'pg')).default;
const { migrateUp, CLUSTER_BOOTSTRAP_FILE } = await importFrom('apps/worker', '@ems/db');
const { KMS } = await importFrom('apps/worker', '@aws-sdk/client-kms');
const s3sdk = await importFrom('apps/worker', '@aws-sdk/client-s3');

const passwords = Object.fromEntries(
  ROLES.map((r) => [r, secret(`DEV_PG_PW_${r.toUpperCase()}`, hex)]),
);
const roleUrl = (role) =>
  `postgresql://${role}:${passwords[role]}@${PG_HOST.hostname}:${PG_HOST.port}${PG_HOST.pathname}`;

// ---- 1-2. roles + migrations
console.log('postgres: waiting');
const admin = await waitFor('postgres', async () => {
  const c = new pg.Client({ connectionString: PG_ADMIN });
  try {
    await c.connect();
    return c;
  } catch (e) {
    await c.end().catch(() => undefined);
    throw e;
  }
});
try {
  const exists = await admin.query(`SELECT 1 FROM pg_roles WHERE rolname = 'migrator'`);
  if (exists.rowCount === 0) {
    await admin.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    console.log('postgres: cluster roles created');
  }
  for (const r of ROLES) await admin.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
} finally {
  await admin.end();
}
const mig = await migrateUp(roleUrl('migrator'));
const applied = mig.applied.join(',');
console.log(`postgres: migrations applied [${applied}] current=${String(mig.current)}`);

// ---- 3. KMS platform Class C key (alias per crypto/infrastructure/kms-aws.ts classCAlias)
const kms = new KMS({ region: REGION, endpoint: LOCALSTACK, credentials: CREDS });
await waitFor('localstack kms', () => kms.listAliases({}));
const alias = `alias/ems/${EMS_ENV}/platform/class-c`;
const aliases = (await kms.listAliases({})).Aliases ?? [];
if (aliases.some((a) => a.AliasName === alias)) console.log(`kms: ${alias} present`);
else {
  const k = await kms.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
  await kms.createAlias({ AliasName: alias, TargetKeyId: k.KeyMetadata.Arn });
  console.log(`kms: created ${alias}`);
}
kms.destroy();

// ---- 4. S3 buckets (WORM bucket with Object Lock)
const s3 = new s3sdk.S3Client({
  region: REGION,
  endpoint: LOCALSTACK,
  credentials: CREDS,
  forcePathStyle: true,
});
for (const [purpose, Bucket] of Object.entries(BUCKETS)) {
  try {
    await s3.send(
      new s3sdk.CreateBucketCommand({
        Bucket,
        CreateBucketConfiguration: { LocationConstraint: REGION },
        ...(purpose === 'WORM' ? { ObjectLockEnabledForBucket: true } : {}),
      }),
    );
    console.log(`s3: created ${Bucket}`);
  } catch (e) {
    if (!/BucketAlreadyOwnedByYou|BucketAlreadyExists/.test(`${e.name} ${e.Code}`)) throw e;
    console.log(`s3: ${Bucket} present`);
  }
}
// The capability probe (JOB-021, LLD §5.4.10) requires >= 1 enabled lifecycle rule on the QUARANTINE bucket
// (7-day expiry). Idempotent: PutBucketLifecycleConfiguration replaces the configuration.
await s3.send(
  new s3sdk.PutBucketLifecycleConfigurationCommand({
    Bucket: BUCKETS.QUARANTINE,
    LifecycleConfiguration: {
      Rules: [
        {
          ID: 'quarantine-expiry-7d',
          Status: 'Enabled',
          Filter: { Prefix: '' },
          Expiration: { Days: 7 },
        },
      ],
    },
  }),
);
console.log(`s3: lifecycle rule set on ${BUCKETS.QUARANTINE}`);
s3.destroy();

// ---- 5-6. storage provider (probe PASS + WORM-capable, as the harnesses insert it) and platform operators
const control = new pg.Client({ connectionString: roleUrl('control_rw') });
await control.connect();
try {
  await control.query(
    `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map, credentials_ref, india_region, probe_status, worm_capable)
     VALUES ('s3-aps1-main','S3',$1,$2,true,$3,'ref/local',true,'PASS',true)
     ON CONFLICT (id) DO UPDATE SET endpoint = EXCLUDED.endpoint, bucket_map = EXCLUDED.bucket_map`,
    [LOCALSTACK, REGION, JSON.stringify(BUCKETS)],
  );
  // DEV ONLY: the flag registry is empty in a fresh database (production seeding is an open owner decision), and
  // the SCIM-token API (API-012) looks up this code-defined flag, so register it for local runs.
  await control.query(
    `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
     VALUES ('identity.enterprise_sso','Enterprise SSO / SCIM provisioning (dev default: on)','BOOLEAN','true'::jsonb,'identity')
     ON CONFLICT (key) DO NOTHING`,
  );
  const operators = [
    [OWNER_SUB, OWNER_EMAIL],
    [APPROVER_SUB, APPROVER_EMAIL],
  ];
  for (const [sub, name] of operators) {
    const roles = '{SUPER_ADMIN}';
    await control.query(
      `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status)
       VALUES ($1,$2,$3,$4,'ACTIVE')
       ON CONFLICT (idp_subject) DO UPDATE SET display_name = EXCLUDED.display_name, roles = EXCLUDED.roles, status = 'ACTIVE'`,
      [uuidv7(), sub, name, roles],
    );
  }
} finally {
  await control.end();
}
console.log(`postgres: storage provider + platform operators (${OWNER_SUB}, ${APPROVER_SUB})`);

// ---- 7. identities file for the dev IdP (the second platform persona) and .env.dev
mkdirSync(join(DATA_DIR, 'idp'), { recursive: true });
const identitiesFile = join(DATA_DIR, 'identities.json');
const approver = {
  sub: APPROVER_SUB,
  kind: 'platform',
  email: APPROVER_EMAIL,
  name: 'Platform approver (SUPER_ADMIN, 2nd person)',
};
writeFileSync(identitiesFile, JSON.stringify([approver], null, 2));

const redis = (port, db) => `redis://127.0.0.1:${port}/${db}`;
const idp = 'http://localhost:4010';
const WEB = 'http://localhost:5173';
const out = {
  EMS_ENV,
  HOST: '127.0.0.1',
  PORT: '3000',
  LOG_LEVEL: 'info',
  DATABASE_URL: roleUrl('app_rw'),
  PLATFORM_RO_DATABASE_URL: roleUrl('platform_ro'),
  CONTROL_RW_DATABASE_URL: roleUrl('control_rw'),
  REDIS_QUEUE_URL: redis(6380, 0),
  REDIS_CONTROL_URL: redis(6381, 0),
  REDIS_CACHE_URL: redis(6382, 0),
  JOB_ENVELOPE_KEYRING_JSON: secret('JOB_ENVELOPE_KEYRING_JSON', () =>
    JSON.stringify({ active: 'k1', keys: { k1: randomBytes(32).toString('base64') } }),
  ),
  KMS_REGION: REGION,
  KMS_ENDPOINT: LOCALSTACK,
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_REGION: REGION,
  STORAGE_LOCAL_ACCESS_KEY_ID: 'test',
  STORAGE_LOCAL_SECRET_ACCESS_KEY: 'test',
  IDP_MODE: 'oidc',
  TENANT_OIDC_ISSUER: `${idp}/tenant`,
  TENANT_OIDC_AUDIENCE: 'ems-api',
  TENANT_OIDC_CLIENT_ID: 'ems-web',
  AUTH_REDIRECT_URIS: `${WEB}/`,
  PLATFORM_OIDC_ISSUER: `${idp}/platform`,
  PLATFORM_OIDC_AUDIENCE: 'ems-platform-api',
  PLATFORM_OIDC_JWKS_URL: `${idp}/platform/jwks.json`,
  IDP_WEBHOOK_SECRETS: secret('IDP_WEBHOOK_SECRETS', () => randomBytes(24).toString('hex')),
  EMAIL_MODE: 'capture',
  WEBPUSH_MODE: 'capture',
  WORKER_ID: 'worker-dev',
  // dev IdP (apps/dev-idp) and the HttpIdpManagement adapter
  DEV_IDP_PORT: '4010',
  DEV_IDP_ORIGIN: idp,
  DEV_IDP_MANAGEMENT_TOKEN: secret('DEV_IDP_MANAGEMENT_TOKEN', () =>
    randomBytes(24).toString('hex'),
  ),
  DEV_IDP_MANAGEMENT_URL: `${idp}/management/v1`,
  DEV_IDP_DATA_DIR: join(DATA_DIR, 'idp'),
  DEV_IDP_IDENTITIES_FILE: identitiesFile,
  DEV_IDP_REDIRECT_URIS: `${WEB}/`,
  DEV_PLATFORM_OWNER_SUBJECT: OWNER_SUB,
  DEV_OWNER_EMAIL: OWNER_EMAIL,
  LOCAL_IDP_PRIVATE_KEY_PEM: secret('LOCAL_IDP_PRIVATE_KEY_PEM', () =>
    generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString(),
  ),
  // web (Vite) - the API is reached through the dev proxy of tools/dev/vite.dev.config.mjs (same origin, no CORS)
  VITE_OIDC_AUTHORIZE_URL: `${idp}/tenant/authorize`,
  VITE_OIDC_CLIENT_ID: 'ems-web',
  // stable secrets kept across re-runs
  ...Object.fromEntries(ROLES.map((r) => [`DEV_PG_PW_${r.toUpperCase()}`, passwords[r]])),
};
writeFileSync(ENV_FILE, formatEnv(out), { mode: 0o600 });

console.log(`
.env.dev written: ${ENV_FILE}
  web (tenant console)       ${WEB}/
  platform console           ${WEB}/ (platform screen; paste a token from ${idp}/platform/console-token)
  platform token page        ${idp}/platform/console-token
  dev IdP                    ${idp}/
  api                        http://127.0.0.1:3000
Owner persona: ${OWNER_EMAIL} (platform SUPER_ADMIN, sub ${OWNER_SUB}); second approver persona: ${APPROVER_EMAIL}`);

// Entry point of the DEV-ONLY identity provider. Refuses to start in a production-like environment.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createDevIdp } from './server.js';
import type { DevIdentity } from './state.js';

const env = process.env;
const PROD_LIKE = new Set(['production', 'prod', 'staging', 'stage']);
if (
  PROD_LIKE.has((env['EMS_ENV'] ?? '').toLowerCase()) ||
  PROD_LIKE.has((env['NODE_ENV'] ?? '').toLowerCase())
) {
  console.error('dev-idp: refusing to start - this server is for local development only.');
  process.exit(1);
}

const need = (k: string): string => {
  const v = env[k];
  if (v === undefined || v === '') {
    console.error(`dev-idp: ${k} is required`);
    process.exit(1);
  }
  return v;
};

const port = Number(env['DEV_IDP_PORT'] ?? 4010);
const host = env['DEV_IDP_HOST'] ?? '127.0.0.1';
const origin = env['DEV_IDP_ORIGIN'] ?? `http://localhost:${String(port)}`;
const dataDir = resolve(env['DEV_IDP_DATA_DIR'] ?? '.dev-idp-data');
mkdirSync(dataDir, { recursive: true });

function signingKey(): string {
  const fromEnv = env['LOCAL_IDP_PRIVATE_KEY_PEM'];
  if (fromEnv !== undefined && fromEnv !== '')
    return fromEnv.includes('\n') ? fromEnv : fromEnv.replace(/\\n/g, '\n');
  const file = join(dataDir, 'signing-key.pem');
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
  writeFileSync(file, pem, { mode: 0o600 });
  return pem;
}

function seed(): DevIdentity[] {
  const owner: DevIdentity = {
    sub: env['DEV_PLATFORM_OWNER_SUBJECT'] ?? 'dev-platform-owner',
    kind: 'platform',
    email: env['DEV_OWNER_EMAIL'] ?? 'owner@example.test',
    name: 'Platform owner (SUPER_ADMIN)',
  };
  const file = env['DEV_IDP_IDENTITIES_FILE'];
  const extra =
    file !== undefined && file !== ''
      ? (JSON.parse(readFileSync(file, 'utf8')) as DevIdentity[])
      : [];
  return [owner, ...extra];
}

const idp = createDevIdp({
  origin,
  tenantAudience: env['DEV_IDP_TENANT_AUDIENCE'] ?? env['TENANT_OIDC_AUDIENCE'] ?? 'ems-api',
  platformAudience:
    env['DEV_IDP_PLATFORM_AUDIENCE'] ?? env['PLATFORM_OIDC_AUDIENCE'] ?? 'ems-platform-api',
  clientId: env['DEV_IDP_CLIENT_ID'] ?? env['TENANT_OIDC_CLIENT_ID'] ?? 'ems-web',
  redirectUris: (env['DEV_IDP_REDIRECT_URIS'] ?? 'http://localhost:5173/')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== ''),
  managementToken: need('DEV_IDP_MANAGEMENT_TOKEN'),
  stateFile: join(dataDir, 'state.json'),
  privateKeyPem: signingKey(),
  seed: seed(),
});

idp.server.listen(port, host, () => {
  const t = idp.issuer('tenant');
  const p = idp.issuer('platform');
  console.log(`dev-idp listening on http://${host}:${String(port)} (tenant ${t}, platform ${p})`);
});
for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, () => idp.server.close(() => process.exit(0)));
}

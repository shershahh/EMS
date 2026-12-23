// Shared helpers of the local-development tooling (tools/dev). DEV ONLY: nothing here is used by the product.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEV_DIR = join(ROOT, 'tools', 'dev');
export const ENV_FILE = join(DEV_DIR, '.env.dev');
export const DATA_DIR = join(DEV_DIR, '.data');

/** Dependencies are resolved from the workspace package that declares them (no root-level install of pg / aws-sdk). */
export async function importFrom(pkgDir, name) {
  const req = createRequire(pathToFileURL(join(ROOT, pkgDir, 'package.json')).href);
  return import(pathToFileURL(req.resolve(name)).href);
}

/** `.env.dev` format: KEY=value per line; a value starting with `"` is a JSON string (used for multi-line PEM). */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    const v = m[2];
    out[m[1]] = v.startsWith('"') ? JSON.parse(v) : v;
  }
  return out;
}

export function formatEnv(env) {
  return (
    Object.entries(env)
      .map(([k, v]) => `${k}=${/[\n"]/.test(v) ? JSON.stringify(v) : v}`)
      .join('\n') + '\n'
  );
}

export function readEnvFile() {
  return existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
}

export function uuidv7() {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function waitFor(what, fn, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error(`${what} not ready after ${String(timeoutMs)} ms: ${last?.message ?? last}`);
}

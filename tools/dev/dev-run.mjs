// Starts the whole local stack from tools/dev/.env.dev (DEV ONLY): dev IdP, api, worker, vite web.
// Prerequisites: docker compose up (tools/dev/docker-compose.dev.yml), `pnpm build`, `node tools/dev/dev-bootstrap.mjs`.
// Usage: node tools/dev/dev-run.mjs [idp] [api] [worker] [web]   (default: all four). Ctrl-C stops what it started.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ENV_FILE, ROOT, readEnvFile } from './lib.mjs';

if (!existsSync(ENV_FILE)) {
  console.error('tools/dev/.env.dev is missing: run `node tools/dev/dev-bootstrap.mjs` first.');
  process.exit(1);
}
const fileEnv = readEnvFile();
const env = { ...process.env, ...fileEnv, EMS_ENV: 'local', NODE_ENV: 'development' };

const SERVICES = {
  idp: { cwd: ROOT, args: [join(ROOT, 'apps/dev-idp/dist/main.js')] },
  api: { cwd: join(ROOT, 'apps/api'), args: [join(ROOT, 'apps/api/dist/main.js')] },
  worker: { cwd: join(ROOT, 'apps/worker'), args: [join(ROOT, 'apps/worker/dist/main.js')] },
  web: {
    cwd: join(ROOT, 'apps/web'),
    args: [
      join(ROOT, 'apps/web/node_modules/vite/bin/vite.js'),
      '--config',
      join(ROOT, 'tools/dev/vite.dev.config.mjs'),
    ],
  },
};
const wanted = process.argv.slice(2).filter((a) => a in SERVICES);
const names = wanted.length > 0 ? wanted : Object.keys(SERVICES);

const children = [];
for (const name of names) {
  const s = SERVICES[name];
  const child = spawn(process.execPath, s.args, {
    cwd: s.cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = `[${name}] `;
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (d) => {
      for (const line of String(d).split('\n')) if (line !== '') console.log(tag + line);
    });
  }
  child.on('exit', (code) => console.log(`${tag}exited (${String(code)})`));
  children.push(child);
}
const stop = () => {
  for (const c of children) if (c.exitCode === null) c.kill();
};
process.on('SIGINT', () => {
  stop();
  setTimeout(() => process.exit(0), 500);
});
process.on('SIGTERM', stop);

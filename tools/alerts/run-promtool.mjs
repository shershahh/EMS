// Runs `promtool check rules` and `promtool test rules` on infra/alerts with the digest-pinned Prometheus image
// (docker is required, as for the integration suites). LLD-R0-TEST-058.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

export const PROMETHEUS_IMAGE =
  'prom/prometheus:v3.5.0@sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996';
const dir = resolve(import.meta.dirname, '..', '..', 'infra', 'alerts');

export function promtool(args) {
  const r = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--entrypoint',
      'promtool',
      '-v',
      `${dir}:/rules:ro`,
      '-w',
      '/rules',
      PROMETHEUS_IMAGE,
      ...args,
    ],
    { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } },
  );
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

if (import.meta.main) {
  let failed = false;
  for (const args of [
    ['check', 'rules', 'ems-r0.rules.yml'],
    ['test', 'rules', 'ems-r0.rules.test.yml'],
  ]) {
    const r = promtool(args);
    process.stdout.write(r.out);
    if (r.status !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

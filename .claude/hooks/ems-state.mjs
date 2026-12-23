// Shared helpers: active release + execution-state staleness. Release-independent: nothing here names a release.
// The active release is read from the single line in CLAUDE.md "Current implementation target: <REL>".
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const EXCLUDE =
  /^(Docs\/execution\/|\.claude\/|CLAUDE\.md$|\.gitignore$)|(^|\/)(node_modules|dist|\.turbo)\//;

export const readText = (root, p) => {
  try {
    return readFileSync(join(root, p), 'utf8');
  } catch {
    return '';
  }
};

export const git = (root, args) => {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

export function activeRelease(root) {
  return (
    readText(root, 'CLAUDE.md').match(
      /Current implementation target:\*{0,2}\s*([A-Za-z0-9]+)/,
    )?.[1] ?? 'unknown'
  );
}

/** Files changed in the working tree (excluding infra/records) whose mtime is newer than the checkpoint file. */
export function staleness(root) {
  const out = git(root, ['status', '--porcelain', '-uall']);
  let checkpoint;
  try {
    checkpoint = statSync(join(root, 'Docs/execution/EXECUTION_CHECKPOINT.md')).mtimeMs;
  } catch {
    return { stale: [], checkpointMissing: true };
  }
  const stale = [];
  for (const line of (out ?? '').split('\n').filter(Boolean)) {
    const p = line.slice(3).replace(/^"|"$/g, '');
    if (EXCLUDE.test(p)) continue;
    try {
      if (statSync(join(root, p)).mtimeMs > checkpoint + 1000) stale.push(p);
    } catch {
      /* deleted file */
    }
  }
  // Committed work: a clean tree must not hide a lagging checkpoint. Latest commit touching release code vs the later of
  // (checkpoint mtime, latest commit touching the checkpoint). Records/infra paths are excluded, as above.
  const ts = (args) => {
    const v = git(root, ['log', '-1', '--format=%ct', ...args]);
    return v ? Number(v) * 1000 : 0;
  };
  const codeTs = ts(['--', '.', ':!Docs/execution', ':!.claude', ':!CLAUDE.md', ':!.gitignore']);
  const recordTs = Math.max(checkpoint, ts(['--', 'Docs/execution/EXECUTION_CHECKPOINT.md']));
  const committedLag = codeTs > recordTs + 1000;
  return { stale, checkpointMissing: false, committedLag };
}

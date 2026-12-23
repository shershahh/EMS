// Regression tests for execution-state staleness (Stop/SessionStart hooks). Run: node --test .claude/hooks/
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import process from 'node:process';
import { staleness } from './ems-state.mjs';

const sh = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    stdio: 'ignore',
  });
const OLD = '2020-01-01T00:00:00';
const commit = (cwd, message, date) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', message],
    {
      cwd,
      stdio: 'ignore',
      env: { ...process.env, ...(date ? { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : {}) },
    },
  );

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ems-state-'));
  sh(root, 'init', '-q');
  mkdirSync(join(root, 'Docs/execution'), { recursive: true });
  mkdirSync(join(root, 'packages'), { recursive: true });
  return root;
}
const at = (file, secondsFromNow) => {
  const t = new Date(Date.now() + secondsFromNow * 1000);
  utimesSync(file, t, t);
};

test('release code committed after the checkpoint is flagged even on a clean tree', () => {
  const root = repo();
  try {
    const ckpt = join(root, 'Docs/execution/EXECUTION_CHECKPOINT.md');
    writeFileSync(ckpt, 'x');
    sh(root, 'add', '.');
    commit(root, 'ckpt', OLD);
    at(ckpt, -3600);
    writeFileSync(join(root, 'packages/a.ts'), 'export {};');
    sh(root, 'add', '.');
    commit(root, 'code');
    const r = staleness(root);
    assert.equal(r.stale.length, 0, 'clean tree: no working-tree staleness');
    assert.equal(r.committedLag, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('updating the checkpoint after the code commit clears the flag', () => {
  const root = repo();
  try {
    const ckpt = join(root, 'Docs/execution/EXECUTION_CHECKPOINT.md');
    writeFileSync(ckpt, 'x');
    writeFileSync(join(root, 'packages/a.ts'), 'export {};');
    sh(root, 'add', '.');
    commit(root, 'code');
    writeFileSync(ckpt, 'updated');
    at(ckpt, 60);
    assert.equal(staleness(root).committedLag, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('records-only and infra-only commits never count as release work', () => {
  const root = repo();
  try {
    const ckpt = join(root, 'Docs/execution/EXECUTION_CHECKPOINT.md');
    writeFileSync(ckpt, 'x');
    sh(root, 'add', '.');
    commit(root, 'ckpt', OLD);
    at(ckpt, -3600);
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(join(root, '.claude/x.md'), 'infra');
    writeFileSync(join(root, 'Docs/execution/progress.md'), 'p');
    sh(root, 'add', '.');
    commit(root, 'records');
    assert.equal(staleness(root).committedLag, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('uncommitted release edits newer than the checkpoint are still flagged', () => {
  const root = repo();
  try {
    const ckpt = join(root, 'Docs/execution/EXECUTION_CHECKPOINT.md');
    writeFileSync(ckpt, 'x');
    sh(root, 'add', '.');
    commit(root, 'ckpt');
    at(ckpt, -3600);
    writeFileSync(join(root, 'packages/new.ts'), 'export {};');
    assert.deepEqual(staleness(root).stale, ['packages/new.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

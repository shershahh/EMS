// Regression tests for the EMS guard hook. Run: node --test .claude/hooks/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { evaluateBash, evaluateEdit } from './ems-guard.mjs';

const ROOT = process.cwd();
const guard = fileURLToPath(new globalThis.URL('./ems-guard.mjs', import.meta.url));
const run = (stdin, args = [], env = {}) =>
  spawnSync('node', [guard, ...args], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT, ...env },
  });
const denies = (cmd, opts) => assert.ok(evaluateBash(cmd, opts), `expected deny: ${cmd}`);
const allows = (cmd, opts) => assert.equal(evaluateBash(cmd, opts), null, `expected allow: ${cmd}`);

test('destructive commands are denied, including variants', () => {
  for (const c of [
    'git reset --hard HEAD~1',
    'git -C . clean -fd',
    'git status && git reset --hard',
    'FOO=1 git checkout -- .',
    'git restore src/a.ts',
    'git push --force origin main',
    'git push -f',
    'git branch -D x',
    'rm -rf packages',
    'pnpm exec prisma migrate reset',
    'bash -c "git reset --hard"',
    'eval "git clean -fd"',
  ]) {
    denies(c);
  }
});

test('false positives: words inside strings, heredocs, messages and search args are allowed', () => {
  for (const c of [
    'git status --short',
    'echo "do not run git clean here"',
    'grep -rn "git reset --hard" Docs',
    'git log --grep="restore" --oneline',
    "git commit -m 'docs: explain why git reset --hard is blocked'",
    "cat <<'EOF'\ngit clean -fd\nrm -rf packages\nEOF",
    'git restore --staged file.ts',
    'git checkout feature-branch',
    'rm -rf node_modules/.cache',
    'pnpm typecheck && pnpm lint',
    // regression: a wrapper in one segment must not flag destructive words quoted in a different segment
    'node -e "console.log(1)"\nclaude -p "explain git reset --hard and git clean" --max-turns 1',
    'pnpm lint 2>&1 | tail -5',
  ]) {
    allows(c);
  }
  // ...while a destructive command inside the wrapper's own segment is still caught
  denies("node -e \"require('child_process').execSync('git clean -fd')\"");
  allows('git status 2>&1 | head -3', { readonly: true });
});

test('read-only agent mode', () => {
  const ro = { readonly: true };
  for (const c of [
    'git status --short',
    'git diff HEAD~1 -- a.ts',
    'git log --oneline -5 | head -3',
    'ls packages',
    'git branch --show-current',
  ])
    allows(c, ro);
  for (const c of [
    'git add -A',
    'git commit -m x',
    'pnpm install',
    'node x.js',
    'git status > out.txt',
    'echo hi',
    'git stash',
    'git status; rm a',
    'cat file',
  ])
    denies(c, ro);
  assert.ok(evaluateEdit('a.ts', ROOT, ro));
});

test('edit ownership scopes', () => {
  const be = { editNot: '(^|/)test/|\\.test\\.|^Docs/|^\\.claude/|^apps/web/' };
  assert.equal(evaluateEdit('packages/kernel/index.ts', ROOT, be), null);
  assert.ok(evaluateEdit('packages/kernel/test/a.int.test.ts', ROOT, be));
  assert.ok(evaluateEdit('Docs/execution/progress.md', ROOT, be));
  const qa = { editOnly: '(^|/)test/|\\.test\\.' };
  assert.equal(evaluateEdit('packages/kernel/test/a.int.test.ts', ROOT, qa), null);
  assert.ok(evaluateEdit('packages/kernel/index.ts', ROOT, qa));
});

test('frozen specifications are immutable without owner approval; execution records are not frozen', () => {
  for (const f of [
    'Docs/master/EMS_LLD_R0_v1.0.md',
    'Docs/master/EMS_LLD_R2A_v1.0.md',
    'Docs/contracts/FROZEN_CONTRACTS.md',
    'Docs/contracts/EVENT_CONTRACTS.md',
    'Docs/decisions/ADR-003.md',
    'Docs/EMS_Master_Blueprint_v5.1.pdf',
  ]) {
    assert.ok(evaluateEdit(f, ROOT), `frozen: ${f}`);
  }
  for (const f of [
    'Docs/execution/progress.md',
    'Docs/master/EMS_LLD_Master_Index.md',
    'Docs/master/EMS_R1_Design_Kickoff.md',
  ]) {
    assert.equal(evaluateEdit(f, ROOT), null, `not frozen: ${f}`);
  }
});

test('owner approval env var lifts the frozen guard (controlled revision)', () => {
  const evt = JSON.stringify({
    tool_name: 'Edit',
    tool_input: { file_path: 'Docs/master/EMS_LLD_R0_v1.0.md' },
  });
  assert.match(run(evt).stdout, /frozen/);
  assert.equal(run(evt, [], { EMS_FROZEN_EDIT_APPROVED: '1' }).stdout, '');
});

test('committed migrations are immutable, untracked ones are editable', () => {
  assert.ok(evaluateEdit('packages/db/migrations/0003_control.sql', ROOT));
  assert.equal(evaluateEdit('packages/db/migrations/9999_new_unversioned.sql', ROOT), null);
});

test('malformed input fails closed', () => {
  for (const bad of ['', 'garbage', '{'])
    assert.match(run(bad).stdout, /"permissionDecision":"deny"/, `input: ${JSON.stringify(bad)}`);
  assert.match(run(JSON.stringify({ tool_name: 'Bash', tool_input: {} })).stdout, /deny/);
  assert.match(run(JSON.stringify({ tool_name: 'Edit', tool_input: {} })).stdout, /deny/);
  assert.equal(run(JSON.stringify({ tool_name: 'Read', tool_input: {} })).stdout, '');
});

test('agent scopes are enforced from agent_type by the project-level hook', () => {
  const call = (agent_type, tool_name, tool_input) =>
    run(JSON.stringify({ tool_name, tool_input, agent_type })).stdout;
  assert.match(call('ems-security', 'Bash', { command: 'git add -A' }), /read-only agent/);
  assert.match(call('ems-architect', 'Write', { file_path: 'a.ts' }), /read-only agent/);
  assert.equal(call('ems-security', 'Bash', { command: 'git log --oneline -1' }), '');
  assert.match(
    call('ems-qa', 'Write', { file_path: 'packages/kernel/index.ts' }),
    /outside this agent's ownership/,
  );
  assert.equal(call('ems-qa', 'Write', { file_path: 'packages/kernel/test/a.int.test.ts' }), '');
  assert.match(
    call('ems-backend', 'Edit', { file_path: 'packages/kernel/test/a.int.test.ts' }),
    /another agent's ownership/,
  );
  assert.equal(call('ems-backend', 'Edit', { file_path: 'packages/kernel/index.ts' }), '');
  assert.match(
    call('ems-frontend', 'Write', { file_path: 'packages/kernel/index.ts' }),
    /outside this agent's ownership/,
  );
  assert.equal(call('ems-frontend', 'Write', { file_path: 'apps/web/src/App.tsx' }), '');
  // the main session (no agent_type) is not scope-limited
  assert.equal(call(undefined, 'Write', { file_path: 'packages/kernel/index.ts' }), '');
});

test('writer agents cannot use Bash to write around their edit scope', () => {
  const w = { bash: 'writer' };
  for (const c of [
    'pnpm typecheck',
    'pnpm --filter @ems/kernel test:unit',
    'pnpm --filter @ems/db exec vitest run --project unit',
    'node --test tools/ci-policy/ci-policy.test.mjs',
    'cd packages/kernel && pnpm test:unit',
    'git diff --stat | head -5',
    'pnpm lint 2>&1 | tail -5',
  ]) {
    allows(c, w);
  }
  for (const c of [
    'sed -i s/a/b/ packages/kernel/index.ts',
    'echo x > packages/kernel/index.ts',
    'cp a b',
    'mv a b',
    'tee file',
    'pnpm install',
    'pnpm add left-pad',
    'git add -A',
    'git commit -m x',
    'node scripts/anything.js',
    'pnpm test:unit > out.txt',
    'touch a.ts',
  ]) {
    denies(c, w);
  }
});

test('writer agents are mapped to the writer Bash policy', () => {
  const call = (agent_type, command) =>
    run(JSON.stringify({ tool_name: 'Bash', tool_input: { command }, agent_type })).stdout;
  assert.match(call('ems-qa', 'cp a b'), /writer agent/);
  assert.equal(call('ems-qa', 'pnpm typecheck'), '');
  assert.match(call('ems-backend', 'tee x'), /writer agent/);
  assert.match(call('ems-frontend', 'sed -i s/a/b/ x'), /writer agent/);
});

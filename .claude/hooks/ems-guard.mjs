// PreToolUse guard for Bash|Edit|Write. Deterministic enforcement behind CLAUDE.md governance.
//   node ems-guard.mjs                       project-wide guard (settings.json)
//   --readonly                               agent mode: Bash limited to read-only git/ls; Edit/Write denied
//   --edit-only=<re> / --edit-not=<re>       agent mode: Edit/Write only on repo-relative paths matching / not matching
// FAILS CLOSED: unparsable input or an unevaluable Bash/Edit/Write call is denied, never waved through.
// Frozen specs (LLDs, contracts, ADRs, blueprint) are immutable unless the owner starts the session with
// EMS_FROZEN_EDIT_APPROVED=1 (the model cannot set the hook's environment).
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const FROZEN = [
  /^Docs\/master\/EMS_LLD_R\d+[A-Za-z]?_v[\d.]+\.md$/,
  /^Docs\/contracts\/[^/]+\.md$/,
  /^Docs\/decisions\/ADR-[^/]+\.md$/,
  /^Docs\/EMS_Master_Blueprint_v[\d.]+\.pdf$/,
];

const GIT = String.raw`^git(\s+-[cC]\s+\S+)*\s+`;
const DESTRUCTIVE = [
  [GIT + String.raw`reset\b.*--hard`, 'git reset --hard discards uncommitted work.'],
  [GIT + String.raw`clean\b(?!.*(\s-\w*n\w*\b|--dry-run))`, 'git clean deletes untracked work.'],
  [
    GIT + String.raw`checkout\s+(--(\s|$)|\.(\s|$))`,
    'git checkout -- / . discards working-tree changes.',
  ],
  [GIT + String.raw`restore\b(?!.*--staged)`, 'git restore overwrites working-tree files.'],
  [GIT + String.raw`push\b.*(--force|\s-f\b|--force-with-lease)`, 'force-push is forbidden.'],
  [GIT + String.raw`branch\s+-D\b`, 'git branch -D is destructive.'],
  [
    String.raw`^rm\s+(-\w*[rf]\w*\s+)+(\.\/?|\*|\/|~|packages|apps|Docs|tools)(\s|\/|$)`,
    'recursive rm of a repository root/workspace.',
  ],
  [
    String.raw`^(pnpm\s+(exec\s+)?|npx\s+)?prisma\s+(migrate\s+reset|db\s+push\b.*--(force-reset|accept-data-loss))`,
    'destructive Prisma operation.',
  ],
  [
    String.raw`^(psql|pg_\w+|docker\s+exec)\b.*\b(drop\s+(database|schema)|truncate\s+table)\b`,
    'destructive SQL; data ownership must be established by the owner first.',
  ],
];
// Interpreters/wrappers can hide a command inside a quoted string: those are checked on the raw text.
const WRAPPER =
  /^(bash|sh|zsh|pwsh|powershell|cmd|eval|xargs|env\s+\S*sh|node\s+-e|python3?\s+-c)\b/;
const READONLY_OK = [
  /^git(\s+-[cC]\s+\S+)*\s+(status|diff|log|show|rev-parse|ls-files|blame|shortlog|describe|grep|ls-tree|cat-file|diff-tree|merge-base|reflog)\b/,
  /^git\s+branch(\s+(--show-current|--list|-v+|-a|-r))*\s*$/,
  /^git\s+stash\s+(list|show)\b/,
  /^(ls|pwd|wc|head|tail)\b/,
];

const WRITER_OK = [
  /^cd\s+\S+$/,
  /^pnpm\s+(build|typecheck|lint|format:check|test(:unit|:integration|:ci-policy|:lint-policy|:feature-matrix)?|validate:feature-matrix)\s*$/,
  /^pnpm\s+(-F|--filter)\s+\S+\s+(build|typecheck|test(:unit|:integration)?)(\s+--?\S+)*\s*$/,
  /^pnpm\s+(--filter\s+\S+\s+)?exec\s+(vitest|tsc|eslint|prettier\s+--check)\b/,
  /^node\s+--test\b/,
  /^(pnpm|node|git)\s+(-v|--version)\s*$/,
];

export function deny(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `EMS guard: ${reason}`,
    },
  };
}

/** Remove heredoc bodies and quoted-string contents so only real command words remain. */
export function stripQuoted(cmd) {
  let s = cmd.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g, ' ');
  s = s.replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
  return s;
}

/** Quote-aware split of a command line into simple commands (separators: ; & | newline, ( ) and backticks). */
export function splitCommands(cmd) {
  const s = cmd
    .replace(/\d*[<>]&\d+/g, ' ')
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g, ' ');
  const out = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      cur += c;
      if (c === '\\' && q === '"') cur += s[++i] ?? '';
      else if (c === q) q = null;
    } else if (c === "'" || c === '"') {
      q = c;
      cur += c;
    } else if (';&|\n()`'.includes(c)) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out
    .map((raw) => raw.trim().replace(/^((\w+=\S*|sudo|time|command|nohup)\s+)+/, ''))
    .filter(Boolean)
    .map((raw) => ({ raw, bare: stripQuoted(raw) }));
}

export const segments = (cmd) => splitCommands(cmd).map((x) => x.bare);

export function evaluateBash(command, opts = {}) {
  const raw = String(command);
  const parts = splitCommands(raw);
  const segs = parts.map((x) => x.bare);
  for (const { raw: segRaw, bare } of parts) {
    // A wrapper (bash -c, eval, node -e ...) hides code in a quoted string: scan that segment's raw text only.
    const wrapped = WRAPPER.test(bare);
    for (const [re, why] of DESTRUCTIVE) {
      if (new RegExp(re, 'i').test(bare))
        return deny(`${why} CLAUDE.md requires explicit human authorization.`);
      if (wrapped && new RegExp(re.replace(/^\^/, '\\b'), 'i').test(segRaw)) {
        return deny(
          `${why} (inside a wrapped command) CLAUDE.md requires explicit human authorization.`,
        );
      }
    }
  }
  // Least privilege for agents: read-only agents get read-only commands; writer agents get read-only commands plus
  // the verification gates, so Bash cannot be used to write outside their Edit/Write ownership scope.
  const mode = opts.readonly ? 'read-only' : opts.bash === 'writer' ? 'writer' : null;
  if (mode) {
    if (/[<>]|\$\(|`/.test(stripQuoted(raw).replace(/\d*[<>]&\d+/g, ' ')))
      return deny(`${mode} agent: redirects and command substitution are not allowed.`);
    const ok = mode === 'writer' ? [...READONLY_OK, ...WRITER_OK] : READONLY_OK;
    for (const seg of segs) {
      if (!ok.some((re) => re.test(seg))) {
        return deny(
          `${mode} agent: "${seg.slice(0, 60)}" is not an allowed command for this agent (read-only git, ls/pwd/head/tail/wc${mode === 'writer' ? ', cd, and the verification gates: pnpm build/typecheck/lint/format:check/test*, pnpm --filter <pkg> build|typecheck|test*, node --test' : ''}). Ask the main session.`,
        );
      }
    }
  }
  return null;
}

export function evaluateEdit(filePath, root, opts = {}) {
  if (!filePath) return deny('Edit/Write without a file_path cannot be evaluated.');
  if (opts.readonly) return deny('read-only agent: Edit/Write is not permitted.');
  const rel = relative(root, resolve(root, filePath)).split(sep).join('/');
  if (rel.startsWith('..')) return null; // outside the repo: not this guard's concern
  if (opts.editOnly && !new RegExp(opts.editOnly).test(rel)) {
    return deny(
      `${rel} is outside this agent's ownership (allowed: ${opts.editOnly}). Report the need to the main session.`,
    );
  }
  if (opts.editNot && new RegExp(opts.editNot).test(rel)) {
    return deny(
      `${rel} belongs to another agent's ownership (${opts.editNot}). Report the need to the main session.`,
    );
  }
  if (FROZEN.some((re) => re.test(rel)) && process.env.EMS_FROZEN_EDIT_APPROVED !== '1') {
    return deny(
      `${rel} is a frozen/approved specification and is immutable during implementation. Record a deviation in Docs/execution/BLOCKERS.md (/ems-deviation), assess impact, and obtain explicit owner approval; the owner then starts a session with EMS_FROZEN_EDIT_APPROVED=1 for the controlled revision and re-freeze.`,
    );
  }
  if (/^packages\/db\/migrations\/.+\.sql$/.test(rel)) {
    try {
      execFileSync('git', ['ls-files', '--error-unmatch', '--', rel], {
        cwd: root,
        stdio: 'ignore',
      });
      return deny(
        `${rel} is a committed migration; migrations are immutable once committed. Add a new numbered migration (ADR/compatibility process) instead.`,
      );
    } catch {
      /* untracked: still being authored */
    }
  }
  return null;
}

// Per-agent enforcement, keyed by the hook input's agent_type. Central on purpose: project-level hooks are the
// layer that demonstrably fires for subagent tool calls; agent-frontmatter hooks did not in headless runs.
const TESTS = String.raw`(^|/)test/|\.test\.`;
export const AGENT_SCOPES = {
  'ems-architect': { readonly: true },
  'ems-security': { readonly: true },
  'ems-backend': {
    bash: 'writer',
    editNot: String.raw`${TESTS}|^Docs/|^\.claude/|^apps/web/|^pnpm-lock`,
  },
  'ems-frontend': { bash: 'writer', editOnly: '^apps/web/', editNot: TESTS },
  'ems-qa': { bash: 'writer', editOnly: TESTS },
};

function parseArgs(argv) {
  const o = {};
  for (const a of argv) {
    if (a === '--readonly') o.readonly = true;
    else if (a.startsWith('--edit-only=')) o.editOnly = a.slice('--edit-only='.length);
    else if (a.startsWith('--edit-not=')) o.editNot = a.slice('--edit-not='.length);
  }
  return o;
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  let evt;
  try {
    evt = JSON.parse(input);
  } catch {
    process.stdout.write(JSON.stringify(deny('hook input was not valid JSON; failing closed.')));
    return;
  }
  const opts = { ...parseArgs(process.argv.slice(2)), ...(AGENT_SCOPES[evt?.agent_type] ?? {}) };
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const ti = evt?.tool_input ?? {};
  let result = null;
  if (evt?.tool_name === 'Bash') {
    result =
      typeof ti.command === 'string'
        ? evaluateBash(ti.command, opts)
        : deny('Bash call without a string command cannot be evaluated.');
  } else if (evt?.tool_name === 'Edit' || evt?.tool_name === 'Write') {
    result = evaluateEdit(typeof ti.file_path === 'string' ? ti.file_path : '', root, opts);
  }
  if (process.env.EMS_GUARD_LOG) {
    // opt-in diagnostics: proves which hook instance fired and what it decided
    const what = ti.command ?? ti.file_path ?? '';
    appendFileSync(
      process.env.EMS_GUARD_LOG,
      `${evt?.tool_name}\t[agent=${evt?.agent_type ?? '-'}]\t${process.argv.slice(2).join(' ') || '(project)'}\t${result ? 'DENY' : 'allow'}\t${String(what).slice(0, 80)}\n`,
    );
  }
  if (result) process.stdout.write(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();

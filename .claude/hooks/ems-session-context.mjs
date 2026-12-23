// SessionStart: minimal-context orientation. Pointers only; the session must verify (see /ems-session-start).
import process from 'node:process';
import { activeRelease, git, readText, staleness } from './ems-state.mjs';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const status = git(root, ['status', '--short']);
const changed = status === null ? '?' : status ? status.split('\n').length : 0;
const updated =
  readText(root, 'Docs/execution/EXECUTION_CHECKPOINT.md').match(
    /Last updated\s+\*\*([^*]+)\*\*/,
  )?.[1] ?? 'unknown';
const next = (
  readText(root, 'Docs/execution/NEXT_ACTIONS.md').match(/\*{0,2}AUTHORITATIVE[^\n]*/)?.[0] ?? ''
)
  .replace(/\*\*/g, '')
  .slice(0, 280);
const { stale, checkpointMissing, committedLag } = staleness(root);

process.stdout.write(
  [
    'EMS session context (pointers only; verify against live state, never trust blindly):',
    `- Active release: ${activeRelease(root)} (CLAUDE.md). Git: ${git(root, ['branch', '--show-current'])} @ ${git(root, ['rev-parse', '--short', 'HEAD'])}, ${changed} changed paths (preserve; no commit/push/stash/reset without owner authorization).`,
    `- Checkpoint last updated: ${updated}. Authoritative: Docs/execution/EXECUTION_CHECKPOINT.md §0/§6.`,
    checkpointMissing
      ? '- WARNING: EXECUTION_CHECKPOINT.md missing.'
      : stale.length || committedLag
        ? `- STATE STALE: ${stale.length} changed path(s) newer than the checkpoint${committedLag ? ' and release code committed after it' : ''} (e.g. ${stale.slice(0, 2).join(', ') || 'see git log'}). Reconcile with /ems-checkpoint before relying on it.`
        : '- State fresh: no release work newer than the checkpoint.',
    next && `- Next action: ${next}`,
    '- Skills: /ems-session-start /ems-slice /ems-decide /ems-gate /ems-checkpoint /ems-deviation. Agents: ems-architect ems-backend ems-frontend ems-qa ems-security. Frozen specs are hook-protected.',
  ]
    .filter(Boolean)
    .join('\n') + '\n',
);

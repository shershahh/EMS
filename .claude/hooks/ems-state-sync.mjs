// Stop hook: proactive execution-state synchronisation. If release work changed after the last checkpoint update,
// block the stop once and tell the model to sync Docs/execution (self-clearing: updating the checkpoint clears it).
// Advisory hook: fails open (never traps the session); stop_hook_active prevents loops.
import process from 'node:process';
import { staleness } from './ems-state.mjs';

let input = '';
for await (const c of process.stdin) input += c;
let evt = {};
try {
  evt = JSON.parse(input);
} catch {
  process.exit(0);
}
if (evt.stop_hook_active) process.exit(0);
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const { stale, committedLag } = staleness(root);
if (stale.length || committedLag) {
  process.stdout.write(
    JSON.stringify({
      decision: 'block',
      reason: `Execution state is stale: ${
        stale.length
          ? `${stale.length} changed path(s) are newer than Docs/execution/EXECUTION_CHECKPOINT.md (e.g. ${stale.slice(0, 3).join(', ')})`
          : 'release code was committed after the last checkpoint update'
      }. Before stopping, run the /ems-checkpoint procedure with only verified facts: re-run or quote the commands you actually ran this session, evidence level, blockers, decisions (Docs/decisions), one next action, and the auto-memory pointer. If nothing meaningful changed (e.g. formatting only), say so in one line and stop.`,
    }),
  );
}

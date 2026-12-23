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
const { stale } = staleness(root);
if (stale.length) {
  process.stdout.write(
    JSON.stringify({
      decision: 'block',
      reason: `Execution state is stale: ${stale.length} changed path(s) are newer than Docs/execution/EXECUTION_CHECKPOINT.md (e.g. ${stale.slice(0, 3).join(', ')}). Before stopping, run the /ems-checkpoint procedure with only verified facts (commands run, outcomes, evidence level, blockers, one next action). If nothing meaningful changed (e.g. formatting only), say so in one line and stop.`,
    }),
  );
}

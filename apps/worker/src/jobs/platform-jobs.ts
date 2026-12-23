// Platform-level singleton jobs (no tenant, so no tenant-bound §9.1 envelope): JOB-003 control relay,
// approval expiry sweep, JOB-005 DLQ monitor. [DERIVED, CONF-IMPL-R0-13] They run as in-process,
// overlap-guarded loops in the worker rather than BullMQ repeat jobs: the §9.1 envelope binds a tenant, and
// every one of these is already single-flight by construction (advisory lock / read-only).
import { relayControl, type ControlRelayDeps, type ControlRelayResult } from '@ems/eventing';

export interface DlqInspector {
  /** Waiting + failed + delayed job count of each `{queue}.dlq`. */
  depths(): Promise<Record<string, number>>;
}

export interface DlqMonitorDeps {
  readonly inspector: DlqInspector;
  readonly onDepth: (queue: string, depth: number) => void;
  /** Called for every DLQ that is non-empty (R0: any DLQ entry alerts — §9.2 "DLQ + alert"). */
  readonly onAlert: (queue: string, depth: number) => void;
}

export async function dlqMonitorTick(d: DlqMonitorDeps): Promise<Record<string, number>> {
  const depths = await d.inspector.depths();
  for (const [queue, n] of Object.entries(depths)) {
    d.onDepth(queue, n);
    if (n > 0) d.onAlert(queue, n);
  }
  return depths;
}

export const controlRelayTick = (d: ControlRelayDeps): Promise<ControlRelayResult> =>
  relayControl(d);

/** Overlap-guarded interval: a tick that is still running makes the next one skip, never stack. */
export function startLoop(
  name: string,
  intervalMs: number,
  tick: () => Promise<unknown>,
  onError: (name: string, e: unknown) => void,
  /** Also run once shortly after start (for hourly/daily jobs whose first result would otherwise lag by a full interval). */
  firstRunAfterMs?: number,
): () => Promise<void> {
  let running: Promise<unknown> | undefined;
  let stopped = false;
  const fire = (): void => {
    if (running || stopped) return;
    running = tick()
      .catch((e: unknown) => onError(name, e))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(fire, intervalMs);
  timer.unref();
  const first = firstRunAfterMs === undefined ? undefined : setTimeout(fire, firstRunAfterMs);
  first?.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (first) clearTimeout(first);
    await running;
  };
}

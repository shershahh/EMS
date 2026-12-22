// Platform DLQ over API-067 (metadata list, cursor paging) and API-068 (replay, 202, Idempotency-Key).
// Payloads are never available. The force option appears only after the API answers 422 (job older than 25 days).
import { useState } from 'react';

import { ApiError, platform, type DlqItemDto } from '../api/client.js';
import { Field, Pager, Section, Status, useAction, useLoad } from '../ui.js';

function Replay({ item, onDone }: { item: DlqItemDto; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [needForce, setNeedForce] = useState(false);
  const [force, setForce] = useState(false);
  const act = useAction(onDone);
  const valid = reason.trim().length >= 1 && reason.trim().length <= 500;
  return (
    <div>
      <Field label="Reason (1-500)" value={reason} onChange={setReason} />
      {needForce ? (
        <label>
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />{' '}
          Force (job older than 25 days)
        </label>
      ) : null}{' '}
      <button
        disabled={act.busy || !valid}
        onClick={() =>
          void act.run(async () => {
            try {
              await platform.dlqReplay(item.queue, item.jobId, {
                reason: reason.trim(),
                ...(force ? { force: true } : {}),
              });
            } catch (e) {
              if (e instanceof ApiError && e.status === 422) setNeedForce(true);
              throw e;
            }
          }, 'Replay accepted')
        }
      >
        Replay
      </button>
      {act.note}
    </div>
  );
}

export function Dlq() {
  const [queue, setQueue] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState<string>();
  const l = useLoad(
    () => platform.dlqList({ queue: queue.trim() || undefined, cursor, limit: 50 }),
    [queue, cursor],
  );
  const items = l.data?.items ?? [];
  return (
    <Section title="Dead-letter queue (API-067, API-068)">
      <Field
        label="Queue filter"
        value={queue}
        onChange={(v) => {
          setQueue(v);
          setCursor(undefined);
        }}
      />
      <Status l={l} />
      {l.data ? (
        items.length === 0 ? (
          <p className="muted">No dead-lettered jobs.</p>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>queue</th>
                  <th>jobName</th>
                  <th>tenantId</th>
                  <th>errorClass</th>
                  <th>ageSeconds</th>
                  <th>replayCount</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const k = `${it.queue}/${it.jobId}`;
                  return (
                    <tr key={k}>
                      <td>{it.queue}</td>
                      <td>{it.jobName}</td>
                      <td>{it.tenantId ?? ''}</td>
                      <td>{it.errorClass}</td>
                      <td>{it.ageSeconds}</td>
                      <td>{it.replayCount}</td>
                      <td>
                        {open === k ? (
                          <Replay item={it} onDone={l.reload} />
                        ) : (
                          <button onClick={() => setOpen(k)}>Replay...</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
          </>
        )
      ) : null}
    </Section>
  );
}

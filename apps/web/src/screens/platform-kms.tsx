// Platform KMS telemetry over API-066 (month picker; 404 = no snapshot for the month).
import { useState } from 'react';

import { platform, type Json } from '../api/client.js';
import { Section, Status, Table, useLoad } from '../ui.js';

const rowsOf = (o: Record<string, number>): Json[] =>
  Object.entries(o).map(([name, count]) => ({ id: name, name, count }));

export function KmsTelemetry() {
  const [month, setMonth] = useState('');
  const l = useLoad(() => platform.kmsTelemetry(month || undefined), [month]);
  const noSnapshot = l.error?.startsWith('404') === true;
  const d = l.data;
  return (
    <Section title="KMS telemetry (API-066)">
      <label className="field">
        <span>Month</span>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </label>{' '}
      <button onClick={l.reload}>Refresh</button>
      {noSnapshot ? (
        <p className="muted">No telemetry snapshot for this month.</p>
      ) : (
        <Status l={l} />
      )}
      {d && !l.error ? (
        <>
          <p className="muted">
            Month {d.month}, collected {d.collectedAt}
          </p>
          <h3>Keys</h3>
          <p>Total: {d.keys.total}</p>
          <Table rows={rowsOf(d.keys.byRegion)} columns={['name', 'count']} />
          <Table rows={rowsOf(d.keys.byClass)} columns={['name', 'count']} />
          <Table rows={rowsOf(d.keys.byEnv)} columns={['name', 'count']} />
          <h3>Key quota</h3>
          <p>
            Used {d.quota.keyUsed} of {d.quota.keyLimit ?? 'not configured'}
            {d.quota.keyUseRatio === null ? '' : ` (${(d.quota.keyUseRatio * 100).toFixed(1)}%)`}
          </p>
          <h3>Requests</h3>
          <p>
            Total {d.requests.total}, throttled {d.requests.throttled}
          </p>
          <h3>Cost</h3>
          <p>
            {d.cost.status === 'PRICE_NOT_CONFIGURED' || d.cost.estimate === null
              ? 'price not configured'
              : `${d.cost.estimate} ${d.cost.currency ?? ''}`.trim()}
          </p>
        </>
      ) : null}
    </Section>
  );
}

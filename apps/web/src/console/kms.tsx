// Platform KMS telemetry over API-066 (month picker; 404 = no snapshot for the month).
import { useState } from 'react';

import { platform, type Json } from '../api/client.js';
import { Section, Status, Table, useLoad } from '../ui.js';
import { useI18n } from '../i18n/index.js';

const rowsOf = (o: Record<string, number>): Json[] =>
  Object.entries(o).map(([name, count]) => ({ id: name, name, count }));

export function KmsTelemetry() {
  const { t } = useI18n();
  const [month, setMonth] = useState('');
  const l = useLoad('platform.kmsTelemetry', () => platform.kmsTelemetry(month || undefined), [
    month,
  ]);
  const noSnapshot = l.error?.startsWith('404') === true;
  const d = l.data;
  return (
    <Section title={t('platformkms.kms_telemetry')}>
      <label className="field">
        <span>{t('platformkms.month')}</span>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </label>{' '}
      <button onClick={l.reload}>{t('platformkms.refresh')}</button>
      {noSnapshot ? (
        <p className="muted">{t('platformkms.no_telemetry_snapshot_for')}</p>
      ) : (
        <Status l={l} />
      )}
      {d && !l.error ? (
        <>
          <p className="muted">
            {t('platformkms.collected', { month: d.month, at: d.collectedAt })}
          </p>
          <h3>{t('platformkms.keys')}</h3>
          <p>{t('platformkms.total_keys', { n: d.keys.total })}</p>
          <Table rows={rowsOf(d.keys.byRegion)} columns={['name', 'count']} />
          <Table rows={rowsOf(d.keys.byClass)} columns={['name', 'count']} />
          <Table rows={rowsOf(d.keys.byEnv)} columns={['name', 'count']} />
          <h3>{t('platformkms.key_quota')}</h3>
          <p>
            {t('platformkms.used_of', {
              used: d.quota.keyUsed,
              limit: d.quota.keyLimit ?? t('platformkms.not_configured'),
            })}
            {d.quota.keyUseRatio === null ? '' : ` (${(d.quota.keyUseRatio * 100).toFixed(1)}%)`}
          </p>
          <h3>{t('platformkms.requests')}</h3>
          <p>
            {t('platformkms.requests_line', {
              total: d.requests.total,
              throttled: d.requests.throttled,
            })}
          </p>
          <h3>{t('platformkms.cost')}</h3>
          <p>
            {d.cost.status === 'PRICE_NOT_CONFIGURED' || d.cost.estimate === null
              ? t('platformkms.price_not_configured')
              : `${d.cost.estimate} ${d.cost.currency ?? ''}`.trim()}
          </p>
        </>
      ) : null}
    </Section>
  );
}

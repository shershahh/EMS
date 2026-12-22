// Tenant audit admin: API-045 search (step-up on the server, range <= 92 days) and API-046 chain verification
// (202 job run by the worker; the result is polled until it leaves PENDING/RUNNING).
import { useEffect, useState } from 'react';

import { audit, type VerificationDto } from '../../api/client.js';
import { errText, Field, Pager, Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

const isoDay = (offsetDays: number): string =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

function Search() {
  const { t } = useI18n();
  const [q, setQ] = useState({
    resourceType: '',
    resourceId: '',
    actorId: '',
    from: isoDay(-7),
    to: isoDay(1),
  });
  const [applied, setApplied] = useState(q);
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
    'audit.events',
    () =>
      audit.events({
        resourceType: applied.resourceType || undefined,
        resourceId: applied.resourceId || undefined,
        actorId: applied.actorId || undefined,
        from: applied.from ? `${applied.from}T00:00:00Z` : undefined,
        to: applied.to ? `${applied.to}T00:00:00Z` : undefined,
        cursor,
        limit: 50,
      }),
    [applied, cursor],
  );
  const set = (k: keyof typeof q) => (v: string) => setQ({ ...q, [k]: v });
  return (
    <Section title={t('auditadmin.audit_events')}>
      <Field
        label={t('auditadmin.resource_type')}
        value={q.resourceType}
        onChange={set('resourceType')}
      />
      <Field
        label={t('auditadmin.resource_id')}
        value={q.resourceId}
        onChange={set('resourceId')}
      />
      <Field label={t('auditadmin.actor_id')} value={q.actorId} onChange={set('actorId')} />
      <Field label={t('common.from')} type="date" value={q.from} onChange={set('from')} />
      <Field label={t('common.to')} type="date" value={q.to} onChange={set('to')} />
      <button
        onClick={() => {
          setCursor(undefined);
          setApplied(q);
        }}
      >
        {t('common.search')}
      </button>
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items}
            columns={['seq', 'at', 'action', 'actor', 'resource', 'sourceChannel', 'clientIp']}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
    </Section>
  );
}

function Verify() {
  const { t } = useI18n();
  const [range, setRange] = useState({ fromSeq: '1', toSeq: '1000' });
  const [job, setJob] = useState<string>();
  const [result, setResult] = useState<VerificationDto>();
  const [pollErr, setPollErr] = useState<string>();
  const act = useAction();

  useEffect(() => {
    if (!job) return;
    let live = true;
    const tick = async (): Promise<void> => {
      try {
        const r = await audit.verification(job);
        if (!live) return;
        setResult(r.data);
        if (r.data.status === 'PENDING' || r.data.status === 'RUNNING')
          timer = setTimeout(tick, 1500);
      } catch (e) {
        if (live) setPollErr(errText(e));
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [job]);

  return (
    <Section title={t('auditadmin.verify_the_audit_chain')}>
      <p className="muted">{t('auditadmin.recomputes_the_hash_chain')}</p>
      <Field
        label={t('auditadmin.from_sequence')}
        value={range.fromSeq}
        onChange={(v) => setRange({ ...range, fromSeq: v })}
      />
      <Field
        label={t('auditadmin.to_sequence')}
        value={range.toSeq}
        onChange={(v) => setRange({ ...range, toSeq: v })}
      />
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(async () => {
            setResult(undefined);
            setPollErr(undefined);
            const r = await audit.verify({
              fromSeq: Number(range.fromSeq),
              toSeq: Number(range.toSeq),
            });
            setJob(r.data.id);
          }, t('msg.verification_started'))
        }
      >
        {t('auditadmin.start_verification')}
      </button>
      {act.note}
      {pollErr ? (
        <p className="msg err" role="alert">
          {pollErr}
        </p>
      ) : null}
      {result ? <Table rows={[result as unknown as Record<string, unknown>]} /> : null}
      {result?.error === 'RANGE_EXCEEDS_CHAIN' ? (
        <p className="msg err" role="alert">
          {t('auditadmin.range_exceeds', {
            rows: result.rowsChecked,
            max: result.rowsChecked + (result.fromSeq - 1),
          })}
        </p>
      ) : null}
    </Section>
  );
}

export function AuditAdmin() {
  return (
    <>
      <Search />
      <Verify />
    </>
  );
}

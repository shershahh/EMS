// Platform console (API-056..063, 069). Authenticated with a platform-realm token (MFA) supplied by the operator.
import { useState } from 'react';

import { getToken, platform, setToken, type FlagDto, type Json } from '../api/client.js';
import { Dlq } from './platform-dlq.js';
import { KmsTelemetry } from './platform-kms.js';
import { StorageProviders } from './platform-storage.js';
import { Field, Pager, Section, Select, Status, Table, useAction, useLoad } from '../ui.js';
import { useI18n } from '../i18n/index.js';

// Accepted by API-061 (server: "source must be one of PLAN, CONSOLE, TRIAL, BILLING").
// Scopes accepted by API-063 (LLD §5.4.8: default -> GLOBAL -> PLAN_TIER -> TENANT).
const FLAG_SCOPES = ['GLOBAL', 'PLAN_TIER', 'TENANT'];
const ENTITLEMENT_SOURCES = ['CONSOLE', 'PLAN', 'TRIAL', 'BILLING'];

export function PlatformTokenGate({ onSet }: { onSet: () => void }) {
  const { t } = useI18n();
  const [tok, setTok] = useState('');
  return (
    <Section title={t('platform.platform_operator_sign_in')}>
      <p className="muted">{t('platform.operator_token_help')}</p>
      <Field
        label={t('platform.platform_access_token')}
        value={tok}
        onChange={setTok}
        type="password"
      />
      <button
        onClick={() => {
          setToken('platform', tok.trim() || null);
          onSet();
        }}
      >
        {t('platform.use_token')}
      </button>
    </Section>
  );
}

function Tenants({ onSelect }: { onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const l = useLoad('platform.tenants', () => platform.tenants({ status, cursor, limit: 25 }), [
    status,
    cursor,
  ]);
  const [f, setF] = useState({
    slug: '',
    legalName: '',
    adminEmail: '',
    planTier: 'STANDARD',
    entityType: '',
    entityRef: '',
  });
  const act = useAction(l.reload);
  return (
    <Section title={t('platform.tenants')}>
      <Field label={t('common.status_filter')} value={status} onChange={setStatus} />
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items}
            columns={['id', 'slug', 'legalName', 'status', 'statusVersion']}
            actions={(r) => (
              <button onClick={() => onSelect(String(r['id']))}>{t('platform.open')}</button>
            )}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>{t('platform.provision_tenant')}</h3>
      <Field label={t('platform.slug')} value={f.slug} onChange={(v) => setF({ ...f, slug: v })} />
      <Field
        label={t('common.legal_name')}
        value={f.legalName}
        onChange={(v) => setF({ ...f, legalName: v })}
      />
      <Field
        label={t('platform.admin_email')}
        value={f.adminEmail}
        onChange={(v) => setF({ ...f, adminEmail: v })}
      />
      <Select
        label={t('platform.plan_tier')}
        value={f.planTier}
        options={['FREE', 'STANDARD', 'ENTERPRISE']}
        onChange={(v) => setF({ ...f, planTier: v })}
      />
      <Select
        label={t('platform.verified_entity_type_needed')}
        value={f.entityType}
        options={['', 'DOMAIN', 'GSTIN', 'PAN']}
        onChange={(v) => setF({ ...f, entityType: v })}
      />
      {f.entityType ? (
        <Field
          label={t('platform.verified_entity_reference')}
          value={f.entityRef}
          placeholder={f.entityType === 'DOMAIN' ? 'acme.example.com' : ''}
          onChange={(v) => setF({ ...f, entityRef: v })}
        />
      ) : null}
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(() => {
            const { entityType, entityRef, ...rest } = f;
            return platform.createTenant({
              ...rest,
              ...(entityType && entityRef
                ? { verifiedEntity: { type: entityType, ref: entityRef } }
                : {}),
            });
          }, t('msg.provisioning_accepted'))
        }
      >
        {t('platform.provision')}
      </button>
      {act.note}
    </Section>
  );
}

const TARGETS = [
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'RESTRICTED',
  'SECURITY_LOCK',
  'OFFBOARDING',
  'UNLOCK',
];

function TenantDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { t } = useI18n();
  const l = useLoad('platform.tenant', () => platform.tenant(id), [id]);
  const [target, setTarget] = useState('ACTIVE');
  const [reason, setReason] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [module, setModule] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [source, setSource] = useState('CONSOLE');
  const [quota, setQuota] = useState('');
  const [limit, setLimit] = useState('');
  const act = useAction(l.reload);
  const [out, setOut] = useState<Json>();
  return (
    <Section title={t('platform.tenant_title', { id })}>
      <button onClick={onBack}>{t('platform.back')}</button>
      <Status l={l} />
      {l.data ? <Table rows={[l.data]} /> : null}
      <h3>{t('platform.transition')}</h3>
      <label className="field">
        <span>{t('platform.target')}</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          {TARGETS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <Field label={t('platform.reason')} value={reason} onChange={setReason} />
      <label>
        <input
          type="checkbox"
          checked={emergency}
          onChange={(e) => setEmergency(e.target.checked)}
        />{' '}
        {t('platform.emergency')}
      </label>
      <button
        disabled={act.busy || !l.data}
        onClick={() =>
          void act.run(async () => {
            const r = await platform.transition(id, {
              target,
              reason,
              emergency,
              expectedStatusVersion: Number(l.data!.statusVersion),
            });
            setOut(r.data);
          }, t('msg.request_submitted'))
        }
      >
        {t('platform.request_transition')}
      </button>
      {out ? <pre>{JSON.stringify(out, null, 2)}</pre> : null}
      <h3>{t('platform.module_entitlement')}</h3>
      <Field label={t('platform.module_code')} value={module} onChange={setModule} />
      <Select
        label={t('platform.source')}
        value={source}
        options={ENTITLEMENT_SOURCES}
        onChange={setSource}
      />
      <label>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{' '}
        {t('platform.enabled')}
      </label>
      <button
        disabled={act.busy || !module}
        onClick={() => void act.run(() => platform.setEntitlement(id, module, { enabled, source }))}
      >
        {t('platform.save_entitlement')}
      </button>
      <h3>{t('platform.quota_limit')}</h3>
      <Field label={t('platform.quota_code')} value={quota} onChange={setQuota} />
      <Field label={t('platform.limit_decimal_string')} value={limit} onChange={setLimit} />
      <button
        disabled={act.busy || !quota}
        onClick={() => void act.run(() => platform.setQuota(id, quota, limit))}
      >
        {t('platform.save_quota')}
      </button>
      {act.note}
    </Section>
  );
}

function Approvals() {
  const { t } = useI18n();
  const [status, setStatus] = useState('PENDING');
  const l = useLoad('platform.approvals', () => platform.approvals({ status }), [status]);
  const [comment, setComment] = useState('');
  const act = useAction(l.reload);
  return (
    <Section title={t('platform.approvals')}>
      <Field label={t('common.status')} value={status} onChange={setStatus} />
      <Field label={t('platform.decision_comment')} value={comment} onChange={setComment} />
      <Status l={l} />
      {l.data ? (
        <Table
          rows={l.data.items}
          actions={(r) => (
            <>
              {(['APPROVE', 'REJECT'] as const).map((d) => (
                <button
                  key={d}
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(() =>
                      platform.decide(String(r['id']), Number(r['version']), {
                        decision: d,
                        comment,
                      }),
                    )
                  }
                >
                  {d === 'APPROVE' ? 'Approve' : 'Reject'}
                </button>
              ))}
            </>
          )}
        />
      ) : null}
      {act.note}
    </Section>
  );
}

function Flags() {
  const { t } = useI18n();
  const l = useLoad('platform.flags', () => platform.flags(), []);
  const [v, setV] = useState<Record<string, string>>({});
  const [ov, setOv] = useState({ key: '', scope: '', ref: '', value: '' });
  const act = useAction(l.reload);
  const typed = (f: FlagDto, raw: string): boolean | string | number =>
    f.valueType === 'BOOLEAN' || f.valueType === 'boolean'
      ? raw === 'true'
      : f.valueType === 'INTEGER' || f.valueType === 'NUMBER' || f.valueType === 'number'
        ? Number(raw)
        : raw;
  return (
    <Section title={t('platform.feature_flags')}>
      <Status l={l} />
      {l.data ? (
        <Table
          rows={l.data.items}
          columns={['key', 'valueType', 'defaultValue', 'overrides']}
          actions={(r) => {
            const f = r as unknown as FlagDto;
            return (
              <>
                <input
                  value={v[f.key] ?? ''}
                  placeholder={t('platform.new_default')}
                  onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                />
                <button
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(() => platform.setFlagDefault(f.key, typed(f, v[f.key] ?? '')))
                  }
                >
                  {t('platform.set_default')}
                </button>
              </>
            );
          }}
        />
      ) : null}
      <h3>{t('platform.override')}</h3>
      <Select
        label={t('platform.flag_key')}
        value={ov.key}
        options={['', ...(l.data?.items.map((i) => i.key) ?? [])]}
        onChange={(x) => setOv({ ...ov, key: x })}
      />
      <Select
        label={t('platform.scope')}
        value={ov.scope}
        options={['', ...FLAG_SCOPES]}
        onChange={(x) => setOv({ ...ov, scope: x, ref: x === 'GLOBAL' ? '*' : '' })}
      />
      {ov.scope === 'PLAN_TIER' ? (
        <Select
          label={t('platform.plan_tier')}
          value={ov.ref}
          options={['', 'FREE', 'STANDARD', 'ENTERPRISE']}
          onChange={(x) => setOv({ ...ov, ref: x })}
        />
      ) : ov.scope === 'TENANT' ? (
        <Field
          label={t('platform.tenant_id')}
          value={ov.ref}
          placeholder={t('platform.lowercase_tenant_uuid')}
          onChange={(x) => setOv({ ...ov, ref: x })}
        />
      ) : null}
      <Field
        label={t('platform.value')}
        value={ov.value}
        onChange={(x) => setOv({ ...ov, value: x })}
      />
      <button
        disabled={act.busy || !ov.key || !ov.scope || !ov.ref}
        onClick={() => {
          const f = l.data?.items.find((i) => i.key === ov.key);
          if (f)
            void act.run(
              () => platform.setFlagOverride(ov.key, ov.scope, ov.ref, typed(f, ov.value)),
              t('msg.override_saved'),
            );
        }}
      >
        {t('common.save_override')}
      </button>
      {act.note}
    </Section>
  );
}

function Audit() {
  const { t } = useI18n();
  const [q, setQ] = useState({ tenantId: '', action: '', from: '', to: '' });
  const [applied, setApplied] = useState(q);
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
    'platform.audit',
    () =>
      platform.audit({
        ...(applied.tenantId ? { tenantId: applied.tenantId } : {}),
        ...(applied.action ? { action: applied.action } : {}),
        ...(applied.from ? { from: new Date(applied.from).toISOString() } : {}),
        ...(applied.to ? { to: new Date(applied.to).toISOString() } : {}),
        ...(cursor ? { cursor } : {}),
      }),
    [applied, cursor],
  );
  return (
    <Section title={t('platform.platform_audit')}>
      <Field
        label={t('platform.tenant_id')}
        value={q.tenantId}
        onChange={(v) => setQ({ ...q, tenantId: v })}
      />
      <Field
        label={t('platform.action')}
        value={q.action}
        onChange={(v) => setQ({ ...q, action: v })}
      />
      <Field
        label={t('common.from')}
        type="date"
        value={q.from}
        onChange={(v) => setQ({ ...q, from: v })}
      />
      <Field
        label={t('common.to')}
        type="date"
        value={q.to}
        onChange={(v) => setQ({ ...q, to: v })}
      />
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
          <Table rows={l.data.items} />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
    </Section>
  );
}

export function PlatformConsole({ page }: { page: string }) {
  const [, force] = useState(0);
  const [tenantId, setTenantId] = useState<string>();
  if (!getToken('platform')) return <PlatformTokenGate onSet={() => force((n) => n + 1)} />;
  if (page === 'approvals') return <Approvals />;
  if (page === 'flags') return <Flags />;
  if (page === 'audit') return <Audit />;
  if (page === 'storage') return <StorageProviders />;
  if (page === 'kms') return <KmsTelemetry />;
  if (page === 'dlq') return <Dlq />;
  return tenantId ? (
    <TenantDetail id={tenantId} onBack={() => setTenantId(undefined)} />
  ) : (
    <Tenants onSelect={setTenantId} />
  );
}

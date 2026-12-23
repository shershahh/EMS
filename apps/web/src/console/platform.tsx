// Platform console (API-056..063, 069). Authenticated with a platform-realm token (MFA) supplied by the operator.
import { useEffect, useState } from 'react';

import { getToken, platform, setToken, type FlagDto, type Json } from '../api/client.js';
import { Dlq } from './dlq.js';
import { KmsTelemetry } from './kms.js';
import { StorageProviders } from './storage.js';
import { CheckField, Form, SelectField, TextField, useZodForm } from '../forms/index.js';
import {
  entitlementSchema,
  flagOverrideSchema,
  provisionTenantSchema,
  quotaSchema,
  transitionSchema,
} from '../forms/schemas.js';
import { Field, Pager, Section, Status, Table, useAction, useLoad } from '../ui.js';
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
  const form = useZodForm(provisionTenantSchema, {
    slug: '',
    legalName: '',
    adminEmail: '',
    planTier: 'STANDARD',
    entityType: '',
    entityRef: '',
  });
  const entityType = form.watch('entityType');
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
      <Form
        form={form}
        onValid={(f) =>
          act.run(() => {
            const { entityType: type, entityRef: ref, ...rest } = f;
            return platform.createTenant({
              ...rest,
              ...(type && ref ? { verifiedEntity: { type, ref } } : {}),
            });
          }, t('msg.provisioning_accepted'))
        }
      >
        <TextField form={form} name="slug" label={t('platform.slug')} />
        <TextField form={form} name="legalName" label={t('common.legal_name')} />
        <TextField form={form} name="adminEmail" label={t('platform.admin_email')} />
        <SelectField
          form={form}
          name="planTier"
          label={t('platform.plan_tier')}
          options={['FREE', 'STANDARD', 'ENTERPRISE']}
        />
        <SelectField
          form={form}
          name="entityType"
          label={t('platform.verified_entity_type_needed')}
          options={['', 'DOMAIN', 'GSTIN', 'PAN']}
        />
        {entityType ? (
          <TextField
            form={form}
            name="entityRef"
            label={t('platform.verified_entity_reference')}
            placeholder={entityType === 'DOMAIN' ? 'acme.example.com' : ''}
          />
        ) : null}
        <button type="submit" disabled={act.busy}>
          {t('platform.provision')}
        </button>
      </Form>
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
  const transitionForm = useZodForm(transitionSchema, {
    target: 'ACTIVE',
    reason: '',
    emergency: false,
  });
  const entitlementForm = useZodForm(entitlementSchema, {
    module: '',
    source: 'CONSOLE',
    enabled: true,
  });
  const quotaForm = useZodForm(quotaSchema, { quota: '', limit: '' });
  const act = useAction(l.reload);
  const [out, setOut] = useState<Json>();
  return (
    <Section title={t('platform.tenant_title', { id })}>
      <button onClick={onBack}>{t('platform.back')}</button>
      <Status l={l} />
      {l.data ? <Table rows={[l.data]} /> : null}
      <h3>{t('platform.transition')}</h3>
      <Form
        form={transitionForm}
        onValid={(f) =>
          act.run(async () => {
            const r = await platform.transition(id, {
              target: f.target,
              reason: f.reason,
              emergency: f.emergency,
              expectedStatusVersion: Number(l.data!.statusVersion),
            });
            setOut(r.data);
          }, t('msg.request_submitted'))
        }
      >
        <SelectField
          form={transitionForm}
          name="target"
          label={t('platform.target')}
          options={TARGETS}
        />
        <TextField form={transitionForm} name="reason" label={t('platform.reason')} />
        <CheckField form={transitionForm} name="emergency" label={t('platform.emergency')} />
        <button type="submit" disabled={act.busy || !l.data}>
          {t('platform.request_transition')}
        </button>
      </Form>
      {out ? <pre>{JSON.stringify(out, null, 2)}</pre> : null}
      <h3>{t('platform.module_entitlement')}</h3>
      <Form
        form={entitlementForm}
        onValid={(f) =>
          act.run(() =>
            platform.setEntitlement(id, f.module, { enabled: f.enabled, source: f.source }),
          )
        }
      >
        <TextField form={entitlementForm} name="module" label={t('platform.module_code')} />
        <SelectField
          form={entitlementForm}
          name="source"
          label={t('platform.source')}
          options={ENTITLEMENT_SOURCES}
        />
        <CheckField form={entitlementForm} name="enabled" label={t('platform.enabled')} />
        <button type="submit" disabled={act.busy}>
          {t('platform.save_entitlement')}
        </button>
      </Form>
      <h3>{t('platform.quota_limit')}</h3>
      <Form
        form={quotaForm}
        onValid={(f) => act.run(() => platform.setQuota(id, f.quota, f.limit))}
      >
        <TextField form={quotaForm} name="quota" label={t('platform.quota_code')} />
        <TextField form={quotaForm} name="limit" label={t('platform.limit_decimal_string')} />
        <button type="submit" disabled={act.busy}>
          {t('platform.save_quota')}
        </button>
      </Form>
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
                  {d === 'APPROVE' ? t('platform.approve') : t('platform.reject')}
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
  const ovForm = useZodForm(flagOverrideSchema, { key: '', scope: '', ref: '', value: '' });
  const ovScope = ovForm.watch('scope');
  // A different scope means a different kind of reference (tier vs tenant id): never carry the old one over.
  useEffect(() => ovForm.setValue('ref', ''), [ovScope, ovForm]);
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
      <Form
        form={ovForm}
        onValid={(f) => {
          const flag = l.data?.items.find((i) => i.key === f.key);
          if (!flag) return;
          const ref = f.scope === 'GLOBAL' ? '*' : (f.ref ?? '');
          return act.run(
            () => platform.setFlagOverride(f.key, f.scope, ref, typed(flag, f.value ?? '')),
            t('msg.override_saved'),
          );
        }}
      >
        <SelectField
          form={ovForm}
          name="key"
          label={t('platform.flag_key')}
          options={['', ...(l.data?.items.map((i) => i.key) ?? [])]}
          labelOf={(v) => (v === '' ? t('common.none') : v)}
        />
        <SelectField
          form={ovForm}
          name="scope"
          label={t('platform.scope')}
          options={['', ...FLAG_SCOPES]}
          labelOf={(v) => (v === '' ? t('common.none') : v)}
        />
        {ovScope === 'PLAN_TIER' ? (
          <SelectField
            form={ovForm}
            name="ref"
            label={t('platform.plan_tier')}
            options={['', 'FREE', 'STANDARD', 'ENTERPRISE']}
            labelOf={(v) => (v === '' ? t('common.none') : v)}
          />
        ) : ovScope === 'TENANT' ? (
          <TextField
            form={ovForm}
            name="ref"
            label={t('platform.tenant_id')}
            placeholder={t('platform.lowercase_tenant_uuid')}
          />
        ) : null}
        <TextField form={ovForm} name="value" label={t('platform.value')} />
        <button type="submit" disabled={act.busy}>
          {t('common.save_override')}
        </button>
      </Form>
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

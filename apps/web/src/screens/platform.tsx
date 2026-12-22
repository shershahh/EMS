// Platform console (API-056..063, 069). Authenticated with a platform-realm token (MFA) supplied by the operator.
import { useState } from 'react';

import { getToken, platform, setToken, type FlagDto, type Json } from '../api/client.js';
import { Dlq } from './platform-dlq.js';
import { KmsTelemetry } from './platform-kms.js';
import { StorageProviders } from './platform-storage.js';
import { Field, Pager, Section, Select, Status, Table, useAction, useLoad } from '../ui.js';

// Accepted by API-061 (server: "source must be one of PLAN, CONSOLE, TRIAL, BILLING").
const ENTITLEMENT_SOURCES = ['CONSOLE', 'PLAN', 'TRIAL', 'BILLING'];

export function PlatformTokenGate({ onSet }: { onSet: () => void }) {
  const [t, setT] = useState('');
  return (
    <Section title="Platform operator sign-in">
      <p className="muted">
        The LLD defines no browser login flow for the platform realm; paste a platform-realm access
        token (amr includes mfa). It is kept in memory only.
      </p>
      <Field label="Platform access token" value={t} onChange={setT} type="password" />
      <button
        onClick={() => {
          setToken('platform', t.trim() || null);
          onSet();
        }}
      >
        Use token
      </button>
    </Section>
  );
}

function Tenants({ onSelect }: { onSelect: (id: string) => void }) {
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(() => platform.tenants({ status, cursor, limit: 25 }), [status, cursor]);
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
    <Section title="Tenants">
      <Field label="Status filter" value={status} onChange={setStatus} />
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items}
            columns={['id', 'slug', 'legalName', 'status', 'statusVersion']}
            actions={(r) => <button onClick={() => onSelect(String(r['id']))}>Open</button>}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>Provision tenant (API-056)</h3>
      <Field label="Slug" value={f.slug} onChange={(v) => setF({ ...f, slug: v })} />
      <Field
        label="Legal name"
        value={f.legalName}
        onChange={(v) => setF({ ...f, legalName: v })}
      />
      <Field
        label="Admin email"
        value={f.adminEmail}
        onChange={(v) => setF({ ...f, adminEmail: v })}
      />
      <Select
        label="Plan tier"
        value={f.planTier}
        options={['FREE', 'STANDARD', 'ENTERPRISE']}
        onChange={(v) => setF({ ...f, planTier: v })}
      />
      <Select
        label="Verified entity type (needed to activate the tenant)"
        value={f.entityType}
        options={['', 'DOMAIN', 'GSTIN', 'PAN']}
        onChange={(v) => setF({ ...f, entityType: v })}
      />
      {f.entityType ? (
        <Field
          label="Verified entity reference"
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
          }, 'Provisioning accepted')
        }
      >
        Provision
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
  const l = useLoad(() => platform.tenant(id), [id]);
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
    <Section title={`Tenant ${id}`}>
      <button onClick={onBack}>Back</button>
      <Status l={l} />
      {l.data ? <Table rows={[l.data]} /> : null}
      <h3>Transition (API-058)</h3>
      <label className="field">
        <span>Target</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          {TARGETS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <Field label="Reason" value={reason} onChange={setReason} />
      <label>
        <input
          type="checkbox"
          checked={emergency}
          onChange={(e) => setEmergency(e.target.checked)}
        />{' '}
        Emergency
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
          }, 'Request submitted')
        }
      >
        Request transition
      </button>
      {out ? <pre>{JSON.stringify(out, null, 2)}</pre> : null}
      <h3>Module entitlement (API-061)</h3>
      <Field label="Module code" value={module} onChange={setModule} />
      <Select label="Source" value={source} options={ENTITLEMENT_SOURCES} onChange={setSource} />
      <label>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{' '}
        Enabled
      </label>
      <button
        disabled={act.busy || !module}
        onClick={() => void act.run(() => platform.setEntitlement(id, module, { enabled, source }))}
      >
        Save entitlement
      </button>
      <h3>Quota limit (API-062)</h3>
      <Field label="Quota code" value={quota} onChange={setQuota} />
      <Field label="Limit (decimal string)" value={limit} onChange={setLimit} />
      <button
        disabled={act.busy || !quota}
        onClick={() => void act.run(() => platform.setQuota(id, quota, limit))}
      >
        Save quota
      </button>
      {act.note}
    </Section>
  );
}

function Approvals() {
  const [status, setStatus] = useState('PENDING');
  const l = useLoad(() => platform.approvals({ status }), [status]);
  const [comment, setComment] = useState('');
  const act = useAction(l.reload);
  return (
    <Section title="Approvals">
      <Field label="Status" value={status} onChange={setStatus} />
      <Field label="Decision comment" value={comment} onChange={setComment} />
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
  const l = useLoad(() => platform.flags(), []);
  const [v, setV] = useState<Record<string, string>>({});
  const [ov, setOv] = useState({ key: '', scope: '', ref: '', value: '' });
  const act = useAction(l.reload);
  const typed = (f: FlagDto, raw: string): boolean | string | number =>
    f.valueType === 'BOOLEAN' || f.valueType === 'boolean'
      ? raw === 'true'
      : f.valueType === 'NUMBER' || f.valueType === 'number'
        ? Number(raw)
        : raw;
  return (
    <Section title="Feature flags">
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
                  placeholder="new default"
                  onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                />
                <button
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(() => platform.setFlagDefault(f.key, typed(f, v[f.key] ?? '')))
                  }
                >
                  Set default
                </button>
              </>
            );
          }}
        />
      ) : null}
      <h3>Override (API-063)</h3>
      <Field label="Flag key" value={ov.key} onChange={(x) => setOv({ ...ov, key: x })} />
      <Field label="Scope" value={ov.scope} onChange={(x) => setOv({ ...ov, scope: x })} />
      <Field label="Scope ref" value={ov.ref} onChange={(x) => setOv({ ...ov, ref: x })} />
      <Field label="Value" value={ov.value} onChange={(x) => setOv({ ...ov, value: x })} />
      <button
        disabled={act.busy || !ov.key}
        onClick={() => {
          const f = l.data?.items.find((i) => i.key === ov.key);
          if (f)
            void act.run(() =>
              platform.setFlagOverride(ov.key, ov.scope, ov.ref, typed(f, ov.value)),
            );
        }}
      >
        Save override
      </button>
      {act.note}
    </Section>
  );
}

function Audit() {
  const [q, setQ] = useState({ tenantId: '', action: '', from: '', to: '' });
  const [applied, setApplied] = useState(q);
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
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
    <Section title="Platform audit">
      <Field label="Tenant id" value={q.tenantId} onChange={(v) => setQ({ ...q, tenantId: v })} />
      <Field label="Action" value={q.action} onChange={(v) => setQ({ ...q, action: v })} />
      <Field label="From" type="date" value={q.from} onChange={(v) => setQ({ ...q, from: v })} />
      <Field label="To" type="date" value={q.to} onChange={(v) => setQ({ ...q, to: v })} />
      <button
        onClick={() => {
          setCursor(undefined);
          setApplied(q);
        }}
      >
        Search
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

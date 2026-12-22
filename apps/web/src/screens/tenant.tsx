// Tenant admin screens over API-004..019, 020..025, 029, 032, 033, 042, 047..049.
// The UI only shows controls; every action is authorized by the server (UI hiding is not access control).
import { useState } from 'react';

import {
  authz,
  config,
  files,
  notifications,
  org,
  users,
  workflow,
  type Json,
  type RoleDto,
  type UserDto,
} from '../api/client.js';
import { useAuth } from '../auth.js';
import { useEntityChoices } from './org-structure.js';
import { Field, Pager, Section, Select, Status, Table, useAction, useLoad } from '../ui.js';
import { useI18n } from '../i18n/index.js';

// Locales accepted by API-006 (server: "locale must be en or hi").
const LOCALES = ['en', 'hi'];

export function Home() {
  const { t } = useI18n();
  const { me } = useAuth();
  if (!me) return null;
  return (
    <Section title={t('tenant.me')}>
      <Table rows={[{ ...me.user, tenantStatus: me.tenant.status }]} />
      <h3>{t('tenant.permissions')}</h3>
      <p>{me.permissions.join(', ') || 'none'}</p>
      <h3>{t('tenant.entitlements')}</h3>
      <pre>{JSON.stringify(me.entitlements, null, 2)}</pre>
    </Section>
  );
}

export function Users() {
  const { t } = useI18n();
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
    'users.list',
    () => users.list({ status: status || undefined, cursor, limit: 25 }),
    [status, cursor],
  );
  const act = useAction(l.reload);
  const [inv, setInv] = useState({ email: '', displayName: '', locale: 'en' });
  return (
    <Section title={t('tenant.users')}>
      <Field label={t('common.status_filter')} value={status} onChange={setStatus} />
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items as unknown as Record<string, unknown>[]}
            columns={['id', 'email', 'displayName', 'status', 'source', 'lastLoginAt']}
            actions={(r) => {
              const u = r as unknown as UserDto;
              const next = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
              return (
                <button
                  disabled={act.busy}
                  onClick={() => void act.run(() => users.patch(u.id, u.version, { status: next }))}
                >
                  {next === 'SUSPENDED' ? 'Suspend' : 'Reactivate'}
                </button>
              );
            }}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>{t('tenant.invite_user')}</h3>
      <Field
        label={t('tenant.email')}
        value={inv.email}
        onChange={(v) => setInv({ ...inv, email: v })}
      />
      <Field
        label={t('tenant.display_name')}
        value={inv.displayName}
        onChange={(v) => setInv({ ...inv, displayName: v })}
      />
      <Select
        label={t('tenant.locale')}
        value={inv.locale}
        options={LOCALES}
        onChange={(v) => setInv({ ...inv, locale: v })}
      />
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(
            () => users.invite({ ...inv, roleAssignments: [] }),
            t('msg.invitation_sent'),
          )
        }
      >
        {t('tenant.invite')}
      </button>
      {act.note}
    </Section>
  );
}

export function Roles() {
  const { t } = useI18n();
  const roles = useLoad('authz.roles', () => authz.roles({ limit: 100 }), []);
  const perms = useLoad('authz.permissions', () => authz.permissions(), []);
  const asg = useLoad(
    'authz.assignments',
    () => authz.assignments({ activeOn: new Date().toISOString().slice(0, 10) }),
    [],
  );
  const act = useAction(() => {
    roles.reload();
    asg.reload();
  });
  const [nr, setNr] = useState<{ code: string; name: string; permissions: string[] }>({
    code: '',
    name: '',
    permissions: [],
  });
  const [g, setG] = useState({
    userId: '',
    roleId: '',
    scopeType: 'TENANT',
    scopeId: '',
    effectiveFrom: '',
  });
  return (
    <>
      <Section title={t('tenant.roles')}>
        <Status l={roles} />
        {roles.data ? (
          <Table
            rows={roles.data.items as unknown as Record<string, unknown>[]}
            columns={['id', 'code', 'name', 'status', 'system', 'version']}
            actions={(r) => {
              const role = r as unknown as RoleDto;
              return (
                <button
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(() => authz.archiveRole(role.id, role.version), t('msg.archived'))
                  }
                >
                  {t('tenant.archive')}
                </button>
              );
            }}
          />
        ) : null}
        <h3>{t('tenant.create_custom_role')}</h3>
        <Field
          label={t('common.code')}
          value={nr.code}
          onChange={(v) => setNr({ ...nr, code: v })}
        />
        <Field
          label={t('common.name')}
          value={nr.name}
          onChange={(v) => setNr({ ...nr, name: v })}
        />
        <fieldset className="checklist">
          <legend>Permissions ({nr.permissions.length} selected)</legend>
          {(perms.data ?? []).map((p) => {
            const key = String(p.key ?? p.code ?? '');
            return (
              <label key={key} className="check">
                <input
                  type="checkbox"
                  checked={nr.permissions.includes(key)}
                  onChange={(e) =>
                    setNr({
                      ...nr,
                      permissions: e.target.checked
                        ? [...nr.permissions, key]
                        : nr.permissions.filter((x) => x !== key),
                    })
                  }
                />
                <span>{key}</span>
              </label>
            );
          })}
        </fieldset>
        <button
          disabled={act.busy}
          onClick={() =>
            void act.run(() =>
              authz.createRole({
                code: nr.code,
                name: nr.name,
                permissions: nr.permissions,
              }),
            )
          }
        >
          {t('tenant.create_role')}
        </button>
        {act.note}
      </Section>
      <Section title={t('tenant.role_assignments')}>
        <Status l={asg} />
        {asg.data ? (
          <Table
            rows={asg.data.items as unknown as Record<string, unknown>[]}
            actions={(r) => (
              <button
                disabled={act.busy}
                onClick={() =>
                  void act.run(
                    () =>
                      authz.endAssignment(
                        String(r['id']),
                        Number(r['version']),
                        new Date().toISOString().slice(0, 10),
                      ),
                    t('msg.ended'),
                  )
                }
              >
                {t('tenant.end_today')}
              </button>
            )}
          />
        ) : null}
        <h3>{t('tenant.grant')}</h3>
        <Field
          label={t('tenant.user_id')}
          value={g.userId}
          onChange={(v) => setG({ ...g, userId: v })}
        />
        <Field
          label={t('tenant.role_id')}
          value={g.roleId}
          onChange={(v) => setG({ ...g, roleId: v })}
        />
        <Field
          label={t('tenant.scope_type')}
          value={g.scopeType}
          onChange={(v) => setG({ ...g, scopeType: v })}
        />
        <Field
          label={t('tenant.scope_id')}
          value={g.scopeId}
          onChange={(v) => setG({ ...g, scopeId: v })}
        />
        <Field
          label={t('common.effective_from')}
          type="date"
          value={g.effectiveFrom}
          onChange={(v) => setG({ ...g, effectiveFrom: v })}
        />
        <button
          disabled={act.busy}
          onClick={() =>
            void act.run(() =>
              authz.grant({
                userId: g.userId,
                roleId: g.roleId,
                scopeType: g.scopeType,
                effectiveFrom: g.effectiveFrom,
                ...(g.scopeId ? { scopeId: g.scopeId } : {}),
              }),
            )
          }
        >
          {t('tenant.grant_')}
        </button>
      </Section>
    </>
  );
}

function TreeNodes({ nodes }: { nodes: Json[] }) {
  return (
    <ul>
      {nodes.map((n, i) => (
        <li key={String(n['id'] ?? i)}>
          {String(n['code'] ?? '')} {String(n['name'] ?? '')}{' '}
          <span className="muted">{String(n['kind'] ?? '')}</span>
          {Array.isArray(n['children']) && n['children'].length > 0 ? (
            <TreeNodes nodes={n['children'] as Json[]} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function OrgTree() {
  const { t } = useI18n();
  const [asOf, setAsOf] = useState('');
  const l = useLoad('org.tree', () => org.tree({ asOf: asOf || undefined, depth: 10 }), [asOf]);
  const act = useAction(l.reload);
  const ent = useEntityChoices();
  const [u, setU] = useState({
    legalEntityId: '',
    kind: 'DEPARTMENT',
    code: '',
    name: '',
    parentId: '',
    effectiveFrom: '',
  });
  return (
    <Section title={t('tenant.organisation_tree')}>
      <Field label={t('tenant.as_of')} type="date" value={asOf} onChange={setAsOf} />
      <Status l={l} />
      {l.data ? <TreeNodes nodes={l.data} /> : null}
      <h3>{t('tenant.create_unit')}</h3>
      <Select
        label={t('common.legal_entity')}
        value={u.legalEntityId}
        options={ent.options}
        onChange={(v) => setU({ ...u, legalEntityId: v })}
      />
      <Select
        label={t('tenant.kind')}
        value={u.kind}
        options={['DEPARTMENT', 'TEAM']}
        onChange={(v) => setU({ ...u, kind: v })}
      />
      {(['code', 'name', 'parentId'] as const).map((k) => (
        <Field key={k} label={k} value={u[k]} onChange={(v) => setU({ ...u, [k]: v })} />
      ))}
      <Field
        label={t('common.effectivefrom')}
        type="date"
        value={u.effectiveFrom}
        onChange={(v) => setU({ ...u, effectiveFrom: v })}
      />
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(() =>
            org.createUnit({
              legalEntityId: ent.idOf(u.legalEntityId),
              kind: u.kind,
              code: u.code,
              name: u.name,
              effectiveFrom: u.effectiveFrom,
              ...(u.parentId ? { parentId: u.parentId } : {}),
            }),
          )
        }
      >
        {t('common.create')}
      </button>
      {act.note}
    </Section>
  );
}

export function Config() {
  const { t } = useI18n();
  const ent = useLoad('config.entitlements', () => config.entitlements(), []);
  const [entity, setEntity] = useState('');
  const cf = useLoad(
    'config.customFields',
    () => config.customFields({ entity: entity || undefined }),
    [entity],
  );
  const act = useAction(cf.reload);
  const [def, setDef] = useState('{\n  \n}');
  return (
    <>
      <Section title={t('tenant.entitlements_and_quotas')}>
        <Status l={ent} />
        {ent.data ? (
          <>
            <pre>{JSON.stringify(ent.data.modules, null, 2)}</pre>
            <Table rows={ent.data.quotas} />
          </>
        ) : null}
      </Section>
      <Section title={t('tenant.custom_fields')}>
        <Field label={t('tenant.entity_filter')} value={entity} onChange={setEntity} />
        <Status l={cf} />
        {cf.data ? (
          <Table
            rows={cf.data.items}
            actions={(r) => (
              <button
                disabled={act.busy}
                onClick={() =>
                  void act.run(
                    () => config.publishCustomField(String(r['id']), Number(r['version'])),
                    t('msg.published'),
                  )
                }
              >
                {t('common.publish')}
              </button>
            )}
          />
        ) : null}
        <h3>{t('tenant.create_definition_json_body')}</h3>
        <textarea
          aria-label={t('tenant.create_definition_json_body')}
          rows={6}
          value={def}
          onChange={(e) => setDef(e.target.value)}
        />
        <button
          disabled={act.busy}
          onClick={() => void act.run(() => config.createCustomField(JSON.parse(def) as Json))}
        >
          {t('common.create')}
        </button>
        {act.note}
      </Section>
    </>
  );
}

export function Workflows() {
  const { t } = useI18n();
  const [cursor, setCursor] = useState<string>();
  const l = useLoad('workflow.definitions', () => workflow.definitions({ cursor }), [cursor]);
  return (
    <Section title={t('tenant.workflow_definitions')}>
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

export function Templates() {
  const { t } = useI18n();
  const [channel, setChannel] = useState('');
  const l = useLoad(
    'notifications.templates',
    () => notifications.templates({ channel: channel || undefined }),
    [channel],
  );
  return (
    <Section title={t('tenant.notification_templates')}>
      <Field label={t('tenant.channel_filter')} value={channel} onChange={setChannel} />
      <Status l={l} />
      {l.data ? <Table rows={l.data.items} /> : null}
    </Section>
  );
}

async function sha256Hex(b: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await b.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function Uploads() {
  const { t } = useI18n();
  const [purpose, setPurpose] = useState('');
  const [file, setFile] = useState<File>();
  const [log, setLog] = useState<string[]>([]);
  const act = useAction();
  const add = (s: string) => setLog((x) => [...x, s]);
  const upload = async () => {
    if (!file) return;
    setLog([]);
    const type = file.type || 'application/octet-stream';
    const init = await files.initiate({
      purpose,
      fileName: file.name,
      contentType: type,
      size: file.size,
      sha256: await sha256Hex(file),
    });
    add(`initiated ${init.data.objectId}`);
    const u = init.data.upload;
    if (u.method === 'PUT' && u.url.startsWith('http')) {
      // Provider presigned URL (public class): the browser uploads directly with the headers the API returned.
      const r = await fetch(u.url, { method: 'PUT', headers: u.headers ?? {}, body: file });
      if (!r.ok) throw new Error(`presigned upload failed: ${r.status}`);
      add('uploaded to provider');
    } else {
      await files.putContent(init.data.objectId, file, type);
      add('uploaded via API-048');
    }
    const done = await files.complete(init.data.objectId);
    add(`complete: ${JSON.stringify(done.data)}`);
  };
  return (
    <Section title={t('tenant.file_upload_test_api')}>
      <Field
        label={t('tenant.purpose')}
        value={purpose}
        placeholder={'org.entity_document'}
        onChange={setPurpose}
      />
      <input
        type="file"
        aria-label={t('tenant.file')}
        onChange={(e) => setFile(e.target.files?.[0])}
      />
      <button
        disabled={act.busy || !file || !purpose}
        onClick={() => void act.run(upload, t('msg.upload_flow_finished'))}
      >
        {t('tenant.upload')}
      </button>
      {act.note}
      <pre>{log.join('\n')}</pre>
    </Section>
  );
}

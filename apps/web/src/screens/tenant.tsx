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
import { Field, Pager, Section, Select, Status, Table, useAction, useLoad } from '../ui.js';

// Locales accepted by API-006 (server: "locale must be en or hi").
const LOCALES = ['en', 'hi'];

export function Home() {
  const { me } = useAuth();
  if (!me) return null;
  return (
    <Section title="Me (API-004)">
      <Table rows={[{ ...me.user, tenantStatus: me.tenant.status }]} />
      <h3>Permissions</h3>
      <p>{me.permissions.join(', ') || 'none'}</p>
      <h3>Entitlements</h3>
      <pre>{JSON.stringify(me.entitlements, null, 2)}</pre>
    </Section>
  );
}

export function Users() {
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
    () => users.list({ status: status || undefined, cursor, limit: 25 }),
    [status, cursor],
  );
  const act = useAction(l.reload);
  const [inv, setInv] = useState({ email: '', displayName: '', locale: 'en' });
  return (
    <Section title="Users">
      <Field label="Status filter" value={status} onChange={setStatus} />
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
      <h3>Invite user (API-006)</h3>
      <Field label="Email" value={inv.email} onChange={(v) => setInv({ ...inv, email: v })} />
      <Field
        label="Display name"
        value={inv.displayName}
        onChange={(v) => setInv({ ...inv, displayName: v })}
      />
      <Select
        label="Locale"
        value={inv.locale}
        options={LOCALES}
        onChange={(v) => setInv({ ...inv, locale: v })}
      />
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(() => users.invite({ ...inv, roleAssignments: [] }), 'Invitation sent')
        }
      >
        Invite
      </button>
      {act.note}
    </Section>
  );
}

export function Roles() {
  const roles = useLoad(() => authz.roles({ limit: 100 }), []);
  const perms = useLoad(() => authz.permissions(), []);
  const asg = useLoad(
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
      <Section title="Roles">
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
                    void act.run(() => authz.archiveRole(role.id, role.version), 'Archived')
                  }
                >
                  Archive
                </button>
              );
            }}
          />
        ) : null}
        <h3>Create custom role (API-015)</h3>
        <Field label="Code" value={nr.code} onChange={(v) => setNr({ ...nr, code: v })} />
        <Field label="Name" value={nr.name} onChange={(v) => setNr({ ...nr, name: v })} />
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
          Create role
        </button>
        {act.note}
      </Section>
      <Section title="Role assignments">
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
                    'Ended',
                  )
                }
              >
                End today
              </button>
            )}
          />
        ) : null}
        <h3>Grant (API-018)</h3>
        <Field label="User id" value={g.userId} onChange={(v) => setG({ ...g, userId: v })} />
        <Field label="Role id" value={g.roleId} onChange={(v) => setG({ ...g, roleId: v })} />
        <Field
          label="Scope type"
          value={g.scopeType}
          onChange={(v) => setG({ ...g, scopeType: v })}
        />
        <Field label="Scope id" value={g.scopeId} onChange={(v) => setG({ ...g, scopeId: v })} />
        <Field
          label="Effective from"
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
          Grant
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
  const [asOf, setAsOf] = useState('');
  const l = useLoad(() => org.tree({ asOf: asOf || undefined, depth: 10 }), [asOf]);
  const act = useAction(l.reload);
  const [u, setU] = useState({
    legalEntityId: '',
    kind: '',
    code: '',
    name: '',
    parentId: '',
    effectiveFrom: '',
  });
  return (
    <Section title="Organisation tree (API-025)">
      <Field label="As of" type="date" value={asOf} onChange={setAsOf} />
      <Status l={l} />
      {l.data ? <TreeNodes nodes={l.data} /> : null}
      <h3>Create unit (API-022)</h3>
      {(['legalEntityId', 'kind', 'code', 'name', 'parentId'] as const).map((k) => (
        <Field key={k} label={k} value={u[k]} onChange={(v) => setU({ ...u, [k]: v })} />
      ))}
      <Field
        label="effectiveFrom"
        type="date"
        value={u.effectiveFrom}
        onChange={(v) => setU({ ...u, effectiveFrom: v })}
      />
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(() =>
            org.createUnit({
              legalEntityId: u.legalEntityId,
              kind: u.kind,
              code: u.code,
              name: u.name,
              effectiveFrom: u.effectiveFrom,
              ...(u.parentId ? { parentId: u.parentId } : {}),
            }),
          )
        }
      >
        Create
      </button>
      {act.note}
    </Section>
  );
}

export function Config() {
  const ent = useLoad(() => config.entitlements(), []);
  const [entity, setEntity] = useState('');
  const cf = useLoad(() => config.customFields({ entity: entity || undefined }), [entity]);
  const act = useAction(cf.reload);
  const [def, setDef] = useState('{\n  \n}');
  return (
    <>
      <Section title="Entitlements and quotas (API-029)">
        <Status l={ent} />
        {ent.data ? (
          <>
            <pre>{JSON.stringify(ent.data.modules, null, 2)}</pre>
            <Table rows={ent.data.quotas} />
          </>
        ) : null}
      </Section>
      <Section title="Custom fields (API-032)">
        <Field label="Entity filter" value={entity} onChange={setEntity} />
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
                    'Published',
                  )
                }
              >
                Publish
              </button>
            )}
          />
        ) : null}
        <h3>Create definition (JSON body per CustomFieldDefinitionCreate)</h3>
        <textarea rows={6} value={def} onChange={(e) => setDef(e.target.value)} />
        <button
          disabled={act.busy}
          onClick={() => void act.run(() => config.createCustomField(JSON.parse(def) as Json))}
        >
          Create
        </button>
        {act.note}
      </Section>
    </>
  );
}

export function Workflows() {
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(() => workflow.definitions({ cursor }), [cursor]);
  return (
    <Section title="Workflow definitions (API-033)">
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
  const [channel, setChannel] = useState('');
  const l = useLoad(() => notifications.templates({ channel: channel || undefined }), [channel]);
  return (
    <Section title="Notification templates (API-042)">
      <Field label="Channel filter" value={channel} onChange={setChannel} />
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
    <Section title="File upload test (API-047..049)">
      <Field
        label="Purpose"
        value={purpose}
        placeholder="org.entity_document"
        onChange={setPurpose}
      />
      <input type="file" onChange={(e) => setFile(e.target.files?.[0])} />
      <button
        disabled={act.busy || !file || !purpose}
        onClick={() => void act.run(upload, 'Upload flow finished')}
      >
        Upload
      </button>
      {act.note}
      <pre>{log.join('\n')}</pre>
    </Section>
  );
}

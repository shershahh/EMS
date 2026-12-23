// Roles, permissions and role assignments (API-009..019). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { authz, type RoleDto } from '../../api/client.js';
import { Field, Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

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
          <legend>{t('tenant.permissions_selected', { n: nr.permissions.length })}</legend>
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

// Org tree as-of a date (API-023). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { org, type Json } from '../../api/client.js';
import { useEntityChoices } from './structure.js';
import { Field, Section, Select, Status, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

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

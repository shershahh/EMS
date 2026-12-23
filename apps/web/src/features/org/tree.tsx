// Org tree as-of a date (API-023). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { org, type Json } from '../../api/client.js';
import { useEntityChoices } from './structure.js';
import { Form, SelectField, TextField, useZodForm } from '../../forms/index.js';
import { orgUnitSchema } from '../../forms/schemas.js';
import { Field, Section, Status, useAction, useLoad } from '../../ui.js';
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
  const form = useZodForm(orgUnitSchema, {
    entity: '',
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
      <Form
        form={form}
        onValid={(f) =>
          act.run(() =>
            org.createUnit({
              legalEntityId: ent.idOf(f.entity),
              kind: f.kind,
              code: f.code,
              name: f.name,
              effectiveFrom: f.effectiveFrom,
              ...(f.parentId ? { parentId: f.parentId } : {}),
            }),
          )
        }
      >
        <SelectField
          form={form}
          name="entity"
          label={t('common.legal_entity')}
          options={ent.options}
        />
        <SelectField
          form={form}
          name="kind"
          label={t('tenant.kind')}
          options={['DEPARTMENT', 'TEAM']}
        />
        <TextField form={form} name="code" label={t('common.code')} />
        <TextField form={form} name="name" label={t('common.name')} />
        <TextField form={form} name="parentId" label={t('orgadmin.newparentid')} />
        <TextField form={form} name="effectiveFrom" type="date" label={t('common.effectivefrom')} />
        <button type="submit" disabled={act.busy}>
          {t('common.create')}
        </button>
      </Form>
      {act.note}
    </Section>
  );
}

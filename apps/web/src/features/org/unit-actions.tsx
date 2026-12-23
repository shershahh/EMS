// Org unit move/close over API-023 (GET/PATCH unit, If-Match) and API-024 (POST /units/{id}/moves, If-Match).
// The server enforces permissions, cycle checks and effective-dating; the UI only submits.
import { useState } from 'react';

import { orgAdmin, type Json } from '../../api/client.js';
import { Form, TextField, useZodForm } from '../../forms/index.js';
import { unitCloseSchema, unitLoadSchema, unitMoveSchema } from '../../forms/schemas.js';
import { Section, Table, useAction } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function OrgUnitActions() {
  const { t } = useI18n();
  const [id, setId] = useState('');
  const [unit, setUnit] = useState<Json>();
  const act = useAction();
  const loadForm = useZodForm(unitLoadSchema, { id: '' });
  const moveForm = useZodForm(unitMoveSchema, { newParentId: '', effectiveFrom: '' });
  const closeForm = useZodForm(unitCloseSchema, { effectiveTo: '' });

  const version = (): number => {
    const v = Number(unit?.['version']);
    if (!unit || !Number.isInteger(v)) throw new Error(t('msg.load_the_unit_first'));
    return v;
  };
  const reload = (): void => void orgAdmin.getUnit(id).then((r) => setUnit(r.data));

  return (
    <Section title={t('orgadmin.org_unit_move_close')}>
      <Form
        form={loadForm}
        onValid={(f) =>
          act.run(async () => {
            setId(f.id);
            setUnit((await orgAdmin.getUnit(f.id)).data);
          }, t('msg.loaded'))
        }
      >
        <TextField form={loadForm} name="id" label={t('orgadmin.unit_id')} />
        <button type="submit" disabled={act.busy}>
          {t('orgadmin.load_unit')}
        </button>
      </Form>
      {unit ? (
        <>
          <Table rows={[unit]} />
          <h3>{t('orgadmin.move_new_parent_effective')}</h3>
          <Form
            form={moveForm}
            onValid={(f) =>
              act.run(async () => {
                await orgAdmin.moveUnit(id, version(), f);
                reload();
              }, t('msg.moved'))
            }
          >
            <TextField form={moveForm} name="newParentId" label={t('orgadmin.newparentid')} />
            <TextField
              form={moveForm}
              name="effectiveFrom"
              type="date"
              label={t('common.effectivefrom')}
            />
            <button type="submit" disabled={act.busy}>
              {t('orgadmin.move')}
            </button>
          </Form>
          <h3>{t('orgadmin.close_set_effectiveto')}</h3>
          <Form
            form={closeForm}
            onValid={(f) =>
              act.run(async () => {
                await orgAdmin.closeUnit(id, version(), f.effectiveTo);
                reload();
              }, t('msg.closed'))
            }
          >
            <TextField
              form={closeForm}
              name="effectiveTo"
              type="date"
              label={t('orgadmin.effectiveto')}
            />
            <button type="submit" disabled={act.busy}>
              {t('orgadmin.close_unit')}
            </button>
          </Form>
        </>
      ) : null}
      {act.note}
    </Section>
  );
}

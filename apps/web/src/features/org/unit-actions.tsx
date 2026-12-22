// Org unit move/close over API-023 (GET/PATCH unit, If-Match) and API-024 (POST /units/{id}/moves, If-Match).
// The server enforces permissions, cycle checks and effective-dating; the UI only submits.
import { useState } from 'react';

import { orgAdmin, type Json } from '../../api/client.js';
import { Field, Section, Table, useAction } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function OrgUnitActions() {
  const { t } = useI18n();
  const [id, setId] = useState('');
  const [unit, setUnit] = useState<Json>();
  const [newParentId, setNewParentId] = useState('');
  const [moveFrom, setMoveFrom] = useState('');
  const [closeOn, setCloseOn] = useState('');
  const act = useAction();

  const version = (): number => {
    const v = Number(unit?.['version']);
    if (!unit || !Number.isInteger(v)) throw new Error(t('msg.load_the_unit_first'));
    return v;
  };
  const load = async (): Promise<void> => {
    setUnit((await orgAdmin.getUnit(id.trim())).data);
  };
  const reload = (): void => void orgAdmin.getUnit(id.trim()).then((r) => setUnit(r.data));

  return (
    <Section title={t('orgadmin.org_unit_move_close')}>
      <Field label={t('orgadmin.unit_id')} value={id} onChange={setId} />
      <button disabled={act.busy || !id.trim()} onClick={() => void act.run(load, t('msg.loaded'))}>
        {t('orgadmin.load_unit')}
      </button>
      {unit ? (
        <>
          <Table rows={[unit]} />
          <h3>{t('orgadmin.move_new_parent_effective')}</h3>
          <Field label={t('orgadmin.newparentid')} value={newParentId} onChange={setNewParentId} />
          <Field
            label={t('common.effectivefrom')}
            type="date"
            value={moveFrom}
            onChange={setMoveFrom}
          />
          <button
            disabled={act.busy || !newParentId || !moveFrom}
            onClick={() =>
              void act.run(async () => {
                await orgAdmin.moveUnit(id.trim(), version(), {
                  newParentId,
                  effectiveFrom: moveFrom,
                });
                reload();
              }, t('msg.moved'))
            }
          >
            {t('orgadmin.move')}
          </button>
          <h3>{t('orgadmin.close_set_effectiveto')}</h3>
          <Field
            label={t('orgadmin.effectiveto')}
            type="date"
            value={closeOn}
            onChange={setCloseOn}
          />
          <button
            disabled={act.busy || !closeOn}
            onClick={() =>
              void act.run(async () => {
                await orgAdmin.closeUnit(id.trim(), version(), closeOn);
                reload();
              }, t('msg.closed'))
            }
          >
            {t('orgadmin.close_unit')}
          </button>
        </>
      ) : null}
      {act.note}
    </Section>
  );
}

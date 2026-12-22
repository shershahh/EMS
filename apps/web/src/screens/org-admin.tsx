// Org unit move/close over API-023 (GET/PATCH unit, If-Match) and API-024 (POST /units/{id}/moves, If-Match).
// The server enforces permissions, cycle checks and effective-dating; the UI only submits.
import { useState } from 'react';

import { orgAdmin, type Json } from '../api/client.js';
import { Field, Section, Table, useAction } from '../ui.js';

export function OrgUnitActions() {
  const [id, setId] = useState('');
  const [unit, setUnit] = useState<Json>();
  const [newParentId, setNewParentId] = useState('');
  const [moveFrom, setMoveFrom] = useState('');
  const [closeOn, setCloseOn] = useState('');
  const act = useAction();

  const version = (): number => {
    const v = Number(unit?.['version']);
    if (!unit || !Number.isInteger(v)) throw new Error('Load the unit first');
    return v;
  };
  const load = async (): Promise<void> => {
    setUnit((await orgAdmin.getUnit(id.trim())).data);
  };
  const reload = (): void => void orgAdmin.getUnit(id.trim()).then((r) => setUnit(r.data));

  return (
    <Section title="Org unit move / close (API-023, API-024)">
      <Field label="Unit id" value={id} onChange={setId} />
      <button disabled={act.busy || !id.trim()} onClick={() => void act.run(load, 'Loaded')}>
        Load unit
      </button>
      {unit ? (
        <>
          <Table rows={[unit]} />
          <h3>Move (new parent, effective from)</h3>
          <Field label="newParentId" value={newParentId} onChange={setNewParentId} />
          <Field label="effectiveFrom" type="date" value={moveFrom} onChange={setMoveFrom} />
          <button
            disabled={act.busy || !newParentId || !moveFrom}
            onClick={() =>
              void act.run(async () => {
                await orgAdmin.moveUnit(id.trim(), version(), {
                  newParentId,
                  effectiveFrom: moveFrom,
                });
                reload();
              }, 'Moved')
            }
          >
            Move
          </button>
          <h3>Close (set effectiveTo)</h3>
          <Field label="effectiveTo" type="date" value={closeOn} onChange={setCloseOn} />
          <button
            disabled={act.busy || !closeOn}
            onClick={() =>
              void act.run(async () => {
                await orgAdmin.closeUnit(id.trim(), version(), closeOn);
                reload();
              }, 'Closed')
            }
          >
            Close unit
          </button>
        </>
      ) : null}
      {act.note}
    </Section>
  );
}

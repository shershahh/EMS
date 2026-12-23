// Org structure over API-020 (legal entities), 026 (locations), 028 (cost centres). Units (API-022) are created on the
// "Org tree" page; every create form picks the legal entity from the list instead of asking for a raw UUID.
import { useState } from 'react';

import { org, type Json } from '../../api/client.js';
import { Form, SelectField, TextField, useZodForm } from '../../forms/index.js';
import { costCentreSchema, legalEntitySchema, locationSchema } from '../../forms/schemas.js';
import { Pager, Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

const today = (): string => new Date().toISOString().slice(0, 10);
const label = (e: Json): string => `${String(e['code'])} — ${String(e['legalName'] ?? e['name'])}`;

/** Legal entities as `{ options, byLabel }` for a select; empty until loaded. */
export function useEntityChoices() {
  const l = useLoad('org.legalEntities', () => org.legalEntities({}), []);
  const items = l.data?.items ?? [];
  const byLabel = new Map(items.map((e) => [label(e), String(e['id'])]));
  return {
    load: l,
    options: ['', ...byLabel.keys()],
    idOf: (lbl: string) => byLabel.get(lbl) ?? '',
  };
}

type Choices = ReturnType<typeof useEntityChoices>;

export function LegalEntities({ onCreated }: { onCreated: () => void }) {
  const { t } = useI18n();
  const [cursor, setCursor] = useState<string>();
  const l = useLoad('org.legalEntities', () => org.legalEntities({ cursor }), [cursor]);
  const act = useAction(() => {
    l.reload();
    onCreated();
  });
  const form = useZodForm(legalEntitySchema, {
    code: '',
    legalName: '',
    pan: '',
    gstin: '',
    registeredStateCode: '',
    fiscalYearStartMonth: '4',
    effectiveFrom: today(),
  });
  return (
    <Section title={t('orgstructure.legal_entities')}>
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items}
            columns={['code', 'legalName', 'pan', 'gstin', 'registeredStateCode', 'effectiveFrom']}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>{t('orgstructure.create_legal_entity')}</h3>
      <Form
        form={form}
        onValid={(f) =>
          act.run(
            () =>
              org.createLegalEntity({
                code: f.code,
                legalName: f.legalName,
                fiscalYearStartMonth: Number(f.fiscalYearStartMonth),
                effectiveFrom: f.effectiveFrom,
                ...(f.pan ? { pan: f.pan } : {}),
                ...(f.gstin ? { gstin: f.gstin } : {}),
                ...(f.registeredStateCode ? { registeredStateCode: f.registeredStateCode } : {}),
              }),
            t('msg.legal_entity_created'),
          )
        }
      >
        <TextField form={form} name="code" label={t('common.code')} />
        <TextField form={form} name="legalName" label={t('common.legal_name')} />
        <TextField
          form={form}
          name="pan"
          label={t('orgstructure.pan_optional')}
          placeholder={'ABCDE1234F'}
        />
        <TextField
          form={form}
          name="gstin"
          label={t('orgstructure.gstin_optional')}
          placeholder={'22ABCDE1234F1Z5'}
        />
        <TextField
          form={form}
          name="registeredStateCode"
          label={t('orgstructure.registered_state_code_optional')}
        />
        <SelectField
          form={form}
          name="fiscalYearStartMonth"
          label={t('orgstructure.fiscal_year_starts_in')}
          options={Array.from({ length: 12 }, (_, i) => String(i + 1))}
        />
        <TextField
          form={form}
          name="effectiveFrom"
          type="date"
          label={t('common.effective_from')}
        />
        <button type="submit" disabled={act.busy}>
          {t('orgstructure.create_legal_entity')}
        </button>
      </Form>
      {act.note}
    </Section>
  );
}

export function Locations({ ent }: { ent: Choices }) {
  const { t } = useI18n();
  const [cursor, setCursor] = useState<string>();
  const l = useLoad('org.locations', () => org.locations({ cursor }), [cursor]);
  const act = useAction(l.reload);
  const form = useZodForm(locationSchema, {
    entity: '',
    code: '',
    name: '',
    timeZone: 'Asia/Kolkata',
    stateCode: '',
    address: '',
  });
  return (
    <Section title={t('orgstructure.locations')}>
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items}
            columns={['code', 'name', 'legalEntityId', 'timeZone', 'stateCode', 'effectiveFrom']}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>{t('orgstructure.create_location')}</h3>
      <Form
        form={form}
        onValid={(f) =>
          act.run(
            () =>
              org.createLocation({
                legalEntityId: ent.idOf(f.entity),
                code: f.code,
                name: f.name,
                timeZone: f.timeZone,
                ...(f.stateCode ? { stateCode: f.stateCode } : {}),
                ...(f.address ? { address: f.address } : {}),
              }),
            t('msg.location_created'),
          )
        }
      >
        <SelectField
          form={form}
          name="entity"
          label={t('common.legal_entity')}
          options={ent.options}
        />
        <TextField form={form} name="code" label={t('common.code')} />
        <TextField form={form} name="name" label={t('common.name')} />
        <TextField form={form} name="timeZone" label={t('orgstructure.time_zone_iana')} />
        <TextField form={form} name="stateCode" label={t('orgstructure.state_code_optional')} />
        <TextField
          form={form}
          name="address"
          label={t('orgstructure.address_optional_stored_encrypted')}
        />
        <button type="submit" disabled={act.busy}>
          {t('orgstructure.create_location')}
        </button>
      </Form>
      {act.note}
    </Section>
  );
}

export function CostCentres({ ent }: { ent: Choices }) {
  const { t } = useI18n();
  const [cursor, setCursor] = useState<string>();
  const l = useLoad('org.costCentres', () => org.costCentres({ cursor }), [cursor]);
  const act = useAction(l.reload);
  const form = useZodForm(costCentreSchema, {
    entity: '',
    code: '',
    name: '',
    effectiveFrom: today(),
  });
  return (
    <Section title={t('orgstructure.cost_centres')}>
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items}
            columns={['code', 'name', 'legalEntityId', 'effectiveFrom', 'effectiveTo']}
            actions={(r) =>
              r['effectiveTo'] ? null : (
                <button
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () =>
                        org.patchCostCentre(String(r['id']), Number(r['version']), {
                          effectiveTo: today(),
                        }),
                      t('msg.cost_centre_closed'),
                    )
                  }
                >
                  {t('orgstructure.close_today')}
                </button>
              )
            }
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>{t('orgstructure.create_cost_centre')}</h3>
      <Form
        form={form}
        onValid={(f) =>
          act.run(
            () =>
              org.createCostCentre({
                legalEntityId: ent.idOf(f.entity),
                code: f.code,
                name: f.name,
                effectiveFrom: f.effectiveFrom,
              }),
            t('msg.cost_centre_created'),
          )
        }
      >
        <SelectField
          form={form}
          name="entity"
          label={t('common.legal_entity')}
          options={ent.options}
        />
        <TextField form={form} name="code" label={t('common.code')} />
        <TextField form={form} name="name" label={t('common.name')} />
        <TextField
          form={form}
          name="effectiveFrom"
          type="date"
          label={t('common.effective_from')}
        />
        <button type="submit" disabled={act.busy}>
          {t('orgstructure.create_cost_centre')}
        </button>
      </Form>
      {act.note}
    </Section>
  );
}

export function OrgStructure() {
  const ent = useEntityChoices();
  return (
    <>
      <LegalEntities onCreated={ent.load.reload} />
      <Locations ent={ent} />
      <CostCentres ent={ent} />
    </>
  );
}

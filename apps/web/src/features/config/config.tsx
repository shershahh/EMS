// Entitlements and custom field definitions (API-029/030..). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { config, type Json } from '../../api/client.js';
import { Field, Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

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

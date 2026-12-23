// Workflow definitions list (API-033). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { workflow } from '../../api/client.js';
import { Pager, Section, Status, Table, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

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

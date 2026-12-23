// Notification templates list (API-042). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { notifications } from '../../api/client.js';
import { Field, Section, Status, Table, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function Templates() {
  const { t } = useI18n();
  const [channel, setChannel] = useState('');
  const l = useLoad(
    'notifications.templates',
    () => notifications.templates({ channel: channel || undefined }),
    [channel],
  );
  return (
    <Section title={t('tenant.notification_templates')}>
      <Field label={t('tenant.channel_filter')} value={channel} onChange={setChannel} />
      <Status l={l} />
      {l.data ? <Table rows={l.data.items} /> : null}
    </Section>
  );
}

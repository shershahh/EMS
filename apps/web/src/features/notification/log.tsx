// Notification admin: API-043 channel enablement (If-Match once a row exists) and API-044 delivery log.
import { useState } from 'react';

import { notificationLog, notificationAdmin } from '../../api/client.js';
import { Field, Pager, Section, Select, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

const CHANNELS = ['EMAIL', 'PUSH_WEB', 'IN_APP'];

function Channels() {
  const { t } = useI18n();
  const l = useLoad('notificationLog.channelConfig', () => notificationLog.channelConfig(), []);
  const act = useAction(l.reload);
  const [f, setF] = useState({ channel: 'EMAIL', enabled: true, senderName: '', replyTo: '' });
  const current = (l.data?.['items'] as Record<string, unknown>[] | undefined) ?? [];
  const row = current.find((c) => c['channel'] === f.channel);
  return (
    <Section title={t('notificationlog.channels')}>
      <Status l={l} />
      {l.data ? <Table rows={current} /> : null}
      <h3>{t('notificationlog.enable_or_disable_a')}</h3>
      <Select
        label={t('notificationlog.channel')}
        value={f.channel}
        options={CHANNELS}
        onChange={(v) => setF({ ...f, channel: v })}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={f.enabled}
          onChange={(e) => setF({ ...f, enabled: e.target.checked })}
        />
        <span>{t('notificationlog.enabled')}</span>
      </label>
      <Field
        label={t('notificationlog.sender_name_optional')}
        value={f.senderName}
        onChange={(v) => setF({ ...f, senderName: v })}
      />
      <Field
        label={t('notificationlog.reply_to_optional')}
        value={f.replyTo}
        onChange={(v) => setF({ ...f, replyTo: v })}
      />
      <button
        disabled={act.busy}
        onClick={() =>
          void act.run(
            () =>
              notificationAdmin.putChannel(
                {
                  channel: f.channel,
                  enabled: f.enabled,
                  ...(f.senderName ? { senderName: f.senderName } : {}),
                  ...(f.replyTo ? { replyTo: f.replyTo } : {}),
                },
                row ? Number(row['version']) : undefined,
              ),
            t('msg.channel_saved'),
          )
        }
      >
        {t('notificationlog.save_channel')}
      </button>
      {act.note}
    </Section>
  );
}

function Log() {
  const { t } = useI18n();
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
    'notificationLog.list',
    () =>
      notificationLog.list({
        channel: channel || undefined,
        status: status || undefined,
        cursor,
        limit: 50,
      }),
    [channel, status, cursor],
  );
  return (
    <Section title={t('notificationlog.delivery_log')}>
      <Select
        label={t('notificationlog.channel')}
        value={channel}
        options={['', ...CHANNELS]}
        onChange={(v) => {
          setCursor(undefined);
          setChannel(v);
        }}
      />
      <Field
        label={t('common.status')}
        value={status}
        onChange={(v) => {
          setCursor(undefined);
          setStatus(v);
        }}
      />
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

export function NotificationLog() {
  return (
    <>
      <Channels />
      <Log />
    </>
  );
}

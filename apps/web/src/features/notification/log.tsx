// Notification admin: API-043 channel enablement (If-Match once a row exists) and API-044 delivery log.
import { useState } from 'react';

import { notificationLog, notificationAdmin } from '../../api/client.js';
import { CheckField, Form, SelectField, TextField, useZodForm } from '../../forms/index.js';
import { channelConfigSchema } from '../../forms/schemas.js';
import { Field, Pager, Section, Select, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

const CHANNELS = ['EMAIL', 'PUSH_WEB', 'IN_APP'];

function Channels() {
  const { t } = useI18n();
  const l = useLoad('notificationLog.channelConfig', () => notificationLog.channelConfig(), []);
  const act = useAction(l.reload);
  const form = useZodForm(channelConfigSchema, {
    channel: 'EMAIL',
    enabled: true,
    senderName: '',
    replyTo: '',
  });
  const channel = form.watch('channel');
  const current = (l.data?.['items'] as Record<string, unknown>[] | undefined) ?? [];
  const row = current.find((c) => c['channel'] === channel);
  return (
    <Section title={t('notificationlog.channels')}>
      <Status l={l} />
      {l.data ? <Table rows={current} /> : null}
      <h3>{t('notificationlog.enable_or_disable_a')}</h3>
      <Form
        form={form}
        onValid={(f) =>
          act.run(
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
        <SelectField
          form={form}
          name="channel"
          label={t('notificationlog.channel')}
          options={CHANNELS}
        />
        <CheckField form={form} name="enabled" label={t('notificationlog.enabled')} />
        <TextField
          form={form}
          name="senderName"
          label={t('notificationlog.sender_name_optional')}
        />
        <TextField form={form} name="replyTo" label={t('notificationlog.reply_to_optional')} />
        <button type="submit" disabled={act.busy}>
          {t('notificationlog.save_channel')}
        </button>
      </Form>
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

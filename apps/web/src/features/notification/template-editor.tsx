// Notification template override editor over API-042 (GET templates, PUT /templates/{key}/overrides/{channel}/{locale}
// with optional If-Match on the override version, POST /templates/preview). Rendering and variable validation are
// server-side; the preview does not send recipient data.
import { useState } from 'react';

import { notificationAdmin, notifications, type Json, type TemplateDto } from '../../api/client.js';
import { Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function TemplateEditor() {
  const { t } = useI18n();
  const l = useLoad('notificationAdmin.list', () => notificationAdmin.list(), []);
  const act = useAction(l.reload);
  const [sel, setSel] = useState<TemplateDto>();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [vars, setVars] = useState('{}');
  const [preview, setPreview] = useState<Json>();

  const pick = (t: TemplateDto): void => {
    setSel(t);
    setSubject(t.effective.subject ?? '');
    setBody(t.effective.body);
    setPreview(undefined);
  };

  return (
    <Section title={t('notificationadmin.template_overrides')}>
      <Status l={l} />
      {l.data ? (
        <Table
          rows={l.data.items as unknown as Record<string, unknown>[]}
          columns={['key', 'channel', 'locale', 'category', 'version']}
          actions={(r) => (
            <button onClick={() => pick(r as unknown as TemplateDto)}>
              {t('notificationadmin.edit')}
            </button>
          )}
        />
      ) : null}
      {sel ? (
        <>
          <h3>
            {sel.key} / {sel.channel} / {sel.locale}
          </h3>
          <p className="muted">
            {t(sel.override ? 'notificationadmin.meta_override' : 'notificationadmin.meta', {
              vars: sel.variables.join(', ') || t('common.none'),
              source: sel.effective.source,
              version: sel.override ? sel.override.version : 0,
            })}
          </p>
          <label className="field">
            <span>{t('notificationadmin.subject')}</span>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('notificationadmin.body')}</span>
            <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('notificationadmin.preview_variables_json_object')}</span>
            <textarea rows={3} value={vars} onChange={(e) => setVars(e.target.value)} />
          </label>
          <p>
            <button
              disabled={act.busy}
              onClick={() =>
                void act.run(
                  () =>
                    notificationAdmin.putOverride(
                      sel,
                      { body, subject: subject === '' ? null : subject },
                      sel.override?.version,
                    ),
                  t('msg.override_saved'),
                )
              }
            >
              {t('common.save_override')}
            </button>{' '}
            <button
              disabled={act.busy}
              onClick={() =>
                void act.run(async () => {
                  let variables: Json;
                  try {
                    variables = JSON.parse(vars) as Json;
                  } catch {
                    throw new Error(t('msg.variables_are_not_valid_json'));
                  }
                  const res = await notifications.preview(sel.key, {
                    channel: sel.channel,
                    locale: sel.locale,
                    body,
                    subject: subject === '' ? null : subject,
                    variables,
                  });
                  setPreview(res.data);
                }, t('msg.preview_rendered'))
              }
            >
              {t('notificationadmin.preview')}
            </button>
          </p>
          {act.note}
          {preview ? <pre>{JSON.stringify(preview, null, 2)}</pre> : null}
        </>
      ) : null}
    </Section>
  );
}

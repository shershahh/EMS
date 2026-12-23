// Notification template override editor over API-042 (GET templates, PUT /templates/{key}/overrides/{channel}/{locale}
// with optional If-Match on the override version, POST /templates/preview). Rendering and variable validation are
// server-side; the preview does not send recipient data.
import { useState } from 'react';

import { notificationAdmin, notifications, type Json, type TemplateDto } from '../../api/client.js';
import { Form, TextAreaField, TextField, useZodForm } from '../../forms/index.js';
import { templateOverrideSchema } from '../../forms/schemas.js';
import { Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function TemplateEditor() {
  const { t } = useI18n();
  const l = useLoad('notificationAdmin.list', () => notificationAdmin.list(), []);
  const act = useAction(l.reload);
  const [sel, setSel] = useState<TemplateDto>();
  const form = useZodForm(templateOverrideSchema, { subject: '', body: '', variables: '{}' });
  const [preview, setPreview] = useState<Json>();

  const pick = (t: TemplateDto): void => {
    setSel(t);
    form.reset({ subject: t.effective.subject ?? '', body: t.effective.body, variables: '{}' });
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
          <Form
            form={form}
            onValid={(f) =>
              act.run(
                () =>
                  notificationAdmin.putOverride(
                    sel,
                    { body: f.body, subject: f.subject === '' ? null : f.subject },
                    sel.override?.version,
                  ),
                t('msg.override_saved'),
              )
            }
          >
            <TextField form={form} name="subject" label={t('notificationadmin.subject')} />
            <TextAreaField form={form} name="body" label={t('notificationadmin.body')} rows={8} />
            <TextAreaField
              form={form}
              name="variables"
              label={t('notificationadmin.preview_variables_json_object')}
              rows={3}
            />
            <p>
              <button type="submit" disabled={act.busy}>
                {t('common.save_override')}
              </button>{' '}
              <button
                type="button"
                disabled={act.busy}
                onClick={() =>
                  void form.handleSubmit((f) =>
                    act.run(async () => {
                      const res = await notifications.preview(sel.key, {
                        channel: sel.channel,
                        locale: sel.locale,
                        body: f.body,
                        subject: f.subject === '' ? null : f.subject,
                        variables: JSON.parse(f.variables) as Json,
                      });
                      setPreview(res.data);
                    }, t('msg.preview_rendered')),
                  )()
                }
              >
                {t('notificationadmin.preview')}
              </button>
            </p>
          </Form>
          {act.note}
          {preview ? <pre>{JSON.stringify(preview, null, 2)}</pre> : null}
        </>
      ) : null}
    </Section>
  );
}

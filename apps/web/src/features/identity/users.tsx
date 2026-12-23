// Users: list, status change and invite (API-005..008). The UI only shows controls; every action is authorized by the server.
import { useState } from 'react';

import { users, type UserDto } from '../../api/client.js';
import { Form, SelectField, TextField, useZodForm } from '../../forms/index.js';
import { inviteUserSchema } from '../../forms/schemas.js';
import { Field, Pager, Section, Status, Table, useAction, useLoad } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

// Locales accepted by API-006 (server: "locale must be en or hi").
const LOCALES = ['en', 'hi'];

export function Users() {
  const { t } = useI18n();
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const l = useLoad(
    'users.list',
    () => users.list({ status: status || undefined, cursor, limit: 25 }),
    [status, cursor],
  );
  const act = useAction(l.reload);
  const form = useZodForm(inviteUserSchema, { email: '', displayName: '', locale: 'en' });
  return (
    <Section title={t('tenant.users')}>
      <Field label={t('common.status_filter')} value={status} onChange={setStatus} />
      <Status l={l} />
      {l.data ? (
        <>
          <Table
            rows={l.data.items as unknown as Record<string, unknown>[]}
            columns={['id', 'email', 'displayName', 'status', 'source', 'lastLoginAt']}
            actions={(r) => {
              const u = r as unknown as UserDto;
              const next = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
              return (
                <button
                  disabled={act.busy}
                  onClick={() => void act.run(() => users.patch(u.id, u.version, { status: next }))}
                >
                  {next === 'SUSPENDED' ? t('users.suspend') : t('users.reactivate')}
                </button>
              );
            }}
          />
          <Pager cursor={cursor} next={l.data.nextCursor} onCursor={setCursor} />
        </>
      ) : null}
      <h3>{t('tenant.invite_user')}</h3>
      <Form
        form={form}
        onValid={(inv) =>
          act.run(() => users.invite({ ...inv, roleAssignments: [] }), t('msg.invitation_sent'))
        }
      >
        <TextField form={form} name="email" label={t('tenant.email')} />
        <TextField form={form} name="displayName" label={t('tenant.display_name')} />
        <SelectField form={form} name="locale" label={t('tenant.locale')} options={LOCALES} />
        <button type="submit" disabled={act.busy}>
          {t('tenant.invite')}
        </button>
      </Form>
      {act.note}
    </Section>
  );
}

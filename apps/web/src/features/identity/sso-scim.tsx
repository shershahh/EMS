// SSO and SCIM token admin over API-013 (PUT /identity/sso) and API-012 (issue/revoke SCIM token).
// Both require step-up on the server; a step-up failure is shown as the Problem+JSON text. The SCIM secret is
// returned once: it is kept in component state only (never logged or stored) until dismissed.
import { useState } from 'react';

import { identityAdmin, type Json } from '../../api/client.js';
import { CheckField, Form, TextAreaField, TextField, useZodForm } from '../../forms/index.js';
import { scimRevokeSchema, scimTokenSchema, ssoSchema } from '../../forms/schemas.js';
import { Section, Table, useAction } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function IdentityAdmin() {
  const { t } = useI18n();
  const ssoForm = useZodForm(ssoSchema, {
    samlMetadataUrl: '',
    samlMetadataXml: '',
    enforceSso: false,
    mfaRequired: false,
    // The server ETags the SSO row (If-Match required once it exists); there is no GET, so the last version is carried.
    version: '',
  });
  const [ssoOut, setSsoOut] = useState<Json>();
  const a1 = useAction();

  const tokForm = useZodForm(scimTokenSchema, { name: '', expiresAt: '' });
  const [issued, setIssued] = useState<{ id: string; prefix: string; secret: string }>();
  const revokeForm = useZodForm(scimRevokeSchema, { tokenId: '' });
  const a2 = useAction();

  return (
    <>
      <Section title={t('identityadmin.sso_mfa_policy')}>
        <Form
          form={ssoForm}
          onValid={(f) =>
            a1.run(async () => {
              const res = await identityAdmin.putSso(
                {
                  enforceSso: f.enforceSso,
                  mfaRequired: f.mfaRequired,
                  ...(f.samlMetadataUrl ? { samlMetadataUrl: f.samlMetadataUrl } : {}),
                  ...(f.samlMetadataXml ? { samlMetadataXml: f.samlMetadataXml } : {}),
                },
                f.version === '' ? undefined : Number(f.version),
              );
              const ver = (res.data as { version?: unknown }).version;
              if (typeof ver === 'number') ssoForm.setValue('version', String(ver));
              setSsoOut(res.data);
            }, t('msg.sso_configuration_saved'))
          }
        >
          <TextField
            form={ssoForm}
            name="samlMetadataUrl"
            label={t('identityadmin.samlmetadataurl_https')}
          />
          <TextAreaField
            form={ssoForm}
            name="samlMetadataXml"
            label={t('identityadmin.samlmetadataxml_alternative_to_url')}
            rows={5}
          />
          <CheckField form={ssoForm} name="enforceSso" label={t('identityadmin.enforce_sso')} />{' '}
          <CheckField form={ssoForm} name="mfaRequired" label={t('identityadmin.mfa_required')} />
          <TextField
            form={ssoForm}
            name="version"
            label={t('identityadmin.if_match_version_blank')}
          />
          <p>
            <button type="submit" disabled={a1.busy}>
              {t('identityadmin.save')}
            </button>
          </p>
        </Form>
        {a1.note}
        {ssoOut ? <Table rows={[ssoOut]} /> : null}
      </Section>

      <Section title={t('identityadmin.scim_tokens')}>
        <Form
          form={tokForm}
          onValid={(f) =>
            a2.run(async () => {
              const res = await identityAdmin.issueScimToken({
                name: f.name,
                ...(f.expiresAt ? { expiresAt: new Date(f.expiresAt).toISOString() } : {}),
              });
              setIssued(res.data);
            }, t('msg.token_issued'))
          }
        >
          <TextField form={tokForm} name="name" label={t('identityadmin.name')} />
          <TextField
            form={tokForm}
            name="expiresAt"
            type="datetime-local"
            label={t('identityadmin.expiresat_optional_max_1')}
          />
          <button type="submit" disabled={a2.busy}>
            {t('identityadmin.issue_token')}
          </button>
        </Form>
        {issued ? (
          <div>
            <p className="ok">
              {t('identityadmin.secret_once', { id: issued.id, prefix: issued.prefix })}
            </p>
            <pre>{issued.secret}</pre>
            <button onClick={() => setIssued(undefined)}>{t('identityadmin.dismiss')}</button>
          </div>
        ) : null}
        <h3>{t('identityadmin.revoke_token')}</h3>
        <Form
          form={revokeForm}
          onValid={(f) =>
            a2.run(() => identityAdmin.revokeScimToken(f.tokenId), t('msg.token_revoked'))
          }
        >
          <TextField form={revokeForm} name="tokenId" label={t('identityadmin.token_id')} />
          <button type="submit" disabled={a2.busy}>
            {t('identityadmin.revoke')}
          </button>
        </Form>
        {a2.note}
      </Section>
    </>
  );
}

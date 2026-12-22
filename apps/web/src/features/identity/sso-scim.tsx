// SSO and SCIM token admin over API-013 (PUT /identity/sso) and API-012 (issue/revoke SCIM token).
// Both require step-up on the server; a step-up failure is shown as the Problem+JSON text. The SCIM secret is
// returned once: it is kept in component state only (never logged or stored) until dismissed.
import { useState } from 'react';

import { identityAdmin, type Json } from '../../api/client.js';
import { Field, Section, Table, useAction } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function IdentityAdmin() {
  const { t } = useI18n();
  const [sso, setSso] = useState({
    samlMetadataUrl: '',
    samlMetadataXml: '',
    enforceSso: false,
    mfaRequired: false,
  });
  const [ssoOut, setSsoOut] = useState<Json>();
  // The server ETags the SSO row (If-Match required once it exists); there is no GET, so we carry the last version.
  const [ssoVersion, setSsoVersion] = useState('');
  const a1 = useAction();

  const [tok, setTok] = useState({ name: '', expiresAt: '' });
  const [issued, setIssued] = useState<{ id: string; prefix: string; secret: string }>();
  const [revokeId, setRevokeId] = useState('');
  const a2 = useAction();

  return (
    <>
      <Section title={t('identityadmin.sso_mfa_policy')}>
        <Field
          label={t('identityadmin.samlmetadataurl_https')}
          value={sso.samlMetadataUrl}
          onChange={(v) => setSso({ ...sso, samlMetadataUrl: v })}
        />
        <label className="field">
          <span>{t('identityadmin.samlmetadataxml_alternative_to_url')}</span>
          <textarea
            rows={5}
            value={sso.samlMetadataXml}
            onChange={(e) => setSso({ ...sso, samlMetadataXml: e.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={sso.enforceSso}
            onChange={(e) => setSso({ ...sso, enforceSso: e.target.checked })}
          />{' '}
          enforceSso
        </label>{' '}
        <label>
          <input
            type="checkbox"
            checked={sso.mfaRequired}
            onChange={(e) => setSso({ ...sso, mfaRequired: e.target.checked })}
          />{' '}
          mfaRequired
        </label>
        <Field
          label={t('identityadmin.if_match_version_blank')}
          value={ssoVersion}
          onChange={setSsoVersion}
        />
        <p>
          <button
            disabled={a1.busy}
            onClick={() =>
              void a1.run(async () => {
                const v = ssoVersion.trim();
                const res = await identityAdmin.putSso(
                  {
                    enforceSso: sso.enforceSso,
                    mfaRequired: sso.mfaRequired,
                    ...(sso.samlMetadataUrl ? { samlMetadataUrl: sso.samlMetadataUrl } : {}),
                    ...(sso.samlMetadataXml ? { samlMetadataXml: sso.samlMetadataXml } : {}),
                  },
                  v === '' ? undefined : Number(v),
                );
                const ver = (res.data as { version?: unknown }).version;
                if (typeof ver === 'number') setSsoVersion(String(ver));
                setSsoOut(res.data);
              }, t('msg.sso_configuration_saved'))
            }
          >
            {t('identityadmin.save')}
          </button>
        </p>
        {a1.note}
        {ssoOut ? <Table rows={[ssoOut]} /> : null}
      </Section>

      <Section title={t('identityadmin.scim_tokens')}>
        <Field
          label={t('identityadmin.name')}
          value={tok.name}
          onChange={(v) => setTok({ ...tok, name: v })}
        />
        <Field
          label={t('identityadmin.expiresat_optional_max_1')}
          type="datetime-local"
          value={tok.expiresAt}
          onChange={(v) => setTok({ ...tok, expiresAt: v })}
        />
        <button
          disabled={a2.busy || !tok.name}
          onClick={() =>
            void a2.run(async () => {
              const res = await identityAdmin.issueScimToken({
                name: tok.name,
                ...(tok.expiresAt ? { expiresAt: new Date(tok.expiresAt).toISOString() } : {}),
              });
              setIssued(res.data);
            }, t('msg.token_issued'))
          }
        >
          {t('identityadmin.issue_token')}
        </button>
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
        <Field label={t('identityadmin.token_id')} value={revokeId} onChange={setRevokeId} />
        <button
          disabled={a2.busy || !revokeId}
          onClick={() =>
            void a2.run(
              () => identityAdmin.revokeScimToken(revokeId.trim()),
              t('msg.token_revoked'),
            )
          }
        >
          {t('identityadmin.revoke')}
        </button>
        {a2.note}
      </Section>
    </>
  );
}

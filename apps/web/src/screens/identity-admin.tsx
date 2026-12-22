// SSO and SCIM token admin over API-013 (PUT /identity/sso) and API-012 (issue/revoke SCIM token).
// Both require step-up on the server; a step-up failure is shown as the Problem+JSON text. The SCIM secret is
// returned once: it is kept in component state only (never logged or stored) until dismissed.
import { useState } from 'react';

import { identityAdmin, type Json } from '../api/client.js';
import { Field, Section, Table, useAction } from '../ui.js';

export function IdentityAdmin() {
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
      <Section title="SSO / MFA policy (API-013)">
        <Field
          label="samlMetadataUrl (https)"
          value={sso.samlMetadataUrl}
          onChange={(v) => setSso({ ...sso, samlMetadataUrl: v })}
        />
        <label className="field">
          <span>samlMetadataXml (alternative to URL)</span>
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
          label="If-Match version (blank for the first save; filled after each save)"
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
              }, 'SSO configuration saved')
            }
          >
            Save
          </button>
        </p>
        {a1.note}
        {ssoOut ? <Table rows={[ssoOut]} /> : null}
      </Section>

      <Section title="SCIM tokens (API-012)">
        <Field label="name" value={tok.name} onChange={(v) => setTok({ ...tok, name: v })} />
        <Field
          label="expiresAt (optional, max 1 year)"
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
            }, 'Token issued')
          }
        >
          Issue token
        </button>
        {issued ? (
          <div>
            <p className="ok">
              Copy the secret now; it is shown only once. id {issued.id}, prefix {issued.prefix}
            </p>
            <pre>{issued.secret}</pre>
            <button onClick={() => setIssued(undefined)}>Dismiss</button>
          </div>
        ) : null}
        <h3>Revoke token</h3>
        <Field label="Token id" value={revokeId} onChange={setRevokeId} />
        <button
          disabled={a2.busy || !revokeId}
          onClick={() =>
            void a2.run(() => identityAdmin.revokeScimToken(revokeId.trim()), 'Token revoked')
          }
        >
          Revoke
        </button>
        {a2.note}
      </Section>
    </>
  );
}

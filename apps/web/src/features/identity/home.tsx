// Tenant home: signed-in user, permissions and entitlements (API-004). The UI only shows controls; every action is authorized by the server.
import { useAuth } from '../../auth.js';
import { Section, Table } from '../../ui.js';
import { useI18n } from '../../i18n/index.js';

export function Home() {
  const { t } = useI18n();
  const { me } = useAuth();
  if (!me) return null;
  return (
    <Section title={t('tenant.me')}>
      <Table rows={[{ ...me.user, tenantStatus: me.tenant.status }]} />
      <h3>{t('tenant.permissions')}</h3>
      <p>{me.permissions.join(', ') || t('common.none')}</p>
      <h3>{t('tenant.entitlements')}</h3>
      <pre>{JSON.stringify(me.entitlements, null, 2)}</pre>
    </Section>
  );
}

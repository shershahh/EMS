import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { AuthProvider, startLogin, useAuth } from './auth.js';
import { PlatformConsole } from './console/platform.js';
import { Home } from './features/identity/home.js';
import { Users } from './features/identity/users.js';
import { Roles } from './features/authz/roles.js';
import { OrgTree } from './features/org/tree.js';
import { Config } from './features/config/config.js';
import { Workflows } from './features/workflow/definitions.js';
import { Templates } from './features/notification/templates.js';
import { Uploads } from './features/files/uploads.js';
import { IdentityAdmin } from './features/identity/sso-scim.js';
import { TemplateEditor } from './features/notification/template-editor.js';
import { AuditAdmin } from './features/audit/audit-admin.js';
import { NotificationLog } from './features/notification/log.js';
import { OrgUnitActions } from './features/org/unit-actions.js';
import { OrgStructure } from './features/org/structure.js';
import { WorkflowDesigner } from './features/workflow/designer.js';
import { I18nProvider, LOCALES, useI18n, type Locale, type MessageKey } from './i18n/index.js';
import { THEMES, useShell, type Theme } from './store.js';
import { QueryProvider, QueryScope } from './query.js';
import { Link, legacyHashTarget, navigate, pathFor, useRoute } from './router.js';
import { errText } from './ui.js';
import './tailwind.css';
import './styles.css';

const TENANT_PAGES: Record<string, { label: MessageKey; el: () => React.JSX.Element | null }> = {
  home: { label: 'nav.t.home', el: Home },
  users: { label: 'nav.t.users', el: Users },
  roles: { label: 'nav.t.roles', el: Roles },
  org: { label: 'nav.t.org', el: OrgTree },
  orgstructure: { label: 'nav.t.orgstructure', el: OrgStructure },
  config: { label: 'nav.t.config', el: Config },
  workflows: { label: 'nav.t.workflows', el: Workflows },
  templates: { label: 'nav.t.templates', el: Templates },
  uploads: { label: 'nav.t.uploads', el: Uploads },
  designer: { label: 'nav.t.designer', el: WorkflowDesigner },
  orgunits: { label: 'nav.t.orgunits', el: OrgUnitActions },
  identity: { label: 'nav.t.identity', el: IdentityAdmin },
  tpledit: { label: 'nav.t.tpledit', el: TemplateEditor },
  notiflog: { label: 'nav.t.notiflog', el: NotificationLog },
  audit: { label: 'nav.t.audit', el: AuditAdmin },
};
const PLATFORM_PAGES: Record<string, MessageKey> = {
  tenants: 'nav.p.tenants',
  approvals: 'nav.p.approvals',
  flags: 'nav.p.flags',
  storage: 'nav.p.storage',
  audit: 'nav.p.audit',
  kms: 'nav.p.kms',
  dlq: 'nav.p.dlq',
};

// Tenant lifecycle notices (R0 LLD §12 "Capability banner"). The server's TenantGuard is what blocks writes; the API
// returns no capability matrix in /me in R0, so the banner follows the tenant status.
const NOTICE_BY_STATUS: Record<string, MessageKey | undefined> = {
  PAST_DUE: 'tenant.notice.PAST_DUE',
  RESTRICTED: 'tenant.notice.RESTRICTED',
  SECURITY_LOCK: 'tenant.notice.SECURITY_LOCK',
  OFFBOARDING: 'tenant.notice.OFFBOARDING',
};
const LOCALE_NAMES: Record<Locale, string> = { en: 'English', hi: 'हिन्दी' };

function Login() {
  const { t } = useI18n();
  const { error } = useAuth();
  const [err, setErr] = useState<string>();
  return (
    <section className="panel signin">
      <h2>{t('auth.title')}</h2>
      <p className="muted">{t('auth.intro')}</p>
      {error ? (
        <p className="msg err" role="alert">
          {error}
        </p>
      ) : null}
      {err ? (
        <p className="msg err" role="alert">
          {err}
        </p>
      ) : null}
      <button onClick={() => void startLogin().catch((e: unknown) => setErr(errText(e)))}>
        {t('auth.signIn')}
      </button>
    </section>
  );
}

/** Cache scope: the platform console, or the signed-in tenant (LLD §12: keys are [tenantId, resource, params]). */
function Scoped() {
  const { me } = useAuth();
  const { area } = useRoute();
  return (
    <QueryScope scope={area === 'p' ? 'platform' : (me?.tenant.id ?? 'anonymous')}>
      <App />
    </QueryScope>
  );
}

function App() {
  const { t, locale, setLocale } = useI18n();
  const theme = useShell((st) => st.theme);
  const setTheme = useShell((st) => st.setTheme);
  useEffect(() => {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset['theme'] = theme;
  }, [theme]);
  const { me, ready, logout } = useAuth();
  const { area, page, known } = useRoute();
  // Once the session bootstrap is done (it reads ?code on `/`), move old `#/t/x` links and unknown paths to a real route.
  useEffect(() => {
    if (!ready) return;
    const legacy = legacyHashTarget(window.location.hash);
    if (legacy) navigate(legacy, true);
    else if (!known) navigate(pathFor(area, ''), true);
  }, [ready, known, area]);
  if (!ready)
    return (
      <p className="loading content" role="status">
        <span className="spinner" aria-hidden="true" />
        {t('app.loading')}
      </p>
    );
  const platform = area === 'p';
  const current = page || (platform ? 'tenants' : 'home');
  const Tenant = TENANT_PAGES[current]?.el ?? Home;
  const items: [string, MessageKey][] = platform
    ? Object.entries(PLATFORM_PAGES)
    : me
      ? Object.entries(TENANT_PAGES).map(([k, v]) => [k, v.label] as [string, MessageKey])
      : [];
  const tenantNotice = !platform && me ? NOTICE_BY_STATUS[me.tenant.status] : undefined;
  return (
    <div className="shell">
      <a className="skip" href="#main">
        {t('app.skip')}
      </a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            E
          </span>
          <span>
            {t('app.name')}
            <small>{t('app.tagline')}</small>
          </span>
        </div>
        <div className="realms">
          <Link area="t" page="home" aria-current={platform ? undefined : 'true'}>
            {t('realm.tenant')}
          </Link>
          <Link area="p" page="tenants" aria-current={platform ? 'true' : undefined}>
            {t('realm.platform')}
          </Link>
        </div>
        <nav className="nav" aria-label={platform ? t('nav.platform') : t('nav.tenant')}>
          {items.map(([k, label]) => (
            <Link
              key={k}
              area={platform ? 'p' : 't'}
              page={k}
              aria-current={k === current ? 'page' : undefined}
            >
              {t(label)}
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          <label className="lang">
            <span>{t('app.language')}</span>
            <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {LOCALE_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
          <label className="lang">
            <span>{t('app.theme')}</span>
            <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              {THEMES.map((x) => (
                <option key={x} value={x}>
                  {t(`app.theme.${x}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          {me ? (
            <>
              <span className="who" title={me.user.email ?? undefined}>
                {me.user.displayName || me.user.email}
              </span>
              <button onClick={() => void logout()}>{t('auth.signOut')}</button>
            </>
          ) : null}
        </div>
      </aside>
      <div className="content">
        {tenantNotice ? (
          <p className="banner" role="status">
            {t(tenantNotice)}
          </p>
        ) : null}
        <main id="main">
          {platform ? <PlatformConsole page={current} /> : me ? <Tenant /> : <Login />}
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing');

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <AuthProvider>
        <QueryProvider>
          <Scoped />
        </QueryProvider>
      </AuthProvider>
    </I18nProvider>
  </StrictMode>,
);

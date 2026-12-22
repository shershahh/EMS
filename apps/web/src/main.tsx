import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { AuthProvider, startLogin, useAuth } from './auth.js';
import { PlatformConsole } from './screens/platform.js';
import {
  Config,
  Home,
  OrgTree,
  Roles,
  Templates,
  Uploads,
  Users,
  Workflows,
} from './screens/tenant.js';
import { IdentityAdmin } from './screens/identity-admin.js';
import { TemplateEditor } from './screens/notification-admin.js';
import { OrgUnitActions } from './screens/org-admin.js';
import { WorkflowDesigner } from './screens/workflow-designer.js';
import { errText } from './ui.js';
import './styles.css';

const TENANT_PAGES: Record<string, { label: string; el: () => React.JSX.Element | null }> = {
  home: { label: 'Home', el: Home },
  users: { label: 'Users', el: Users },
  roles: { label: 'Roles', el: Roles },
  org: { label: 'Org tree', el: OrgTree },
  config: { label: 'Config', el: Config },
  workflows: { label: 'Workflows', el: Workflows },
  templates: { label: 'Templates', el: Templates },
  uploads: { label: 'Uploads', el: Uploads },
  designer: { label: 'Workflow designer', el: WorkflowDesigner },
  orgunits: { label: 'Org unit actions', el: OrgUnitActions },
  identity: { label: 'SSO / SCIM', el: IdentityAdmin },
  tpledit: { label: 'Template editor', el: TemplateEditor },
};
const PLATFORM_PAGES: Record<string, string> = {
  tenants: 'Tenants',
  approvals: 'Approvals',
  flags: 'Feature flags',
  storage: 'Storage providers',
  audit: 'Audit',
  kms: 'KMS telemetry',
  dlq: 'DLQ',
};

// Minimal hash router (no router dependency): #/t/<page> tenant admin, #/p/<page> platform console.
function useRoute(): [string, string] {
  const parse = (): [string, string] => {
    const [, area = 't', page = ''] = window.location.hash.split('/');
    return [area, page];
  };
  const [r, setR] = useState(parse);
  useEffect(() => {
    const h = () => setR(parse());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  return r;
}

function Login() {
  const { error } = useAuth();
  const [err, setErr] = useState<string>();
  return (
    <section className="panel signin">
      <h2>Sign in to EMS</h2>
      <p className="muted">Use your organisation's single sign-on to continue.</p>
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
        Sign in with SSO
      </button>
    </section>
  );
}

function App() {
  const { me, ready, logout } = useAuth();
  const [area, page] = useRoute();
  if (!ready)
    return (
      <p className="loading content" role="status">
        <span className="spinner" aria-hidden="true" />
        Loading
      </p>
    );
  const platform = area === 'p';
  const current = page || (platform ? 'tenants' : 'home');
  const Tenant = TENANT_PAGES[current]?.el ?? Home;
  const items: [string, string][] = platform
    ? Object.entries(PLATFORM_PAGES)
    : me
      ? Object.entries(TENANT_PAGES).map(([k, v]) => [k, v.label] as [string, string])
      : [];
  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            E
          </span>
          <span>
            EMS
            <small>Employee management</small>
          </span>
        </div>
        <div className="realms">
          <a href="#/t/home" aria-current={platform ? undefined : 'true'}>
            Tenant admin
          </a>
          <a href="#/p/tenants" aria-current={platform ? 'true' : undefined}>
            Platform
          </a>
        </div>
        <nav className="nav" aria-label={platform ? 'Platform console' : 'Tenant admin'}>
          {items.map(([k, label]) => (
            <a
              key={k}
              href={`#/${platform ? 'p' : 't'}/${k}`}
              aria-current={k === current ? 'page' : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        {me ? (
          <div className="sidebar-foot">
            <span className="who" title={me.user.email ?? undefined}>
              {me.user.displayName || me.user.email}
            </span>
            <button onClick={() => void logout()}>Sign out</button>
          </div>
        ) : null}
      </aside>
      <div className="content">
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
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);

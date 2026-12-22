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
    <section>
      <h2>Sign in</h2>
      {error ? <p className="err">{error}</p> : null}
      {err ? <p className="err">{err}</p> : null}
      <button onClick={() => void startLogin().catch((e: unknown) => setErr(errText(e)))}>
        Sign in with SSO
      </button>
    </section>
  );
}

function App() {
  const { me, ready, logout } = useAuth();
  const [area, page] = useRoute();
  if (!ready) return <p className="muted">Loading...</p>;
  const platform = area === 'p';
  const Tenant = TENANT_PAGES[page || 'home']?.el ?? Home;
  return (
    <div className="shell">
      <header>
        <strong>EMS</strong>
        <a href="#/t/home">Tenant admin</a>
        <a href="#/p/tenants">Platform console</a>
        <span className="spacer" />
        {me ? <button onClick={() => void logout()}>Sign out</button> : null}
      </header>
      <nav>
        {platform
          ? Object.entries(PLATFORM_PAGES).map(([k, v]) => (
              <a key={k} href={`#/p/${k}`}>
                {v}
              </a>
            ))
          : me
            ? Object.entries(TENANT_PAGES).map(([k, v]) => (
                <a key={k} href={`#/t/${k}`}>
                  {v.label}
                </a>
              ))
            : null}
      </nav>
      <main>
        {platform ? <PlatformConsole page={page || 'tenants'} /> : me ? <Tenant /> : <Login />}
      </main>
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

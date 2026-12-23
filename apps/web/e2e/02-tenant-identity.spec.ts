// Tenant realm: sign-in/out, home, users, roles + assignments, SSO policy, SCIM tokens, language switch.
import { expect, test, type Page } from '@playwright/test';

import { failure, nav, newPage, notice, panel, settled, stamp, tenantLogin } from './helpers.js';

test.describe.configure({ mode: 'serial' });

let page: Page;
const s = stamp();
const email = `emp-${s}@example.test`;

test.beforeAll(async ({ browser }) => {
  page = await newPage(browser);
  await tenantLogin(page);
});
test.afterAll(async () => page.context().close());

test('home shows the signed-in user, permissions and entitlements', async () => {
  const me = panel(page, 'Me (API-004)');
  await expect(me).toBeVisible();
  await expect(me).toContainText('ACTIVE');
  await expect(me.getByRole('heading', { name: 'Permissions' })).toBeVisible();
});

test('users: invite a user and see it listed', async () => {
  await nav(page, 'Users');
  const u = panel(page, 'Users');
  // client-side validation (React Hook Form + Zod): nothing is sent until the form is valid
  let sent = 0;
  const count = (r: { method(): string; url(): string }) => {
    if (r.method() === 'POST' && r.url().includes('/users/invitations')) sent++;
  };
  page.on('request', count);
  await u.getByRole('button', { name: 'Invite' }).click();
  await expect(u.getByRole('alert').filter({ hasText: 'This field is required.' })).toBeVisible();
  await u.getByLabel('Email', { exact: true }).fill('not-an-email');
  await u.getByRole('button', { name: 'Invite' }).click();
  await expect(u.getByRole('alert').filter({ hasText: 'valid e-mail' })).toBeVisible();
  expect(sent).toBe(0);
  page.off('request', count);
  await u.getByLabel('Email', { exact: true }).fill(email);
  await u.getByLabel('Display name').fill('QA Employee');
  await u.getByLabel('Locale').selectOption('hi');
  await u.getByRole('button', { name: 'Invite' }).click();
  await expect(notice(page, 'Invitation sent')).toBeVisible();
  await settled(page);
  await expect(u.getByRole('row').filter({ hasText: email })).toBeVisible();
});

test('roles: create a custom role with a permission, grant it, end the assignment, archive the role', async () => {
  await nav(page, 'Roles');
  const code = `QA_${s.toUpperCase()}`;
  const roles = panel(page, 'Roles');
  await roles.getByLabel('Code', { exact: true }).fill(code);
  await roles.getByLabel('Name', { exact: true }).fill(`QA role ${s}`);
  await roles.getByLabel('audit.event.read', { exact: true }).check();
  await roles.getByRole('button', { name: 'Create role' }).click();
  await expect(notice(page, 'Done')).toBeVisible();
  await settled(page);
  const roleRow = roles.getByRole('row').filter({ hasText: code });
  await expect(roleRow).toBeVisible();
  const roleId = (await roleRow.getByRole('cell').first().innerText()).trim();

  // grant needs a user id: take the invited user's id from the Users page
  await nav(page, 'Users');
  await settled(page);
  const userId = (
    await panel(page, 'Users')
      .getByRole('row')
      .filter({ hasText: email })
      .getByRole('cell')
      .first()
      .innerText()
  ).trim();
  await nav(page, 'Roles');
  const asg = panel(page, 'Role assignments');
  await asg.getByLabel('User id').fill(userId);
  await asg.getByLabel('Role id').fill(roleId);
  await asg.getByLabel('Effective from').fill('2026-01-01');
  await asg.getByRole('button', { name: 'Grant', exact: true }).click();
  await expect(failure(asg)).toHaveCount(0);
  await expect(notice(page, 'Done').first()).toBeVisible(); // the hook's message is rendered in the Roles section above
  await settled(page);
  const asgRow = asg.getByRole('row').filter({ hasText: userId });
  await expect(asgRow).toBeVisible();
  await asgRow.getByRole('button', { name: 'End today' }).click();
  await expect(notice(page, 'Ended')).toBeVisible();

  await settled(page);
  await roles
    .getByRole('row')
    .filter({ hasText: code })
    .getByRole('button', { name: 'Archive' })
    .click();
  await expect(notice(page, 'Archived')).toBeVisible();
});

test('identity: SSO policy saves (with If-Match carried), SCIM token issue and revoke', async () => {
  await nav(page, 'SSO / SCIM');
  const sso = panel(page, 'SSO / MFA policy (API-013)');
  await sso
    .getByLabel(/samlMetadataUrl/)
    .fill(
      'https://login.microsoftonline.com/common/federationmetadata/2007-06/federationmetadata.xml',
    );
  await sso.getByRole('button', { name: 'Save', exact: true }).click();
  // first save has no version; if a row already exists the server answers 428 and the form asks for the version
  const ok = notice(page, 'SSO configuration saved');
  const err = failure(sso);
  await expect(ok.or(err)).toBeVisible();
  if (await err.isVisible()) {
    // the version is not readable (no GET in R0): walk the If-Match version until the server accepts it
    for (let v = 1; v <= 60; v++) {
      await sso.getByLabel(/If-Match/).fill(String(v));
      const [res] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/identity/sso') && r.request().method() === 'PUT',
        ),
        sso.getByRole('button', { name: 'Save', exact: true }).click(),
      ]);
      if (res.ok()) break;
    }
    await expect(ok).toBeVisible();
  }

  const scim = panel(page, 'SCIM tokens (API-012)');
  await scim.getByLabel('name', { exact: true }).fill(`tok-${s}`);
  await scim.getByRole('button', { name: 'Issue token' }).click();
  await expect(notice(page, 'Token issued')).toBeVisible();
  await expect(scim.getByText(/Copy the secret now/)).toBeVisible();
  const text = await scim.getByText(/Copy the secret now/).innerText();
  const id = /id ([0-9a-f-]{36})/.exec(text)?.[1];
  expect(id).toBeTruthy();
  await scim.getByLabel('Token id').fill(id!);
  await scim.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(notice(page, 'Token revoked')).toBeVisible();
});

test('language switch changes the UI and persists across reload; sign out returns to login', async () => {
  await page.getByLabel('Language').selectOption('hi');
  await expect(page.getByRole('navigation')).toContainText('उपयोगकर्ता');
  // the session restore after a reload calls /auth/refresh (10/min/IP): if it is rate limited, wait and reload again
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('navigation')).toContainText('उपयोगकर्ता', { timeout: 5_000 });
  }).toPass({ intervals: [20_000], timeout: 100_000 });
  await page.getByLabel('भाषा').selectOption('en');
  await expect(
    page.getByRole('navigation').getByRole('link', { name: 'Users', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: /Sign in with SSO/ })).toBeVisible();
});

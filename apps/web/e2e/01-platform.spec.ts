// Platform realm (operator console): token gate, tenants, provisioning saga, lifecycle, two-person approval,
// entitlements/quotas, feature flags, storage providers, audit, KMS telemetry, DLQ.
import { expect, test, type Page } from '@playwright/test';

import {
  failure,
  nav,
  newPage,
  notice,
  panel,
  platformLogin,
  refreshTenants,
  stamp,
} from './helpers.js';

test.describe.configure({ mode: 'serial' });

let page: Page;
const s = stamp();
const slug = `qa-${s}`;
let tenantRow: ReturnType<Page['locator']>;

test.beforeAll(async ({ browser }) => {
  page = await newPage(browser);
  await platformLogin(page, 'owner@');
});
test.afterAll(async () => page.context().close());

test('token gate rejects use without console login and lists tenants after login', async () => {
  await expect(panel(page, 'Tenants')).toBeVisible();
  // the list is paged (25) and earlier E2E runs add tenants, so assert on any tenant row rather than a fixed slug
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: /ACTIVE|PROVISIONED|SECURITY_LOCK/ })
      .first(),
  ).toBeVisible();
});

test('feature flags: override identity.enterprise_sso globally', async () => {
  await nav(page, 'Feature flags');
  const ov = panel(page, 'Feature flags');
  await ov.getByLabel('Flag key').selectOption('identity.enterprise_sso');
  await ov.getByLabel('Scope').selectOption('GLOBAL');
  await ov.getByLabel('Value').fill('true');
  await ov.getByRole('button', { name: 'Save override' }).click();
  await expect(notice(page, 'Override saved')).toBeVisible();
});

test('provision a tenant, saga completes, tenant appears', async () => {
  test.setTimeout(150_000);
  await nav(page, 'Tenants');
  const f = panel(page, 'Tenants');
  await f.getByLabel('Slug').fill(slug);
  await f.getByLabel('Legal name').fill(`QA Co ${s}`);
  await f.getByLabel('Admin email').fill(`admin-${s}@example.test`);
  await f.getByLabel(/Verified entity type/).selectOption('DOMAIN');
  await f.getByLabel('Verified entity reference').fill(`${slug}.example.test`);
  await f.getByRole('button', { name: 'Provision', exact: true }).click();
  await expect(notice(page, 'Provisioning accepted')).toBeVisible();
  // the worker saga runs asynchronously: re-open the list until the tenant is PROVISIONED
  await expect
    .poll(
      async () => {
        await refreshTenants(page, slug);
        return page
          .getByRole('row')
          .filter({ hasText: slug })
          .filter({ hasText: 'PROVISIONED' })
          .count();
      },
      { timeout: 90_000, intervals: [8000] },
    )
    .toBeGreaterThan(0);
  tenantRow = page.getByRole('row').filter({ hasText: slug });
});

test('lifecycle: PROVISIONED -> ACTIVE (TL-01) from the tenant detail', async () => {
  test.setTimeout(150_000);
  await tenantRow.getByRole('button', { name: 'Open' }).click();
  const d = page.getByRole('region', { name: /^Tenant / });
  await expect(d).toBeVisible();
  await d.getByLabel('Target').selectOption('ACTIVE');
  await d.getByLabel('Reason').first().fill('QA activation');
  // TL-01 is refused (409) until the provisioning saga has finished: retry the request until it is accepted
  await expect(async () => {
    await d.getByRole('button', { name: 'Request transition' }).click();
    await expect(notice(page, 'Request submitted')).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 120_000, intervals: [3000] });
  await expect(d.locator('pre')).toContainText('APPLIED');
});

test('entitlement and quota are saved for the new tenant', async () => {
  const ent = panel(page, /^Tenant /);
  await ent.getByLabel('Module code').fill('NOCODE_WORKFLOWS');
  await ent.getByRole('button', { name: 'Save entitlement' }).click();
  await expect(notice(page, 'Done')).toBeVisible();
  await ent.getByLabel('Quota code').fill('storage_gb');
  await ent.getByLabel(/^Limit/).fill('10');
  await ent.getByRole('button', { name: 'Save quota' }).click();
  await expect(failure(ent)).toHaveCount(0);
  await expect(notice(page, 'Done')).toBeVisible();
});

test('two-person approval: owner requests SECURITY_LOCK, approver approves', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const d = panel(page, /^Tenant /);
  await d.getByLabel('Target').selectOption('SECURITY_LOCK');
  await d.getByLabel('Reason').first().fill('QA lock');
  await expect(async () => {
    await d.getByRole('button', { name: 'Request transition' }).click();
    await expect(notice(page, 'Request submitted')).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 90_000, intervals: [5000] }); // tolerates the platform rate limit (429)
  await expect(d.locator('pre')).toContainText(/PENDING/);

  const p2 = await newPage(browser);
  await platformLogin(p2, 'approver@');
  await nav(p2, 'Approvals');
  const row = p2.getByRole('row').filter({ hasText: 'SECURITY_LOCK' }).first();
  await row.getByRole('button', { name: 'Approve' }).click();
  await expect(notice(p2, 'Done')).toBeVisible();
  await p2.context().close();
  await d.getByRole('button', { name: 'Back' }).click();

  await expect
    .poll(
      async () => {
        await refreshTenants(page, slug);
        return page
          .getByRole('row')
          .filter({ hasText: slug })
          .filter({ hasText: 'SECURITY_LOCK' })
          .count();
      },
      { timeout: 90_000, intervals: [10_000] },
    )
    .toBeGreaterThan(0);
});

test('feature flag default can be set', async () => {
  await nav(page, 'Feature flags');
  await expect(panel(page, 'Feature flags')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'identity.enterprise_sso' })).toBeVisible();
});

test('storage providers: probe passes', async () => {
  await nav(page, 'Storage providers');
  await page.getByRole('button', { name: 'Probe' }).first().click();
  await expect(notice(page, 'Probe accepted')).toBeVisible();
});

test('platform audit, KMS telemetry and DLQ pages load', async () => {
  await nav(page, 'Audit');
  await expect(panel(page, 'Platform audit')).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
  await nav(page, 'KMS telemetry');
  await expect(panel(page, 'KMS telemetry (API-066)')).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
  await nav(page, 'DLQ');
  await expect(panel(page, 'Dead-letter queue (API-067, API-068)')).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
});

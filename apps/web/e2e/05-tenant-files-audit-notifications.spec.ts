// Tenant realm: file upload (API-047..049), audit search + chain verification (API-045/046), notification channels and log.
import { expect, test, type Page } from '@playwright/test';

import { failure, nav, newPage, notice, panel, settled, tenantLogin } from './helpers.js';

test.describe.configure({ mode: 'serial' });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await newPage(browser);
  await tenantLogin(page);
});
test.afterAll(async () => page.context().close());

test('uploads: presigned upload flow completes for a PDF', async () => {
  await nav(page, 'Uploads');
  const u = panel(page, 'File upload test (API-047..049)');
  await u.getByLabel('Purpose').fill('org.entity_document');
  await u.getByLabel('File to upload').setInputFiles({
    name: 'qa.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%QA test file\n'),
  });
  await u.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(failure(u)).toHaveCount(0);
  await expect(notice(page, 'Upload flow finished')).toBeVisible();
});

test('audit: search lists events and chain verification reports a result', async () => {
  await nav(page, 'Audit');
  const search = panel(page, 'Audit events (API-045)');
  await search.getByRole('button', { name: 'Search' }).click();
  await settled(page);
  await expect(failure(search)).toHaveCount(0);
  await expect(search.getByRole('row')).not.toHaveCount(1);

  const v = panel(page, 'Verify the audit chain (API-046)');
  await v.getByLabel('From sequence').fill('1');
  await v.getByLabel('To sequence').fill('50');
  await v.getByRole('button', { name: 'Start verification' }).click();
  await expect(notice(page, 'Verification started')).toBeVisible();
  await expect(
    v.getByRole('row').filter({ hasText: /PASS|COMPLETE|VERIFIED|FAIL|OK/i }),
  ).toBeVisible({ timeout: 60_000 });
});

test('notifications: channel config saves and the delivery log loads', async () => {
  await nav(page, 'Notification log');
  const ch = panel(page, 'Channels (API-043)');
  await ch.getByRole('button', { name: 'Save channel' }).click();
  await expect(notice(page, 'Channel saved')).toBeVisible();
  await settled(page);
  await expect(panel(page, 'Delivery log (API-044)')).toBeVisible();
  await expect(failure(page.getByRole('main'))).toHaveCount(0);
});

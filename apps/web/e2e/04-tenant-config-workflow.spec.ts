// Tenant realm: config (entitlements, custom fields), workflow definitions + designer, notification templates + editor.
import { expect, test, type Page } from '@playwright/test';

import { failure, nav, newPage, notice, panel, settled, stamp, tenantLogin } from './helpers.js';

test.describe.configure({ mode: 'serial' });

let page: Page;
const s = stamp();

test.beforeAll(async ({ browser }) => {
  page = await newPage(browser);
  await tenantLogin(page);
});
test.afterAll(async () => page.context().close());

test('config: entitlements are shown and a custom field definition is created then published', async () => {
  await nav(page, 'Config');
  await expect(panel(page, 'Entitlements and quotas (API-029)')).toBeVisible();
  const cf = panel(page, 'Custom fields (API-032)');
  await cf.getByRole('textbox', { name: /Create definition/ }).fill(
    JSON.stringify({
      entity: 'assets',
      key: `qa_${s}`,
      type: 'TEXT',
      labelI18n: { en: `QA ${s}` },
    }),
  );
  await cf.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(failure(cf)).toHaveCount(0);
  await expect(notice(page, 'Done')).toBeVisible();
  await settled(page);
  const row = cf.getByRole('row').filter({ hasText: `qa_${s}` });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Publish' }).click();
  await expect(notice(page, 'Published')).toBeVisible();
});

test('workflow designer: create definition, draft, save graph, validate, publish, simulate', async () => {
  test.setTimeout(120_000);
  await nav(page, 'Workflow designer');
  const defs = panel(page, 'Workflow definitions (API-033, API-034)');
  const key = `custom.qa_${s}`;
  await defs.getByLabel('key', { exact: true }).fill(key);
  await defs.getByLabel('name', { exact: true }).fill(`QA workflow ${s}`);
  await defs.getByLabel('subjectType', { exact: true }).fill('LEAVE_REQUEST');
  await defs.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(notice(page, 'Created')).toBeVisible();
  await settled(page);
  await defs
    .getByRole('row')
    .filter({ hasText: key })
    .getByRole('button', { name: 'New draft' })
    .click();
  await expect(notice(page, 'Draft created')).toBeVisible();

  const ed = panel(page, 'Draft editor (API-035..038)');
  await ed.getByRole('button', { name: 'Save graph' }).click();
  await expect(notice(page, 'Graph saved')).toBeVisible();
  await ed.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(notice(page, 'Validated')).toBeVisible();
  await ed.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(notice(page, 'Published')).toBeVisible();
  await ed.getByRole('button', { name: 'Simulate', exact: true }).click();
  await expect(notice(page, 'Simulated')).toBeVisible();

  await nav(page, 'Workflows');
  await settled(page);
  await expect(
    panel(page, 'Workflow definitions (API-033)').getByRole('row').filter({ hasText: key }),
  ).toBeVisible();
});

test('notification templates: list, edit, preview and save an override', async () => {
  await nav(page, 'Templates');
  await settled(page);
  await expect(panel(page, 'Notification templates (API-042)').getByRole('row')).not.toHaveCount(1);
  await nav(page, 'Template editor');
  const ed = panel(page, 'Template overrides (API-042)');
  await settled(page);
  await ed.getByRole('button', { name: 'Edit' }).first().click();
  await ed.getByRole('button', { name: 'Preview' }).click();
  await expect(notice(page, 'Preview rendered')).toBeVisible();
  await ed.getByRole('button', { name: 'Save override' }).click();
  await expect(notice(page, 'Override saved')).toBeVisible();
});

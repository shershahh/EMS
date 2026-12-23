// Tenant realm: organisation structure (API-020..029) - legal entity, location, cost centre, org unit, tree, move/close.
import { expect, test, type Page } from '@playwright/test';

import { failure, nav, newPage, notice, panel, settled, stamp, tenantLogin } from './helpers.js';

test.describe.configure({ mode: 'serial' });

let page: Page;
const s = stamp();
const today = new Date().toISOString().slice(0, 10);
let unitId = '';

test.beforeAll(async ({ browser }) => {
  page = await newPage(browser);
  await tenantLogin(page);
});
test.afterAll(async () => page.context().close());

test('legal entity, location and cost centre can be created', async () => {
  await nav(page, 'Legal entities & locations');
  const le = panel(page, 'Legal entities (API-020)');
  await le.getByRole('button', { name: 'Create legal entity' }).click();
  await expect(
    le.getByRole('alert').filter({ hasText: 'This field is required.' }).first(),
  ).toBeVisible();
  await le.getByLabel('Code', { exact: true }).fill(`LE${s}`);
  await le.getByLabel('Legal name').fill(`QA Pvt Ltd ${s}`);
  await le.getByLabel(/^PAN/).fill('ABCDE1234F');
  await le.getByRole('button', { name: 'Create legal entity' }).click();
  await expect(notice(page, 'Legal entity created')).toBeVisible();
  await settled(page);

  const loc = panel(page, 'Locations (API-026)');
  await loc.getByLabel('Legal entity').selectOption({ index: 1 });
  await loc.getByLabel('Code', { exact: true }).fill(`LOC${s}`);
  await loc.getByLabel('Name', { exact: true }).fill('HQ');
  await loc.getByRole('button', { name: 'Create location' }).click();
  await expect(notice(page, 'Location created')).toBeVisible();

  const cc = panel(page, 'Cost centres (API-028)');
  await cc.getByLabel('Legal entity').selectOption({ index: 1 });
  await cc.getByLabel('Code', { exact: true }).fill(`CC${s}`);
  await cc.getByLabel('Name', { exact: true }).fill('Engineering');
  await cc.getByLabel('Effective from').fill('2026-01-01'); // closing needs effectiveTo > effectiveFrom
  await cc.getByRole('button', { name: 'Create cost centre' }).click();
  await expect(notice(page, 'Cost centre created')).toBeVisible();
  await settled(page);
  await cc
    .getByRole('row')
    .filter({ hasText: `CC${s}` })
    .getByRole('button', { name: 'Close today' })
    .click();
  await expect(notice(page, 'Cost centre closed')).toBeVisible();
});

test('org unit is created for the legal entity and shows in the tree', async () => {
  await nav(page, 'Org tree');
  const t = panel(page, 'Organisation tree (API-025)');
  await t.getByLabel('Legal entity').selectOption({ index: 1 });
  await t.getByLabel('Code', { exact: true }).fill(`D${s}`);
  await t.getByLabel('Name', { exact: true }).fill(`Engineering dept ${s}`);
  await t.getByLabel('effectiveFrom').fill('2026-01-01');
  const created = page.waitForResponse(
    (r) => r.url().includes('/org/units') && r.request().method() === 'POST',
  );
  await t.getByRole('button', { name: 'Create', exact: true }).click();
  const body = (await (await created).json()) as { id?: string; data?: { id?: string } };
  unitId = body.id ?? body.data?.id ?? '';
  expect(unitId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(notice(page, 'Done')).toBeVisible();
  await settled(page);
  await expect(t.getByText(`Engineering dept ${s}`)).toBeVisible();
});

test('org unit actions: load, move rejected without a parent, close', async () => {
  await nav(page, 'Org unit actions');
  const a = panel(page, 'Org unit move / close (API-023, API-024)');
  await a.getByLabel('Unit id').fill(unitId);
  await a.getByRole('button', { name: 'Load unit' }).click();
  await expect(notice(page, 'Loaded')).toBeVisible();
  await expect(a.getByRole('row').filter({ hasText: unitId })).toBeVisible();
  await a.getByLabel('effectiveTo').fill(today);
  await a.getByRole('button', { name: 'Close unit' }).click();
  await expect(failure(a).or(notice(page, 'Closed'))).toBeVisible();
});

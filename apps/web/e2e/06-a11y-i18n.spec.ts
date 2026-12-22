// TEST-070: WCAG 2.2 AA (axe) over every console page, in English and Hindi, plus a locale smoke check.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { newPage, platformLogin, settled, tenantLogin } from './helpers.js';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function scanAllPages(page: Page, who: string): Promise<string[]> {
  const nav = page.getByRole('navigation');
  const count = await nav.getByRole('link').count();
  const bad: string[] = [];
  for (let i = 0; i < count; i++) {
    const link = nav.getByRole('link').nth(i);
    const name = (await link.innerText()).trim();
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await settled(page);
    const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    for (const v of r.violations)
      bad.push(`${who} ${name}: ${v.id} (${v.impact}) x${v.nodes.length}`);
  }
  return bad;
}

for (const locale of ['en', 'hi'] as const) {
  test(`axe: tenant console has no WCAG 2.2 AA violations [${locale}]`, async ({ browser }) => {
    test.setTimeout(180_000);
    const page = await newPage(browser, locale);
    await tenantLogin(page);
    expect(await scanAllPages(page, `tenant/${locale}`)).toEqual([]);
    await page.context().close();
  });

  test(`axe: platform console has no WCAG 2.2 AA violations [${locale}]`, async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await newPage(browser); // platformLogin uses English labels; switch language after the gate
    await platformLogin(page);
    await page.getByLabel(/Language|भाषा/).selectOption(locale);
    expect(await scanAllPages(page, `platform/${locale}`)).toEqual([]);
    await page.context().close();
  });
}

test('Hindi catalog renders on the sign-in page and html lang follows the locale', async ({
  browser,
}) => {
  const page = await newPage(browser, 'hi');
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.getByRole('button', { name: 'SSO से साइन इन करें' })).toBeVisible();
  await page.context().close();
});

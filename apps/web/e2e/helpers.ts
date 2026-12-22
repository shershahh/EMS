import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';

export const IDP = process.env['E2E_IDP_URL'] ?? 'http://localhost:4010';
/** Unique, letters-only suffix (several server-side codes forbid digits-first or mixed punctuation). */
export const stamp = (): string =>
  (Date.now().toString(36) + Math.random().toString(36).slice(2, 5)).replace(
    /[0-9]/g,
    (d) => 'abcdefghij'[Number(d)]!,
  );

export async function newPage(browser: Browser, locale: 'en' | 'hi' = 'en'): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript((l) => {
    if (!localStorage.getItem('ems.locale')) localStorage.setItem('ems.locale', l);
  }, locale);
  if (process.env['E2E_DEBUG'])
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.status() >= 400)
        console.log(r.status(), r.request().method(), r.url());
    });
  return page;
}

/** Tenant realm sign-in through the dev IdP (second identity = the `demo` tenant owner). */
export async function tenantLogin(page: Page): Promise<void> {
  // /auth/* is rate limited (10/min/IP); the back-off below can outlast the default 60 s hook timeout
  test.setTimeout(180_000);
  const out = page.getByRole('button', { name: /Sign out|साइन आउट/ });
  // /auth/* is limited to 10 requests per minute per IP (429): back off and sign in again, as a user would
  for (let attempt = 0; ; attempt++) {
    await page.goto('/');
    await page.getByRole('button', { name: /Sign in with SSO|SSO से साइन इन/ }).click();
    await page.locator('form button').nth(1).click();
    const limited = page.getByRole('alert').filter({ hasText: /429/ });
    await expect(out.or(limited).or(page.getByRole('alert')).first()).toBeVisible();
    if (await out.isVisible()) return;
    if (attempt >= 5)
      throw new Error(
        'tenant sign-in failed: ' + (await page.getByRole('alert').first().innerText()),
      );
    await page.waitForTimeout(20_000);
  }
}

/** Platform realm: mint a 5-minute operator token on the dev IdP page, paste it into the console gate. */
export async function platformLogin(
  page: Page,
  who: 'owner@' | 'approver@' = 'owner@',
): Promise<void> {
  const tokenPage = await page.context().newPage();
  await tokenPage.goto(`${IDP}/platform/console-token`);
  await tokenPage.locator('li', { hasText: who }).locator('button').click();
  const token = await tokenPage.locator('textarea').inputValue();
  await tokenPage.close();
  await page.goto('/');
  await page.getByRole('link', { name: 'Platform', exact: true }).click();
  await page.getByLabel('Platform access token').fill(token);
  await page.getByRole('button', { name: 'Use token' }).click();
  await expect(page.getByRole('region', { name: 'Tenants' })).toBeVisible();
}

export async function nav(page: Page, label: string): Promise<void> {
  const link = page.getByRole('navigation').getByRole('link', { name: label, exact: true });
  for (let attempt = 0; ; attempt++) {
    await link.click();
    // aria-current flips in the same render that mounts the page, so callers can wait for data right after
    await expect(link).toHaveAttribute('aria-current', 'page');
    await settled(page);
    // the operator API is rate limited per minute (429): back off and re-enter the page, as a user would
    const limited = await page.getByRole('alert').filter({ hasText: /^429/ }).count();
    if (!limited || attempt >= 5) return;
    await page.waitForTimeout(15_000);
    await page.getByRole('navigation').getByRole('link').first().click();
  }
}

/** A console section (panel) by its heading. */
export const panel = (page: Page, title: string | RegExp): Locator =>
  page.getByRole('region', { name: title });

/** Status/notice messages rendered by the action hook. */
export const notice = (scope: Page | Locator, text: string | RegExp): Locator =>
  scope.getByRole('status').filter({ hasText: text });
export const failure = (scope: Page | Locator): Locator => scope.getByRole('alert');

/** Waits until no data hook on the page is still loading. */
export const settled = (page: Page): Promise<void> =>
  expect(page.getByRole('status').filter({ hasText: /^(Loading|लोड हो रहा है)/ })).toHaveCount(0);

/** Remounts the tenants list (leave and re-enter) and waits for its data; used to poll async saga results. */
/** Re-opens the Tenants list; with `slug` it also pages forward (25 per page, repeated runs add tenants) until that row shows. */
export async function refreshTenants(page: Page, slug?: string): Promise<void> {
  await nav(page, 'Approvals');
  await expect(panel(page, 'Approvals')).toBeVisible();
  await settled(page);
  await nav(page, 'Tenants');
  await expect(panel(page, 'Tenants')).toBeVisible();
  await settled(page);
  if (!slug) return;
  const next = panel(page, 'Tenants').getByRole('button', { name: 'Next page', exact: true });
  for (let i = 0; i < 20; i++) {
    if ((await page.getByRole('row').filter({ hasText: slug }).count()) > 0) return;
    if (!(await next.isEnabled())) return;
    await next.click();
    await settled(page);
  }
}

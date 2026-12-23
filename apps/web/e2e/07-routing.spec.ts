// Path routing (LLD §12): /admin/* for the tenant console, /console/* for platform operations; legacy #/t/* links redirect.
import { expect, test } from '@playwright/test';

import { nav, newPage, platformLogin, tenantLogin } from './helpers.js';

test('tenant console uses /admin paths, history back works, legacy hash links redirect', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await newPage(browser, 'en');
  await tenantLogin(page);
  await expect(page).toHaveURL(/\/admin$/);

  await nav(page, 'Users');
  await expect(page).toHaveURL(/\/admin\/users$/);
  await nav(page, 'Roles');
  await expect(page).toHaveURL(/\/admin\/roles$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/users$/);
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Users' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // an old bookmark is rewritten once the session is restored (reload restores it from the refresh cookie)
  await expect(async () => {
    await page.goto('/#/t/identity');
    await expect(page).toHaveURL(/\/admin\/identity$/, { timeout: 5_000 });
    await expect(
      page.getByRole('navigation').getByRole('link', { name: 'SSO / SCIM' }),
    ).toHaveAttribute('aria-current', 'page', { timeout: 5_000 });
  }).toPass({ intervals: [20_000], timeout: 100_000 });
  await page.context().close();
});

test('platform console uses /console paths', async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await newPage(browser, 'en');
  await platformLogin(page);
  await expect(page).toHaveURL(/\/console\/tenants$/);
  await nav(page, 'Approvals');
  await expect(page).toHaveURL(/\/console\/approvals$/);
  await nav(page, 'Feature flags');
  await expect(page).toHaveURL(/\/console\/flags$/);
  await page.context().close();
});

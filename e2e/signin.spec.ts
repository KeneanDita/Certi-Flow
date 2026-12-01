import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const password = process.env.SEED_PASSWORD ?? 'local-only-demo-password';

async function signIn(page: Page, base: string, email: string, pass = password) {
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(pass);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

for (const [role, base, email, title] of [
  ['learner', '/t/acme', 'learner@acme.test', 'My learning'],
  ['tenant admin', '/t/globex', 'admin@shared.test', 'Workspace'],
  ['super-admin', '', 'super@certiflow.test', 'Platform'],
] as const) {
  test(`a seeded ${role} signs in, stays signed in on reload, and signs out`, async ({ page }) => {
    await signIn(page, base, email);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
}

test('wrong passwords and other tenants’ accounts are refused', async ({ page }) => {
  await signIn(page, '/t/acme', 'learner@acme.test', 'wrong');
  await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.');
  await signIn(page, '/t/acme', 'learner@globex.test');
  await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.');
});

test('a learner cannot open admin pages, and a session does not reach another tenant', async ({
  page,
}) => {
  await signIn(page, '/t/acme', 'learner2@acme.test');
  await expect(page.getByRole('heading', { name: 'My learning' })).toBeVisible();
  await page.goto('/t/acme/admin');
  await expect(page.getByRole('heading', { name: 'My learning' })).toBeVisible();
  await page.goto('/t/globex/learn');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('the sign-in page has no detectable WCAG 2.1 AA violations', async ({ page }) => {
  await page.goto('/t/acme/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations).toEqual([]);
});

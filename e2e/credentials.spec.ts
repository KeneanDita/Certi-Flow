import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { decodeQr } from '../packages/pdf/src/testing.js';

/** US1: issue, scan, revoke, and rescan the same PDF. Each run uses a new learner. */
const password = process.env.SEED_PASSWORD ?? 'local-only-demo-password';
const learner = () =>
  JSON.parse(
    execFileSync('npm', ['run', '-s', 'seed:waiting', '-w', '@certiflow/db'], {
      cwd: '..',
      encoding: 'utf8',
    }),
  ) as { email: string; name: string };

async function signIn(page: Page, email: string) {
  await page.goto('/t/acme/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}
const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations).toEqual([]);
};

test('issue, download, scan, revoke, and rescan the same PDF', async ({ browser }) => {
  test.setTimeout(120_000);
  const { email, name } = learner();
  const admin = await (await browser.newContext()).newPage();
  const holder = await (await browser.newContext()).newPage();

  await signIn(admin, 'admin@shared.test');
  await admin.getByRole('link', { name: 'Credentials' }).click();
  await accessible(admin);
  await admin.getByRole('button', { name: `Issue to ${name}, Infection Control` }).click();
  await expect(admin.getByText(`Issued to ${name}.`)).toBeVisible();

  await signIn(holder, email);
  await holder.getByRole('link', { name: 'My credentials' }).click();
  const button = holder.getByRole('button', { name: 'Download Infection Control' });
  await expect(button).toBeVisible({ timeout: 30_000 });
  await accessible(holder);
  const [file] = await Promise.all([holder.waitForEvent('download'), button.click()]);
  const path = await file.path();
  const link = await decodeQr(readFileSync(path));
  expect(link).toMatch(/\/v\/CF-\d{4}(-[0-9A-Z]{4}){4}\?sig=[\w-]{43}$/);

  // A verifier with no account and no JavaScript, on a phone.
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 360, height: 740 },
  });
  const verifier = await context.newPage();
  await verifier.goto(String(link));
  await expect(verifier.getByRole('heading', { name: 'Valid' })).toBeVisible();
  await expect(verifier.getByText(name)).toBeVisible();
  await verifier.getByLabel(/PDF certificate/).setInputFiles(path);
  await verifier.getByRole('button', { name: 'Confirm it is unaltered' }).click();
  await expect(verifier.getByText('The file matches the issued file.')).toBeVisible();

  await admin.getByLabel('Name or credential ID').fill(name);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('button', { name: /^Revoke CF-/ }).click();
  const dialog = admin.getByRole('dialog');
  await accessible(admin);
  await dialog.getByLabel('Reason').fill('Issued in error');
  await dialog.getByRole('button', { name: 'Revoke' }).click();
  await expect(admin.getByText(/is revoked\.$/)).toBeVisible();

  await verifier.goto(String(link));
  await expect(verifier.getByRole('heading', { name: 'Revoked' })).toBeVisible();
  await expect(verifier.getByText('Issued in error')).toHaveCount(0);
  await verifier.goto(String(link).replace(/\?.*/, ''));
  await expect(verifier.getByText('cannot be verified').first()).toBeVisible();
});

test('a corrected name is reissued under a new ID', async ({ page }) => {
  const { name } = learner();
  await signIn(page, 'admin@shared.test');
  await page.goto('/t/acme/admin/credentials');
  await page.getByRole('button', { name: `Issue to ${name}, Infection Control` }).click();
  await expect(page.getByText(`Issued to ${name}.`)).toBeVisible();
  await page.getByLabel('Name or credential ID').fill(name);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: /^Reissue CF-/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Holder name').fill(`${name} Corrected`);
  await dialog.getByRole('button', { name: 'Reissue' }).click();
  await expect(page.getByText(/is replaced\.$/)).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: `${name} Corrected` })).toContainText(
    'Valid',
  );
  await expect(page.getByRole('row').filter({ hasText: 'Reissued' }).first()).toContainText(
    'Revoked',
  );
});

test('the verification pages are accessible and fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of [
    '/verify',
    '/v/CF-2026-AAAA-AAAA-AAAA-AAAA',
    '/verify?id=CF-2026-AAAA-AAAA-AAAA-AAAA',
  ]) {
    await page.goto(`http://localhost:3000${path}`);
    await accessible(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  }
});

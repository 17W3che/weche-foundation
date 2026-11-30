import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { enterCode, latestCode } from './helpers/auth';
import { MAIL_FILE, resetAuthState, withE2eSql } from './helpers/db';

const EMAIL = 'e2e-reset@example.test';
const NEW_PASSWORD = 'a-fresh-password-9';

test.beforeEach(async () => {
  await resetAuthState();
  // A throwaway member with no password yet: resetting never touches the seeded accounts.
  await withE2eSql(async (sql) => {
    await sql`INSERT INTO account (email, status) VALUES (${EMAIL}, 'active') ON CONFLICT (email) DO UPDATE SET password_hash = NULL, status = 'active'`;
    await sql`INSERT INTO role_grant (account_id, role) SELECT id, 'member' FROM account WHERE email = ${EMAIL} ON CONFLICT DO NOTHING`;
  });
});

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

async function linkFromMail(to: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(() => {
      try {
        const mail = (JSON.parse(readFileSync(MAIL_FILE, 'utf8')) as Array<{ to: string; text: string }>).filter((m) => m.to === to).pop();
        link = mail && /https?:\/\/\S+\/reset\/new\/[A-Za-z0-9_-]+/.exec(mail.text)?.[0];
      } catch {
        link = undefined;
      }
      return link;
    })
    .toBeTruthy();
  return link as string;
}

test('resets the password end to end and signs in with the new one', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page).toHaveURL(/\/reset$/);
  await expectNoAxeViolations(page);
  await page.getByRole('textbox', { name: 'Email address' }).fill(EMAIL);
  await page.getByRole('button', { name: 'Send the link' }).click();

  await expect(page).toHaveURL(/\/reset\/sent$/);
  expect(page.url()).not.toContain(EMAIL); // nothing personal in the URL
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(EMAIL)).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Resend the email' }).click();
  await expect(page.getByText('We sent the email again.')).toBeVisible();

  const link = await linkFromMail(EMAIL);
  await page.goto(new URL(link).pathname);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
  await expect(page.getByText('The two passwords match').locator('..')).toContainText('Done');
  await page.getByRole('button', { name: 'Change password' }).click();

  await expect(page).toHaveURL(/\/reset\/done$/);
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
  await expectNoAxeViolations(page);

  // The link now fails with the neutral message.
  await page.goto(new URL(link).pathname);
  await page.getByLabel('New password', { exact: true }).fill('another-password-77');
  await page.getByLabel('Confirm new password').fill('another-password-77');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText('expired or has already been used');

  // The new password signs in.
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/sign-in\/code$/);
  await enterCode(page, await latestCode(EMAIL));
  await expect(page).toHaveURL(/\/home$/);
});

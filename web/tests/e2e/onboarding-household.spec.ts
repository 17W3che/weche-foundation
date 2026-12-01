import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { applicantEmail, cleanUpApplicants, signUpApplicant } from './helpers/applicant';
import { resetAuthState, withE2eSql } from './helpers/db';

/**
 * Onboarding steps 4 and 5 in a real browser (axe with colour contrast): add and remove a dependant, skip, the text
 * size preference (cookie, root font size, no horizontal scroll at 1280px wide) and "Preferences saved".
 */
const PREFIX = 'e2e-household-';

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
const rootFontSize = (page: Page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const bornYearsAgo = (n: number) => `${new Date().getFullYear() - n}-01-01`;

const requestOf = (email: string) =>
  withE2eSql(
    (sql) => sql`SELECT r.id, r.current_step FROM membership_request r JOIN account a ON a.id = r.account_id WHERE a.email = ${email}`,
  ).then((rows) => rows[0]);

/** A signed-in applicant sitting at step 4 (family chosen). */
async function applicantAtStepFour(page: Page): Promise<string> {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await withE2eSql(
    (sql) => sql`UPDATE membership_request SET family_id = (SELECT id FROM family WHERE name = 'David'), current_step = 4
                 WHERE account_id = (SELECT id FROM account WHERE email = ${email})`,
  );
  return email;
}

test.beforeEach(async () => {
  await resetAuthState();
  await cleanUpApplicants(PREFIX);
});
test.afterEach(() => cleanUpApplicants(PREFIX));

test('step 4: add a dependant, remove one, then skip to preferences', async ({ page }) => {
  const email = await applicantAtStepFour(page);
  await page.goto('/join/household');
  await expect(page.getByRole('heading', { name: 'Who do you look after?' })).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Add a child or dependant' }).click();
  await page.getByLabel('First name').fill('Tiana');
  await page.getByLabel('Date of birth').fill(bornYearsAgo(9));
  await expect(page.getByLabel(/Invite them to create their own account/)).toHaveCount(0);
  await expectNoAxeViolations(page); // form open
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Daughter · age 9 · you manage this account until they turn 18')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tiana Wexample' })).toBeFocused();

  // A 15 year old can be invited; the invitation is only stored.
  await page.getByRole('button', { name: 'Add a child or dependant' }).click();
  await page.getByLabel('First name').fill('Baraka');
  await page.getByLabel('Last name (optional)').fill('Otieno');
  await page.getByLabel('Date of birth').fill(bornYearsAgo(15));
  await page.getByLabel('Relation').selectOption('son');
  await page.getByRole('radio', { name: /Invite them to create their own account/ }).check();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Son · age 15 · will be invited to create their own account')).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Remove Baraka Otieno' }).click();
  await expect(page.getByText('Baraka Otieno')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Added so far' })).toBeFocused();

  // An empty name shows an error tied to the field.
  await page.getByRole('button', { name: 'Add a child or dependant' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByLabel('First name')).toBeFocused();
  await expect(page.getByText('Enter their first name')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  const requestId = (await requestOf(email)).id;
  const rows = await withE2eSql((sql) => sql`SELECT first_name, mode FROM onboarding_dependant WHERE request_id = ${requestId}`);
  expect(rows).toHaveLength(1);

  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page).toHaveURL(/\/join\/preferences$/);
  expect((await requestOf(email)).current_step).toBe(5);

  // Going back works and the list is still there.
  await page.goto('/join/household');
  await expect(page.getByText('Tiana Wexample')).toBeVisible();
});

test('step 4 can be skipped without adding anyone', async ({ page }) => {
  await applicantAtStepFour(page);
  await page.goto('/join/household');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/preferences$/);
});

test('step 5: extra large text applies at once, is saved in the cookie and the database, and layouts hold at 1280px', async ({ page, context }) => {
  const email = await applicantAtStepFour(page);
  await page.goto('/join/preferences');
  await expect(page.getByRole('heading', { name: 'Make it comfortable' })).toBeVisible();
  await expect(page.getByText(/By email to .•••••@example\.test/)).toBeVisible();
  expect(await rootFontSize(page)).toBe(16);
  await expectNoAxeViolations(page);

  await page.getByRole('radio', { name: /Extra large/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'extra_large');
  expect(await rootFontSize(page)).toBe(20);
  expect(await noHorizontalScroll(page)).toBe(true);
  await expectNoAxeViolations(page); // extra large, unsaved

  await page.getByRole('radio', { name: 'Kiswahili' }).check();
  await page.getByRole('checkbox', { name: 'Events' }).check();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByText('Preferences saved')).toBeVisible();
  await expectNoAxeViolations(page); // saved state at extra large

  const cookie = (await context.cookies()).find((c) => c.name === 'weche_text');
  expect(cookie).toMatchObject({ value: 'extra_large', sameSite: 'Lax', httpOnly: false });
  const row = await withE2eSql((sql) => sql`SELECT text_size, language, reminders FROM account_preference WHERE account_id = (SELECT id FROM account WHERE email = ${email})`);
  expect(row[0]).toMatchObject({ text_size: 'extra_large', language: 'sw', reminders: ['events'] });
  expect((await requestOf(email)).current_step).toBe(5);

  // The next page load keeps it, on another page too (the household page, before the pre-paint script could be fooled).
  await page.goto('/join/household');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'extra_large');
  expect(await rootFontSize(page)).toBe(20);
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.getByRole('button', { name: 'Add a child or dependant' }).click();
  await expectNoAxeViolations(page);

  // Revisit: prefilled.
  await page.goto('/join/preferences');
  await expect(page.getByRole('radio', { name: /Extra large/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Kiswahili' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Events' })).toBeChecked();
  await page.getByRole('link', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/review$/);
  await expect(page.getByRole('heading', { name: 'Check and send' })).toBeVisible();
});

test('leaving step 5 without saving puts the saved text size back', async ({ page }) => {
  await applicantAtStepFour(page);
  await page.goto('/join/preferences');
  await page.getByRole('radio', { name: /Large/ }).check();
  expect(await rootFontSize(page)).toBe(18);
  await page.goto('/join/household');
  await expect(page.locator('html')).not.toHaveAttribute('data-text-size', /.+/);
});

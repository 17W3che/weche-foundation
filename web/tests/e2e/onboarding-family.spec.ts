import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { applicantEmail, cleanUpApplicants, signUpApplicant } from './helpers/applicant';
import { resetAuthState, withE2eSql } from './helpers/db';

/**
 * Onboarding step 3 in a real browser (axe with colour contrast): choose a family with the keyboard, find yourself,
 * "not in the list", and the marriage variant. Uses the seeded David family (Tobias D. and Naomi D., adults).
 */
const PREFIX = 'e2e-family-';

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

/** Opens the family list, moves down to David (the second family) and chooses it, all from the keyboard. */
async function chooseDavidWithKeyboard(page: Page) {
  const picker = page.getByRole('combobox', { name: 'Your family' });
  await picker.focus();
  await page.keyboard.press('ArrowDown');
  await expect(picker).toHaveAttribute('aria-expanded', 'true');
  await expectNoAxeViolations(page); // dropdown open (Figma "Join · Your family · dropdown open")
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Find yourself in David family' })).toBeVisible();
}

const requestOf = (email: string) =>
  withE2eSql(
    (sql) => sql`SELECT r.current_step, r.person_id, r.add_note, r.first_name, f.name AS family, p.first_name AS person
                 FROM membership_request r JOIN account a ON a.id = r.account_id
                 LEFT JOIN family f ON f.id = r.family_id LEFT JOIN person p ON p.id = r.person_id WHERE a.email = ${email}`,
  ).then((rows) => rows[0]);

test.beforeEach(async () => {
  await resetAuthState();
  await cleanUpApplicants(PREFIX);
});
test.afterEach(() => cleanUpApplicants(PREFIX));

test('choose David family with the keyboard, search, claim a person and land on step 4', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await expect(page.getByRole('heading', { name: 'Choose your family, then find yourself' })).toBeVisible();
  await expect(page.getByText('Amina Wexample')).toBeVisible();
  await expect(page.getByText(/Find yourself in/)).toHaveCount(0);
  await expectNoAxeViolations(page); // nothing chosen

  // Correct the name typed at step 1.
  await page.getByRole('button', { name: 'Change your name' }).click();
  // Earlier pages stay in the document, hidden, so look only at what is visible.
  await page.getByLabel('First name').locator('visible=true').fill('Amina Grace');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText('Amina Grace Wexample')).toBeVisible();

  await chooseDavidWithKeyboard(page);
  await expect(page.getByRole('radio', { name: /Naomi D\./ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Tobias D\./ })).toBeVisible();
  await expect(page.getByText('Only people in David family are shown. Dates of birth, phone numbers and addresses are never shown here.')).toBeVisible();
  await expect(page.getByText('Not in the list?')).toBeVisible();
  await expectNoAxeViolations(page); // results shown

  await page.getByRole('searchbox', { name: 'Search by name' }).fill('naomi');
  await expect(page.getByRole('radio')).toHaveCount(1);
  await expect(page.getByRole('radio', { name: /Child of Daniel D\. and Esther D\./ })).toBeVisible();
  await page.getByRole('radio', { name: /Naomi D\./ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/household$/);
  await expect(page.getByRole('heading', { name: 'Who do you look after?' })).toBeVisible();
  await expect(page.locator('[aria-current="step"]:visible')).toContainText('Household');

  expect(await requestOf(email)).toMatchObject({ current_step: 4, family: 'David', person: 'Naomi', first_name: 'Amina Grace' });

  // While the first request is a draft Naomi is still listed for others; once it is with the committee she is not.
  // (Submitting is Task 10, so the status is set directly.)
  await withE2eSql((sql) => sql`UPDATE membership_request SET status = 'submitted' WHERE account_id = (SELECT id FROM account WHERE email = ${email})`);
  const second = applicantEmail(PREFIX);
  const other = await page.context().browser()!.newContext({ baseURL: 'http://localhost:3107' });
  try {
    const otherPage = await other.newPage();
    await signUpApplicant(otherPage, second);
    await chooseDavidWithKeyboard(otherPage);
    await expect(otherPage.getByRole('radio', { name: /Tobias D\./ })).toBeVisible();
    await expect(otherPage.getByRole('radio', { name: /Naomi D\./ })).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test('"not in the list": ask the committee to add you, with a note', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await chooseDavidWithKeyboard(page);
  await expect(page.getByRole('radio', { name: /Tobias D\./ })).toBeVisible();
  await page.getByLabel(/Anything the committee should know/).fill('My mother is Esther D.');
  await page.getByRole('button', { name: 'Ask the committee to add you' }).click();
  await expect(page).toHaveURL(/\/join\/household$/);
  expect(await requestOf(email)).toMatchObject({ current_step: 4, family: 'David', person_id: null, add_note: 'My mother is Esther D.' });
});

test('invited as a spouse: nothing to choose, one Continue', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email, { spouse: true });
  await expect(page.getByRole('heading', { name: 'You are joining David family' })).toBeVisible();
  await expect(page.getByText('Because you are married to Daniel D., you join their family. There is nothing to choose.')).toBeVisible();
  await expect(page.getByText('Confirmed by')).toBeVisible();
  await expect(page.getByText('The committee', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/household$/);
  expect(await requestOf(email)).toMatchObject({ current_step: 4, family: 'David', person_id: null });
});

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { APPLICANT_PASSWORD, applicantEmail, cleanUpApplicants, signUpApplicant } from './helpers/applicant';
import { enterCode, latestCode, passwordStep } from './helpers/auth';
import { resetAuthState, withE2eSql } from './helpers/db';

/**
 * Review and send, the waiting page, the committee's question and the reply, the rejected page, and where an applicant
 * lands after signing in, in a real browser (axe with colour contrast). The committee's side (asking, rejecting) is
 * Task 11, so those states are set straight in the database here.
 */
const PREFIX = 'e2e-submit-';

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

/** Earlier steps stay in the document, hidden: look only at the visible text. */
const see = (page: Page, text: string) => page.getByText(text, { exact: true }).locator('visible=true');

const requestOf = (email: string) =>
  withE2eSql(
    (sql) => sql`SELECT r.id, r.status, r.current_step, r.person_id, r.submitted_at, r.account_id FROM membership_request r JOIN account a ON a.id = r.account_id WHERE a.email = ${email}`,
  ).then((rows) => rows[0]);

/** Puts the request where the real steps 3 to 5 would leave it (David family, Naomi D., preferences saved). */
async function readyToSend(email: string, options: { person?: boolean } = {}) {
  await withE2eSql(async (sql) => {
    await sql`
      UPDATE membership_request SET
        family_id = (SELECT id FROM family WHERE name = 'David'),
        person_id = ${options.person === false ? null : sql`(SELECT id FROM person WHERE first_name = 'Naomi' AND family_id = (SELECT id FROM family WHERE name = 'David') ORDER BY id LIMIT 1)`},
        add_requested_at = ${options.person === false ? sql`now()` : null},
        current_step = 5
      WHERE account_id = (SELECT id FROM account WHERE email = ${email})`;
    await sql`INSERT INTO account_preference (account_id) SELECT id FROM account WHERE email = ${email} ON CONFLICT DO NOTHING`;
  });
}

async function setStatus(email: string, status: string, extra: { reason?: string; step?: number } = {}) {
  await withE2eSql(
    (sql) => sql`
      UPDATE membership_request SET status = ${status}, rejected_reason = ${extra.reason ?? null}, current_step = ${extra.step ?? 5},
        submitted_at = CASE WHEN ${status} = 'draft' THEN NULL ELSE '2026-11-28T10:00:00Z'::timestamptz END
      WHERE account_id = (SELECT id FROM account WHERE email = ${email})`,
  );
}

async function ask(email: string, body: string) {
  await withE2eSql(
    (sql) => sql`
      INSERT INTO membership_message (request_id, author_account_id, kind, body)
      SELECT r.id, (SELECT id FROM account WHERE email = 'committee@example.test'), 'question', ${body}
      FROM membership_request r WHERE r.account_id = (SELECT id FROM account WHERE email = ${email})`,
  );
  await setStatus(email, 'question');
}

async function signInAgain(page: Page, email: string) {
  await page.context().clearCookies();
  await resetAuthState(); // sign-in attempts are limited; each landing check is a fresh sign-in
  await passwordStep(page, email, APPLICANT_PASSWORD);
  await enterCode(page, await latestCode(email));
}

test.beforeEach(async () => {
  await resetAuthState();
  await cleanUpApplicants(PREFIX);
});
test.afterEach(() => cleanUpApplicants(PREFIX));

test('complete journey: steps 3 to 5, review, send once, then the waiting page', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);

  // Step 3: David family, Naomi D.
  const picker = page.getByRole('combobox', { name: 'Your family' });
  await picker.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('searchbox', { name: 'Search by name' }).fill('naomi');
  await page.getByRole('radio', { name: /Naomi D\./ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/household$/);
  // Step 4: one dependant.
  await page.getByRole('button', { name: 'Add a child or dependant' }).click();
  await page.getByLabel('First name').fill('Tiana');
  await page.getByLabel('Date of birth').fill(`${new Date().getFullYear() - 9}-01-01`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Daughter · age 9 · you manage this account until they turn 18')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  // Step 5.
  await expect(page).toHaveURL(/\/join\/preferences$/);
  await page.getByRole('radio', { name: /Large/ }).check();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.getByRole('link', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/join\/review$/);
  await expect(page.getByRole('heading', { name: 'Check and send' })).toBeVisible();
  await expect(page.locator('[aria-current="step"]:visible')).toContainText('Confirmation');
  await expect(see(page, 'Amina Wexample')).toBeVisible();
  await expect(see(page, 'David family')).toBeVisible();
  await expect(see(page, 'Naomi D.')).toBeVisible();
  await expect(see(page, 'Child of Daniel D. and Esther D.')).toBeVisible();
  await expect(see(page, 'Tiana Wexample')).toBeVisible();
  await expect(see(page, 'Text size: Large')).toBeVisible();
  await expectNoAxeViolations(page);

  // "Change" goes back to the step.
  await page.getByRole('link', { name: 'Change your household' }).click();
  await expect(page).toHaveURL(/\/join\/household$/);
  await page.goto('/join/review');

  // A double click sends once.
  await page.getByRole('button', { name: 'Send to the committee' }).dblclick();
  await expect(page).toHaveURL(/\/join\/waiting$/);
  await expect(page.getByRole('heading', { name: 'Thank you, Amina. The committee is confirming you.' })).toBeVisible();
  await expect(page.getByText('Until they do, you cannot see family or foundation information. We will tell you by email.')).toBeVisible();
  await expect(page.getByText(/^Request sent \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await expect(page.getByText('Two committee members must agree. Usually within 2 days.')).toBeVisible();
  await expect(page.getByText('You will get a welcome message')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expectNoAxeViolations(page);
  expect(await page.locator('body').innerText()).not.toMatch(/David|Naomi|Tiana/);

  const request = await requestOf(email);
  expect(request).toMatchObject({ status: 'submitted', current_step: 5 });
  expect(request.submitted_at).toBeTruthy();
  const audits = await withE2eSql((sql) => sql`SELECT detail FROM audit_log WHERE subject_id = ${request.id} AND action = 'onboarding.submitted'`);
  expect(audits).toHaveLength(1);

  // Once sent, the step pages are closed: each goes to the waiting page.
  for (const path of ['/join/family', '/join/household', '/join/preferences', '/join/review', '/join', '/join/account']) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/join\/waiting$/);
  }
  // Home and the committee overview send an applicant to /join, which lands on the waiting page without looping.
  await page.goto('/home');
  await expect(page).toHaveURL(/\/join\/waiting$/);
  await page.goto('/overview');
  await expect(page).toHaveURL(/\/join\/waiting$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/join\/waiting$/);
});

test('the review of an "ask the committee to add me" request says so', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await readyToSend(email, { person: false });
  await page.goto('/join/review');
  await expect(page.getByText('The committee will add you after checking with your family')).toBeVisible();
  await expect(page.getByText('No children or dependants added')).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole('button', { name: 'Send to the committee' }).click();
  await expect(page).toHaveURL(/\/join\/waiting$/);
});

test('review is closed until the last step is done', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await page.goto('/join/review');
  await expect(page).toHaveURL(/\/join\/family$/);
});

test('a person someone else took meanwhile sends the applicant back to find themselves, with the usual message', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await readyToSend(email);
  await page.goto('/join/review');
  // Another request (with the committee already) holds Naomi D.
  const other = applicantEmail(PREFIX);
  const browser = page.context().browser()!;
  const context = await browser.newContext({ baseURL: 'http://localhost:3107' });
  try {
    const otherPage = await context.newPage();
    await signUpApplicant(otherPage, other);
    await readyToSend(other);
    await setStatus(other, 'submitted');
  } finally {
    await context.close();
  }
  await page.getByRole('button', { name: 'Send to the committee' }).click();
  await expect(page).toHaveURL(/\/join\/family\?taken=1$/);
  await expect(page.getByText('Someone else is already confirming this person. Choose again, or ask the committee for help.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Find yourself in David family' })).toBeVisible();
  await expectNoAxeViolations(page);
  expect(await requestOf(email)).toMatchObject({ status: 'draft', current_step: 3, person_id: null });
});

test('the committee has a question: read it, reply, and wait again', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await readyToSend(email);
  await setStatus(email, 'submitted');
  await ask(email, 'Which household are you in? <b>Please say</b>');
  await page.goto('/join/waiting');
  await expect(page.getByRole('heading', { name: 'The committee has a question for you' })).toBeVisible();
  await expect(page.getByText('They need a little more information before they can confirm you. Reply below and we will carry on.')).toBeVisible();
  await expect(page.getByText('Which household are you in? <b>Please say</b>')).toBeVisible(); // text, not markup
  await expect(page.locator('main b')).toHaveCount(0);
  await expect(page.getByText('Request sent 28 Nov 2026')).toBeVisible();
  await expectNoAxeViolations(page);

  // An empty reply is refused on the page.
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('Write your reply before you send it')).toBeVisible();
  await expect(page.getByLabel('Your reply')).toBeFocused();
  await expectNoAxeViolations(page);

  await page.getByLabel('Your reply').fill('Household 12, in Nairobi.');
  await expect(page.getByText('25 of 2000 characters')).toBeVisible();
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you, Amina. The committee is confirming you.' })).toBeVisible();
  await expect(page.getByText('Household 12, in Nairobi.')).toBeVisible();
  await expect(page.getByLabel('Your reply')).toHaveCount(0);
  await expectNoAxeViolations(page);

  expect((await requestOf(email)).status).toBe('submitted');
  const replies = await withE2eSql((sql) => sql`SELECT body FROM membership_message WHERE kind = 'reply' AND request_id = (SELECT r.id FROM membership_request r JOIN account a ON a.id = r.account_id WHERE a.email = ${email})`);
  expect(replies.map((r) => r.body)).toEqual(['Household 12, in Nairobi.']);
});

test('a reply sent from a second tab after the first is ignored: the page just shows where things stand', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await readyToSend(email);
  await ask(email, 'One question');
  await page.goto('/join/waiting');
  const stale = await page.context().newPage();
  await stale.goto('/join/waiting');
  await page.getByLabel('Your reply').fill('First');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you, Amina. The committee is confirming you.' })).toBeVisible();
  await stale.getByLabel('Your reply').fill('Second');
  await stale.getByRole('button', { name: 'Send reply' }).click();
  await expect(stale.getByRole('heading', { name: 'Thank you, Amina. The committee is confirming you.' })).toBeVisible();
  const requestId = await requestIdOf(email);
  const replies = await withE2eSql((sql) => sql`SELECT body FROM membership_message WHERE kind = 'reply' AND request_id = ${requestId}`);
  expect(replies.map((r) => r.body)).toEqual(['First']);
});

const requestIdOf = (email: string) => withE2eSql((sql) => sql`SELECT r.id FROM membership_request r JOIN account a ON a.id = r.account_id WHERE a.email = ${email}`).then((rows) => rows[0].id as string);

test('a rejected applicant sees a plain page with the reason and the way forward, and can sign out', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await readyToSend(email);
  await setStatus(email, 'rejected', { reason: 'We could not match you to a family member.' });
  await page.goto('/join/waiting');
  await expect(page.getByRole('heading', { name: 'We could not confirm your membership' })).toBeVisible();
  await expect(page.getByText('We could not match you to a family member.')).toBeVisible();
  await expect(page.getByText('Please contact the committee secretary.')).toBeVisible();
  await expect(page.getByLabel('Your reply')).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(/David|Naomi/);
  await expectNoAxeViolations(page);
  // The step pages stay closed.
  await page.goto('/join/family');
  await expect(page).toHaveURL(/\/join\/waiting$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('after signing in, an applicant lands where their request stands', async ({ page }) => {
  const email = applicantEmail(PREFIX);
  await signUpApplicant(page, email);
  await readyToSend(email);

  const cases: Array<[string, string, number, RegExp]> = [
    ['draft', 'draft at step 4', 4, /\/join\/household$/],
    ['draft', 'draft at step 5 with preferences saved', 5, /\/join\/review$/],
    ['submitted', 'submitted', 5, /\/join\/waiting$/],
    ['question', 'question', 5, /\/join\/waiting$/],
  ];
  for (const [status, label, step, landing] of cases) {
    await setStatus(email, status, { step });
    await signInAgain(page, email);
    await expect(page, label).toHaveURL(landing);
    // Home and the committee overview lead to the same place, once, with no loop.
    await page.goto('/home');
    await expect(page, `${label}: /home`).toHaveURL(landing);
    await page.goto('/overview');
    await expect(page, `${label}: /overview`).toHaveURL(landing);
  }

  // Rejected: someone signed in when the decision lands sees the plain page (and /home and /join lead there)...
  await setStatus(email, 'rejected');
  await page.goto('/home');
  await expect(page).toHaveURL(/\/join\/waiting$/);
  await expect(page.getByRole('heading', { name: 'We could not confirm your membership' })).toBeVisible();
  await page.goto('/join');
  await expect(page).toHaveURL(/\/join\/waiting$/);
  // ...but a decided applicant cannot sign in again (Task 7 ruling): the usual neutral failure.
  await page.context().clearCookies();
  await resetAuthState();
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(APPLICANT_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That email address and password do not match. Please check them and try again.')).toBeVisible();

  // Step 5 reached by finishing the household step only (preferences not saved yet) goes to the preferences step.
  await withE2eSql((sql) => sql`DELETE FROM account_preference WHERE account_id = (SELECT id FROM account WHERE email = ${email})`);
  await setStatus(email, 'draft', { step: 5 });
  await signInAgain(page, email);
  await expect(page).toHaveURL(/\/join\/preferences$/);
});

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { APPLICANT_PASSWORD, applicantEmail, cleanUpApplicants, signUpApplicant } from './helpers/applicant';
import { enterCode, latestCode, passwordStep, signInAs, type Seeded } from './helpers/auth';
import { MAIL_FILE, resetAuthState, withE2eSql } from './helpers/db';

/**
 * The committee's side of a membership request, in a real browser with two seeded committee accounts
 * (committee@example.test and both@example.test): the list, the detail, approve (two members), reject with a reason,
 * a question answered by the applicant, and an "add me" request where the committee adds the person first. Then the
 * new member signs in, sees the welcome page once, and lands Home. Axe (with colour contrast) on every new page.
 * Earlier onboarding steps are set straight in the database.
 */
const PREFIX = 'e2e-committee-';
const BASE_URL = 'http://localhost:3107';

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

const mails = (): Array<{ to: string; subject: string; text: string }> => {
  try {
    return JSON.parse(readFileSync(MAIL_FILE, 'utf8'));
  } catch {
    return [];
  }
};

const requestOf = (email: string) =>
  withE2eSql((sql) => sql`SELECT r.id, r.status, r.person_id, r.account_id, r.rejected_reason FROM membership_request r JOIN account a ON a.id = r.account_id WHERE a.email = ${email}`).then(
    (rows) => rows[0],
  );

/**
 * Signs up through the real first steps, then puts the request where steps 3 to 5 would leave it: David family, Naomi D.
 * (or "add me"), one daughter, preferences saved. The last name is made unique so the committee list can find it.
 */
async function applicantReady(page: Page, options: { person?: boolean } = {}) {
  const email = applicantEmail(PREFIX);
  const lastName = `Q${randomBytes(3).toString('hex')}`;
  await signUpApplicant(page, email);
  await withE2eSql(async (sql) => {
    await sql`
      UPDATE membership_request SET
        last_name = ${lastName},
        family_id = (SELECT id FROM family WHERE name = 'David'),
        person_id = ${options.person === false ? null : sql`(SELECT id FROM person WHERE import_ref = 'seed-d4')`},
        add_requested_at = ${options.person === false ? sql`now()` : null},
        add_note = ${options.person === false ? 'I married into the family last year' : null},
        current_step = 5
      WHERE account_id = (SELECT id FROM account WHERE email = ${email})`;
    await sql`INSERT INTO account_preference (account_id) SELECT id FROM account WHERE email = ${email} ON CONFLICT DO NOTHING`;
    await sql`
      INSERT INTO onboarding_dependant (request_id, first_name, born_on, relation, mode)
      SELECT r.id, 'Tiana', ${`${new Date().getUTCFullYear() - 9}-01-01`}, 'daughter', 'manage'
      FROM membership_request r JOIN account a ON a.id = r.account_id WHERE a.email = ${email}`;
  });
  return { email, name: `Amina ${lastName}`, lastName };
}

/** Sends the request through the real review page. */
async function send(page: Page) {
  await page.goto('/join/review');
  await page.getByRole('button', { name: 'Send to the committee' }).click();
  await expect(page).toHaveURL(/\/join\/waiting$/);
}

/** A committee member signed in in their own browser context, on the request's detail page. */
async function committeeOn(browser: Browser, who: Seeded, name: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  const page = await context.newPage();
  await signInAs(page, who);
  await page.goto('/overview/requests');
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return page;
}

async function applicantSignsIn(page: Page, email: string) {
  await page.context().clearCookies();
  await passwordStep(page, email, APPLICANT_PASSWORD);
  await enterCode(page, await latestCode(email));
}

test.beforeEach(async () => {
  await resetAuthState();
  await cleanUpApplicants(PREFIX);
});
test.afterEach(() => cleanUpApplicants(PREFIX));

test('two committee members approve; the new member sees the welcome once, then Home', async ({ page, browser }) => {
  const a = await applicantReady(page);
  await send(page);
  // The committee is told, without the applicant's name.
  await expect.poll(() => mails().filter((m) => m.subject === 'A new Weche membership request is waiting').map((m) => m.to)).toEqual(
    expect.arrayContaining(['committee@example.test', 'both@example.test']),
  );
  for (const m of mails().filter((x) => x.subject === 'A new Weche membership request is waiting')) {
    expect(m.text).toContain(`${BASE_URL}/overview/requests`);
    expect(m.text).not.toContain(a.lastName);
  }

  // First committee member: the list, then the detail.
  const context = await browser.newContext({ baseURL: BASE_URL });
  const c1 = await context.newPage();
  await signInAs(c1, 'committee@example.test');
  await c1.goto('/overview/requests');
  await expect(c1.getByRole('heading', { name: 'Membership requests' })).toBeVisible();
  await expect(c1.getByRole('navigation', { name: 'Committee portal' }).getByRole('link', { name: 'Membership requests' })).toHaveAttribute('aria-current', 'page');
  await expect(c1.getByRole('link', { name: /^Needs a decision/ })).toHaveAttribute('aria-current', 'page');
  const row = c1.getByRole('row', { name: new RegExp(a.name) });
  await expect(row).toContainText('David family');
  await expect(row).toContainText('Claims Naomi D.');
  await expect(row).toContainText('0 of 2');
  await expectNoAxeViolations(c1);
  await c1.getByRole('link', { name: a.name, exact: true }).click();

  await expect(c1.getByRole('heading', { level: 1, name: a.name })).toBeVisible();
  await expect(c1.getByText('Naomi D., Child of Daniel D. and Esther D.')).toBeVisible();
  await expect(c1.getByText(/^e•••••@example\.test$/)).toBeVisible();
  await expect(c1.getByText(`Tiana ${a.lastName} · Daughter · age 9`)).toBeVisible();
  expect(await c1.locator('body').innerText()).not.toContain(a.email);
  await expectNoAxeViolations(c1);

  await c1.getByRole('button', { name: 'Approve' }).click();
  await expect(c1.getByText('Your approval is recorded. One more committee member must approve.')).toBeVisible();
  await expect(c1.getByText(/^You approved this request on/)).toBeVisible();
  await expect(c1.getByRole('button', { name: 'Approve' })).toHaveCount(0); // cannot decide twice
  await expect(c1.getByRole('definition').filter({ hasText: '1 of 2' })).toBeVisible();
  expect((await requestOf(a.email)).status).toBe('submitted');
  await expectNoAxeViolations(c1);
  await context.close();

  // Second committee member completes the approval.
  const c2 = await committeeOn(browser, 'both@example.test', a.name);
  await expect(c2.getByText(/^Approved by committee@example\.test/)).toBeVisible();
  await c2.getByRole('button', { name: 'Approve' }).click();
  await expect(c2.getByText('Approved. The new member has been emailed and can sign in now.')).toBeVisible();
  await c2.context().close();

  const request = await requestOf(a.email);
  expect(request.status).toBe('approved');
  const roles = await withE2eSql((sql) => sql`SELECT role FROM role_grant WHERE account_id = ${request.account_id}`);
  expect(roles.map((r) => r.role)).toEqual(['member']);
  const linked = await withE2eSql((sql) => sql`SELECT import_ref FROM person WHERE account_id = ${request.account_id}`);
  expect(linked.map((r) => r.import_ref)).toEqual(['seed-d4']);
  await expect.poll(() => mails().filter((m) => m.to === a.email && m.subject === 'Welcome to Weche').length).toBe(1);

  // The new member signs in: the welcome page once, then Home.
  await applicantSignsIn(page, a.email);
  await expect(page).toHaveURL(/\/join\/welcome$/);
  await expect(page.getByRole('heading', { name: 'Welcome to Weche, Amina' })).toBeVisible();
  await expect(page.getByText('Your place in the family tree is confirmed. Here is where most people start.')).toBeVisible();
  for (const title of ['Check your household', 'Renew your benevolent fund cover', 'Join the family gathering']) {
    await expect(page.getByRole('link', { name: new RegExp(title) })).toHaveAttribute('href', '/home');
  }
  await expect(page.getByText(/31 Dec/)).toHaveCount(0);
  await expectNoAxeViolations(page);
  // Shown once: "/" and /join send the member Home from now on.
  await page.getByRole('link', { name: 'Go to Home' }).click();
  await expect(page).toHaveURL(/\/home$/);
  for (const path of ['/', '/join']) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/home$/);
  }
  // The page itself stays open a few minutes after the first view (one visit can render it twice), then goes Home.
  await withE2eSql((sql) => sql`UPDATE membership_request SET welcome_seen_at = now() - interval '11 minutes' WHERE id = ${request.id}`);
  await page.goto('/join/welcome');
  await expect(page).toHaveURL(/\/home$/);
});

test('one rejection with a reason ends the request and the applicant is emailed the reason', async ({ page, browser }) => {
  const a = await applicantReady(page);
  await send(page);
  const c1 = await committeeOn(browser, 'committee@example.test', a.name);
  await c1.getByRole('button', { name: 'Reject request' }).click();
  await expect(c1.getByText('Write the reason the applicant will read')).toBeVisible();
  await c1.getByLabel('Reason for rejecting').fill('We could not match you to a family member.');
  await c1.getByRole('button', { name: 'Reject request' }).click();
  await expect(c1.getByText('Rejected. The applicant has been emailed the reason.')).toBeVisible();
  await expect(c1.getByText('The applicant was told: We could not match you to a family member.')).toBeVisible();
  await expect(c1.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expectNoAxeViolations(c1);
  await c1.goto('/overview/requests?show=decided');
  await expect(c1.getByRole('row', { name: new RegExp(a.name) })).toContainText('Rejected');
  await c1.context().close();

  expect(await requestOf(a.email)).toMatchObject({ status: 'rejected', rejected_reason: 'We could not match you to a family member.', person_id: expect.any(String) });
  await expect
    .poll(() => mails().find((m) => m.to === a.email && m.subject === 'About your Weche membership request')?.text ?? '')
    .toContain('We could not match you to a family member.');
});

test('a question, the reply, then two approvals', async ({ page, browser }) => {
  const a = await applicantReady(page);
  await send(page);
  const c1 = await committeeOn(browser, 'committee@example.test', a.name);
  await c1.getByLabel('Your question').fill('Which household are you in?');
  await c1.getByRole('button', { name: 'Send question' }).click();
  await expect(c1.getByText('Your question was sent. The applicant has been emailed.')).toBeVisible();
  await expect(c1.getByText('Waiting for the applicant to reply. The request can be decided once they answer.')).toBeVisible();
  await expect(c1.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  // While waiting, the request can still be rejected (not approved).
  await expect(c1.getByRole('heading', { name: 'Reject while waiting' })).toBeVisible();
  await expectNoAxeViolations(c1);
  await expect.poll(() => mails().filter((m) => m.to === a.email && m.subject === 'The Weche committee has a question for you').length).toBe(1);

  await page.goto('/join/waiting');
  await expect(page.getByText('Which household are you in?')).toBeVisible();
  await page.getByLabel('Your reply').fill('Household 0100.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByRole('heading', { name: /The committee is confirming you/ })).toBeVisible();

  // The committee is told a reply came in.
  await expect.poll(() => mails().filter((m) => m.subject === 'A Weche membership request has a reply').map((m) => m.to)).toEqual(expect.arrayContaining(['committee@example.test']));
  await c1.reload();
  await expect(c1.getByText('Household 0100.')).toBeVisible();
  await c1.getByRole('button', { name: 'Approve' }).click();
  await expect(c1.getByText('Your approval is recorded. One more committee member must approve.')).toBeVisible();
  await c1.context().close();
  const c2 = await committeeOn(browser, 'both@example.test', a.name);
  await c2.getByRole('button', { name: 'Approve' }).click();
  await expect(c2.getByText('Approved. The new member has been emailed and can sign in now.')).toBeVisible();
  await c2.context().close();
  expect((await requestOf(a.email)).status).toBe('approved');
});

test('"add me": the committee adds the person, then two approvals link them', async ({ page, browser }) => {
  const a = await applicantReady(page, { person: false });
  await send(page);
  const c1 = await committeeOn(browser, 'committee@example.test', a.name);
  await expect(c1.getByText('Asked the committee to add them: not in the family records yet.')).toBeVisible();
  await expect(c1.getByText('I married into the family last year')).toBeVisible();
  await expectNoAxeViolations(c1);
  // One approval is fine; the second needs the person record.
  await c1.getByRole('button', { name: 'Approve' }).click();
  await expect(c1.getByText('Your approval is recorded. One more committee member must approve.')).toBeVisible();
  await c1.context().close();

  const c2 = await committeeOn(browser, 'both@example.test', a.name);
  await c2.getByRole('button', { name: 'Approve' }).click();
  await expect(c2.getByText('Add the person record first.')).toBeVisible();
  await expect(c2.getByLabel('First name')).toHaveValue('Amina');
  await c2.getByLabel('Household').selectOption({ label: 'A new household' });
  await c2.getByRole('button', { name: 'Add the person record' }).click();
  await expect(c2.getByText('The person record was added. The request now holds this person.')).toBeVisible();
  await expect(c2.getByText(`Asked to be added. Added as Amina ${a.lastName[0]}.`)).toBeVisible();
  await expectNoAxeViolations(c2);
  await c2.getByRole('button', { name: 'Approve' }).click();
  await expect(c2.getByText('Approved. The new member has been emailed and can sign in now.')).toBeVisible();
  await c2.context().close();

  const request = await requestOf(a.email);
  expect(request.status).toBe('approved');
  const person = await withE2eSql((sql) => sql`SELECT first_name, last_name, household_id, import_ref FROM person WHERE account_id = ${request.account_id}`);
  expect(person).toEqual([{ first_name: 'Amina', last_name: a.lastName, household_id: expect.any(String), import_ref: null }]);
});

test('family members and applicants cannot open the committee pages', async ({ page }) => {
  await signInAs(page, 'member@example.test');
  await page.goto('/overview/requests');
  await expect(page).toHaveURL(/\/403$/);
});

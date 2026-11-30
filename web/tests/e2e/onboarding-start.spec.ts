import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { enterCode, latestCode, passwordStep } from './helpers/auth';
import { MAIL_FILE, resetAuthState, withE2eSql } from './helpers/db';

/**
 * Onboarding steps 1 and 2 in a real browser (axe with colour contrast). Invitations are written straight into the
 * development database from the seeded person "Daniel D." (import ref seed-d1). Accounts made here cannot be deleted
 * (the audit log points at them), so each run uses fresh addresses and disables its accounts afterwards.
 */
const INVITER_REF = 'seed-d1';
const PREFIX = 'e2e-onboard-';
const PASSWORD = 'blue-river-stones-9';

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

async function seedInvitation(email: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await withE2eSql(async (sql) => {
    await sql`
      INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, status, expires_at)
      SELECT ${hash}, ${email}, p.id, p.family_id, 'family', 'pending', now() + make_interval(days => 14)
      FROM person p WHERE p.import_ref = ${INVITER_REF}`;
  });
  return token;
}

async function cleanUp() {
  await withE2eSql(async (sql) => {
    const ours = sql`SELECT id FROM invitation WHERE email LIKE ${`${PREFIX}%`} OR (email = 'member@example.test' AND invited_by_person_id IN (SELECT id FROM person WHERE import_ref = ${INVITER_REF}))`;
    await sql`UPDATE membership_request SET invitation_id = NULL WHERE invitation_id IN (${ours})`;
    await sql`DELETE FROM invitation WHERE id IN (${ours})`;
    await sql`UPDATE account SET status = 'disabled' WHERE email LIKE ${`${PREFIX}%`} AND status = 'pending'`;
  });
}

function mailsTo(email: string): Array<{ to: string; subject: string; text: string }> {
  try {
    return (JSON.parse(readFileSync(MAIL_FILE, 'utf8')) as Array<{ to: string; subject: string; text: string }>).filter((m) => m.to === email);
  } catch {
    return [];
  }
}

async function latestJoinCode(email: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(() => {
      const mail = mailsTo(email).filter((m) => m.subject === 'Confirm your email for Weche').at(-1);
      code = mail ? /is (\d{6})\./.exec(mail.text)?.[1] : undefined;
      return code;
    })
    .toBeTruthy();
  return code as string;
}

async function openInvitation(page: Page, email: string) {
  const token = await seedInvitation(email);
  await page.goto(`/join/${token}`);
  await page.getByRole('button', { name: 'Create your account' }).click();
  await expect(page).toHaveURL(/\/join\/account$/);
}

test.beforeEach(async () => {
  await resetAuthState();
  await cleanUp();
});
test.afterEach(cleanUp);

test('invitation, create account, emailed code: lands past step 2, signed in', async ({ page, context }) => {
  const email = `${PREFIX}${randomBytes(4).toString('hex')}@example.test`;
  await openInvitation(page, email);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.locator('[aria-current="step"]:visible')).toContainText('Your account');
  await expectNoAxeViolations(page);

  // Error state (Figma "Join · create account · errors").
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Fix 4 things to continue')).toBeVisible();
  await expect(page.getByText('Enter your first name as in the family records')).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByLabel('First name').fill('Amina');
  await page.getByLabel('Last name').fill('Wexample');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await expect(page.getByText('Done: Different from your name and email')).toBeAttached();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/join\/email$/);
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
  await expect(page.getByText(/Send a new code in 0:\d\d/)).toBeVisible();
  await expectNoAxeViolations(page);

  // Back to step 1 (back button or reopening it): this browser already has its account, so it stays on step 2.
  await page.goBack();
  await expect(page).toHaveURL(/\/join\/email$/);
  await page.goto('/join/account');
  await expect(page).toHaveURL(/\/join\/email$/);

  const code = await latestJoinCode(email);
  await page.getByLabel('6-digit code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('That code is not right. You have 4 tries left.')).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/family$/);
  await expect(page.locator('[aria-current="step"]:visible')).toContainText('Your family');
  expect((await context.cookies()).find((c) => c.name === 'weche_session')?.httpOnly).toBe(true);
  expect((await context.cookies()).find((c) => c.name === 'weche_join_request')).toBeUndefined();

  const [row] = await withE2eSql((sql) => sql`SELECT i.status, r.current_step FROM invitation i JOIN membership_request r ON r.invitation_id = i.id WHERE i.email = ${email}`);
  expect(row).toEqual({ status: 'accepted', current_step: 3 });

  // An applicant sees nothing of the family portal: Home sends them back to the join steps.
  await page.goto('/home');
  await expect(page).toHaveURL(/\/join\/family$/);

  // Signing in again later (password and code) brings the applicant back to the join steps.
  await context.clearCookies();
  await passwordStep(page, email, PASSWORD);
  await enterCode(page, await latestCode(email));
  await expect(page).toHaveURL(/\/join\/family$/);
});

test('an address that already has an account gets the neutral answer and no email', async ({ page }) => {
  await openInvitation(page, 'member@example.test');
  await page.getByLabel('First name').fill('Amina');
  await page.getByLabel('Last name').fill('Wexample');
  await page.getByLabel('Email address').fill('member@example.test');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('You may already have an account. Try signing in or resetting your password.')).toBeVisible();
  await expect(page).toHaveURL(/\/join\/account$/);
  await expectNoAxeViolations(page);
  expect(mailsTo('member@example.test')).toEqual([]);
});

test('without an invitation there is no form, only the way back', async ({ page }) => {
  await page.goto('/join/account');
  await expect(page.getByText('Open the invitation link from your email to join.')).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.goto('/join/email');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('save and finish later at the email step, then carry on from the emailed link', async ({ page }) => {
  const email = `${PREFIX}${randomBytes(4).toString('hex')}@example.test`;
  await openInvitation(page, email);
  await page.getByLabel('First name').fill('Amina');
  await page.getByLabel('Last name').fill('Wexample');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/email$/);

  await page.getByRole('button', { name: 'Save and finish later' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save and finish later?' });
  await expect(dialog).toContainText(`We will email a link to ${email} so you can carry on. The link works for 14 days.`);
  await expectNoAxeViolations(page);
  await dialog.getByRole('button', { name: 'Save and sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  let link: string | undefined;
  await expect
    .poll(() => (link = /https?:\/\/\S+\/join\/resume\/[A-Za-z0-9_-]{43}/.exec(mailsTo(email).find((m) => m.subject === 'Carry on joining Weche')?.text ?? '')?.[0]))
    .toBeTruthy();
  // A new code can be asked for once a minute: pretend the step-2 code was sent two minutes ago.
  await withE2eSql((sql) => sql`UPDATE second_step_challenge SET issued_at = issued_at - interval '2 minutes' WHERE account_id = (SELECT id FROM account WHERE email = ${email})`);
  await page.goto(link as string);
  await expect(page.getByRole('heading', { name: 'Carry on joining' })).toBeVisible();
  await expectNoAxeViolations(page);
  const before = mailsTo(email).length;
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await expect.poll(() => mailsTo(email).length).toBeGreaterThan(before);
  await page.getByLabel('6-digit code').fill(await latestJoinCode(email));
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/family$/);

  // The link works once.
  await page.goto(link as string);
  await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible();
});

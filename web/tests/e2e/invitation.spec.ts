import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signInAs } from './helpers/auth';
import { MAIL_FILE, resetAuthState, withE2eSql } from './helpers/db';

/**
 * Invitation pages in a real browser (with colour contrast). Invitations are written straight into the development
 * database; the seeded person "Daniel D." (David family, import ref seed-d1) is linked to member@example.test for the
 * invite-page test and unlinked again afterwards.
 */
const INVITER_REF = 'seed-d1';
const EMAIL_PREFIX = 'e2e-invite-';

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

async function cleanInvitations() {
  await withE2eSql(async (sql) => {
    await sql`DELETE FROM invitation WHERE invited_by_person_id IN (SELECT id FROM person WHERE import_ref = ${INVITER_REF})`;
  });
}

async function seedInvitation(opts: { status?: string; expiresInDays?: number; spouse?: boolean; email?: string } = {}): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await withE2eSql(async (sql) => {
    await sql`
      INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, spouse_of_person_id, status, expires_at)
      SELECT ${hash}, ${opts.email ?? `${EMAIL_PREFIX}${hash.slice(0, 8)}@example.test`}, p.id, p.family_id,
             ${opts.spouse ? 'spouse' : 'family'}, ${opts.spouse ? sql`p.id` : null}, ${opts.status ?? 'pending'},
             now() + make_interval(days => ${opts.expiresInDays ?? 14})
      FROM person p WHERE p.import_ref = ${INVITER_REF}`;
  });
  return token;
}

async function unlinkInviter() {
  await withE2eSql(async (sql) => {
    await sql`UPDATE person SET account_id = NULL WHERE import_ref = ${INVITER_REF}`;
  });
}

test.beforeEach(async () => {
  await resetAuthState();
  await unlinkInviter(); // a killed earlier run cannot leave the person linked
  await cleanInvitations();
});
test.afterEach(async () => {
  await cleanInvitations();
  await unlinkInviter();
});

test('a valid invitation shows the card with a masked address and starts joining', async ({ page, context }) => {
  const token = await seedInvitation({ email: `${EMAIL_PREFIX}amina@example.test` });
  await page.goto(`/join/${token}`);
  await expect(page.getByRole('heading', { name: 'Daniel D. has invited you to join' })).toBeVisible();
  await expect(page.getByText('David family · Household')).toBeVisible();
  await expect(page.getByText('e•••••@example.test')).toBeVisible();
  await expect(page.getByText('amina')).toHaveCount(0);
  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Create your account' }).click();
  await expect(page).toHaveURL(/\/join\/account$/); // built in Task 7; the cookie is what matters here
  const cookie = (await context.cookies()).find((c) => c.name === 'weche_join');
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Lax');
  expect(cookie?.value).not.toContain(token);
});

test('a spouse invitation shows the by-marriage wording', async ({ page }) => {
  const token = await seedInvitation({ spouse: true });
  await page.goto(`/join/${token}`);
  await expect(page.getByRole('heading', { name: 'Daniel D. has invited you to join their family' })).toBeVisible();
  await expect(page.getByText('Joining as')).toBeVisible();
  await expect(page.getByText('Spouse of Daniel D. · David family')).toBeVisible();
  await expectNoAxeViolations(page);
});

test('expired, used, revoked and unknown links all show the same expired page', async ({ page }) => {
  const links = [
    await seedInvitation({ expiresInDays: -1 }),
    await seedInvitation({ status: 'accepted' }),
    await seedInvitation({ status: 'revoked' }),
    'x'.repeat(43),
    'not-a-real-token',
  ];
  let first: string | null = null;
  for (const link of links) {
    await page.goto(`/join/${link}`);
    await expect(page.getByRole('heading', { name: 'This invitation has expired' })).toBeVisible();
    await expect(page.getByText('You can still join. Ask the person who invited you to send a new link.')).toBeVisible();
    const body = await page.locator('main').innerText();
    first ??= body;
    expect(body).toBe(first);
  }
  await expectNoAxeViolations(page);
  await page.goto('/join/expired');
  await expect(page.getByRole('heading', { name: 'This invitation has expired' })).toBeVisible();
  await expectNoAxeViolations(page);
});

test('a member sends an invitation; an existing address gets the same answer and no email', async ({ page }) => {
  await withE2eSql(async (sql) => {
    await sql`UPDATE person SET account_id = (SELECT id FROM account WHERE email = 'member@example.test') WHERE import_ref = ${INVITER_REF}`;
  });
  await signInAs(page, 'member@example.test');
  await page.goto('/home/invite');
  await expect(page.getByRole('heading', { name: 'Invite someone' })).toBeVisible();
  await expectNoAxeViolations(page);

  const fresh = `${EMAIL_PREFIX}new@example.test`;
  await page.getByLabel('Email address').fill(fresh);
  await page.getByRole('button', { name: 'Send the invitation' }).click();
  await expect(page.getByText(`We sent an invitation to ${fresh}. It is valid for 14 days.`)).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByLabel('Email address').fill('committee@example.test');
  await page.getByRole('button', { name: 'Send the invitation' }).click();
  await expect(page.getByText('We sent an invitation to committee@example.test. It is valid for 14 days.')).toBeVisible();

  const mails = (JSON.parse(readFileSync(MAIL_FILE, 'utf8')) as Array<{ to: string; text: string }>).filter((m) => m.to === fresh || m.to === 'committee@example.test');
  expect(mails.map((m) => m.to)).toEqual([fresh]);
  const link = /https?:\/\/\S+\/join\/([A-Za-z0-9_-]{43})/.exec(mails[0].text);
  expect(link).toBeTruthy();
  await page.goto(`/join/${(link as RegExpExecArray)[1]}`);
  await expect(page.getByRole('heading', { name: 'Daniel D. has invited you to join' })).toBeVisible();
});

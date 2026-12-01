import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { MAIL_FILE, withE2eSql } from './db';

/**
 * A joining person for the e2e specs: an invitation written straight into the development database (from the seeded
 * person "Daniel D.", import ref seed-d1), then the real pages: create the account, enter the emailed code. Ends on
 * the family step with a session. Accounts made here cannot be deleted (the audit log points at them), so each run
 * uses fresh addresses and `cleanUpApplicants` disables them and frees any person they claimed.
 */
export const INVITER_REF = 'seed-d1';
export const APPLICANT_PASSWORD = 'blue-river-stones-9';

export function applicantEmail(prefix: string): string {
  return `${prefix}${randomBytes(4).toString('hex')}@example.test`;
}

async function seedInvitation(email: string, spouse: boolean): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await withE2eSql(async (sql) => {
    await sql`
      INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, spouse_of_person_id, status, expires_at)
      SELECT ${hash}, ${email}, p.id, p.family_id, ${spouse ? 'spouse' : 'family'}, ${spouse ? sql`p.id` : null}, 'pending', now() + make_interval(days => 14)
      FROM person p WHERE p.import_ref = ${INVITER_REF}`;
  });
  return token;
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

/** Steps 1 and 2 through the real pages; ends on /join/family, signed in. */
export async function signUpApplicant(page: Page, email: string, options: { spouse?: boolean } = {}): Promise<void> {
  const token = await seedInvitation(email, options.spouse ?? false);
  await page.goto(`/join/${token}`);
  await page.getByRole('button', { name: 'Create your account' }).click();
  await expect(page).toHaveURL(/\/join\/account$/);
  await page.getByLabel('First name').fill('Amina');
  await page.getByLabel('Last name').fill('Wexample');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(APPLICANT_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/email$/);
  await page.getByLabel('6-digit code').fill(await latestJoinCode(email));
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/join\/family$/);
}

/**
 * Forgets the applicants of one spec: frees claimed people, deletes the people an approval or the committee created
 * for them (spouse, "add me", dependants: all without an import ref), drops their invitations and roles, and disables
 * their accounts.
 */
export async function cleanUpApplicants(prefix: string): Promise<void> {
  await withE2eSql(async (sql) => {
    const mine = sql`SELECT id FROM account WHERE email LIKE ${`${prefix}%`}`;
    const linked = sql`SELECT id FROM person WHERE account_id IN (${mine}) UNION SELECT person_id FROM membership_request WHERE account_id IN (${mine}) AND person_id IS NOT NULL`;
    const made = await sql<{ id: string }[]>`
      SELECT id FROM person WHERE import_ref IS NULL AND (id IN (${linked}) OR managed_by_person_id IN (${linked}))`;
    await sql`UPDATE membership_request SET person_id = NULL WHERE account_id IN (${mine})`;
    await sql`UPDATE person SET account_id = NULL WHERE account_id IN (${mine})`;
    const ids = made.map((r) => r.id);
    if (ids.length > 0) {
      await sql`DELETE FROM relationship WHERE person_id IN ${sql(ids)} OR related_person_id IN ${sql(ids)}`;
      await sql`DELETE FROM person WHERE id IN ${sql(ids)}`;
    }
    const ours = sql`SELECT id FROM invitation WHERE email LIKE ${`${prefix}%`}`;
    await sql`UPDATE membership_request SET invitation_id = NULL WHERE invitation_id IN (${ours})`;
    await sql`DELETE FROM invitation WHERE id IN (${ours})`;
    await sql`DELETE FROM role_grant WHERE account_id IN (${mine})`;
    await sql`UPDATE account SET status = 'disabled' WHERE email LIKE ${`${prefix}%`} AND status IN ('pending', 'active')`;
  });
}

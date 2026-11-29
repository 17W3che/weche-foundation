import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { CODE_FILE } from './db';

/** Must match SEED_PASSWORD in src/db/seed.ts (development and test data only). */
export const PASSWORD = 'weche-local-dev-only-1';

export type Seeded = 'member@example.test' | 'committee@example.test' | 'both@example.test';

/** The newest code the server "sent" to this address. Waits for it to appear. */
export async function latestCode(email: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      () => {
        try {
          code = (JSON.parse(readFileSync(CODE_FILE, 'utf8')) as Record<string, string>)[email];
        } catch {
          code = undefined;
        }
        return code;
      },
      { message: `waiting for a code for ${email}` },
    )
    .toBeTruthy();
  return code as string;
}

/** Fills and submits the password step, ending on the code page. */
export async function passwordStep(page: Page, email: string, password = PASSWORD) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/sign-in\/code$/);
}

export async function enterCode(page: Page, code: string) {
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

/** Full sign-in with the right password and code; ends on /home. */
export async function signInAs(page: Page, email: Seeded) {
  await passwordStep(page, email);
  await enterCode(page, await latestCode(email));
  await expect(page).toHaveURL(/\/home$/);
}

/** A 6-digit code that is not the real one. */
export function wrongCode(real: string): string {
  return real === '000000' ? '111111' : '000000';
}

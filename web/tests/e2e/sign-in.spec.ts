import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { enterCode, latestCode, passwordStep, PASSWORD, signInAs, wrongCode } from './helpers/auth';
import { resetAuthState } from './helpers/db';

/** Fails a test if the browser logged an error. Refusals from the auth API (401/423) are expected in the wrong-input tests. */
const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const expectedRefusal = m.text().startsWith('Failed to load resource') && m.location().url.includes('/api/auth/');
        if (!expectedRefusal) errors.push(m.text());
      });
      await use(errors);
      expect(errors, 'browser console errors').toEqual([]);
    },
    { auto: true },
  ],
});

test.beforeEach(async () => {
  await resetAuthState();
});

/** The form's error message (not Next's route announcer, which also has role=alert). */
const alertOf = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');

async function expectNoAxeViolations(page: Page) {
  // Colour contrast is on (the default): this is the real-browser contrast check.
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

test.describe('signing in', () => {
  test('member signs in, enters the code and lands on Home', async ({ page }) => {
    await passwordStep(page, 'member@example.test');
    expect(page.url()).not.toContain('?'); // nothing secret in the URL
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
    await enterCode(page, await latestCode('member@example.test'));
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Open committee portal' })).toHaveCount(0);
    // No tokens in browser storage: the session is an HttpOnly cookie.
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    const cookies = await page.context().cookies();
    const session = cookies.find((c) => c.name === 'weche_session');
    expect(session?.httpOnly).toBe(true);
  });

  test('member visiting the committee portal sees the no-access page', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await page.goto('/overview');
    await expect(page).toHaveURL(/\/403$/);
    await expect(page.getByRole('heading', { name: 'You do not have access to this page' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to Home' }).click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test('a person with both roles opens the committee portal and comes back', async ({ page }) => {
    await signInAs(page, 'both@example.test');
    await page.getByRole('link', { name: 'Open committee portal' }).click();
    await expect(page).toHaveURL(/\/overview$/);
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expect(page.locator('[data-portal="committee"]').first()).toBeVisible();
    await page.getByRole('link', { name: 'Back to family portal' }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  });

  test('a committee-only account lands on Home and reaches the committee portal through the link', async ({ page }) => {
    await signInAs(page, 'committee@example.test');
    await expect(page).toHaveURL(/\/home$/);
    await page.getByRole('link', { name: 'Open committee portal' }).click();
    await expect(page).toHaveURL(/\/overview$/);
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  });

  test('signed-out visits to portal pages go to sign in', async ({ page }) => {
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/overview');
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('a stale session cookie is not enough', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'weche_session', value: 'not-a-real-session', url: baseURL! }]);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('a signed-in person visiting sign in is sent Home', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await page.goto('/sign-in');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('wrong password shows a plain message', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByLabel('Password').fill('not the password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const alert = alertOf(page);
    await expect(alert).toContainText('That email address and password do not match');
    // Focus moves to the message so it is read out and keyboard users start from it.
    await expect(page.locator('[tabindex="-1"]:focus')).toContainText('do not match');
  });

  test('the reset link leads to honest contact-the-secretary text', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByRole('link', { name: 'Forgot your password?' }).click();
    await expect(page).toHaveURL(/\/reset$/);
    await expect(page.getByText('To reset your password, please contact the foundation secretary.')).toBeVisible();
    await page.getByRole('link', { name: 'Back to sign in' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('the code page without a first step sends the person back to sign in', async ({ page }) => {
    await page.goto('/sign-in/code');
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('"Start again" goes back to sign in', async ({ page }) => {
    await passwordStep(page, 'member@example.test');
    await page.getByRole('link', { name: 'Start again' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});

test.describe('wrong codes and the lock', () => {
  test('five wrong codes lock sign-in with a time, and a correct code during the lock is still refused', async ({ page }) => {
    await passwordStep(page, 'member@example.test');
    const real = await latestCode('member@example.test');
    const bad = wrongCode(real);

    for (let i = 0; i < 5; i++) {
      await enterCode(page, bad);
      await expect(alertOf(page)).toContainText('That code is not right');
    }
    // The fifth wrong code starts the lock; the next try is told so, with the time.
    await enterCode(page, bad);
    await expect(alertOf(page)).toContainText(/Too many tries\. For your safety, sign-in is paused\. You can try again at \d\d:\d\d\./);

    await enterCode(page, real);
    await expect(alertOf(page)).toContainText(/You can try again at \d\d:\d\d\./);
    await expect(page).toHaveURL(/\/sign-in\/code$/);

    // The password step is refused too while locked.
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(alertOf(page)).toContainText(/You can try again at \d\d:\d\d\./);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});

test.describe('keyboard and sign out', () => {
  test('sign-in works with the keyboard alone', async ({ page }) => {
    await page.goto('/sign-in');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Email address')).toBeFocused();
    await page.keyboard.type('member@example.test');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password')).toBeFocused();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter'); // Enter in the password field submits
    await expect(page).toHaveURL(/\/sign-in\/code$/);

    // The code field already has focus on the new step.
    await expect(page.getByLabel('6-digit code')).toBeFocused();
    await page.keyboard.type(await latestCode('member@example.test'));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('the skip link jumps to the main content', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await page.goto('/home'); // a fresh page, so Tab starts from the top
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
  });

  test('signing out returns to sign in and protects Home again', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goBack();
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});

test.describe('accessibility (axe in a real browser, colour contrast on)', () => {
  test('sign in, including its error message', async ({ page }) => {
    await page.goto('/sign-in');
    await expectNoAxeViolations(page);
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByLabel('Password').fill('wrong');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(alertOf(page)).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('code page, including its error message', async ({ page }) => {
    await passwordStep(page, 'member@example.test');
    await expectNoAxeViolations(page);
    await enterCode(page, wrongCode(await latestCode('member@example.test')));
    await expect(alertOf(page)).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('reset and no-access pages', async ({ page }) => {
    await page.goto('/reset');
    await expectNoAxeViolations(page);
    await page.goto('/403');
    await expectNoAxeViolations(page);
  });

  test('Home in the family shell and Overview in the committee shell', async ({ page }) => {
    await signInAs(page, 'both@example.test');
    await expect(page.getByRole('link', { name: 'Open committee portal' })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole('link', { name: 'Open committee portal' }).click();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('sidebar focus ring is visible against the sidebar', async ({ page }) => {
    await signInAs(page, 'both@example.test');
    const link = page.getByRole('link', { name: 'Open committee portal' });
    for (let i = 0; i < 10 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const color = await link.evaluate((el) => getComputedStyle(el).outlineColor);
    expect(color).toBe('rgb(143, 199, 168)'); // --color-border-focus-sidebar (family)
  });
});

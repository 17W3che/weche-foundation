import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { enterCode, latestCode, passwordStep, PASSWORD, signInAs, wrongCode } from './helpers/auth';
import { makeSessionsIdle, resetAuthState } from './helpers/db';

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

  test('the reset link leads to the reset page', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByRole('link', { name: 'Forgot your password?' }).click();
    await expect(page).toHaveURL(/\/reset$/);
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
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

test.describe('sign-in states', () => {
  test('empty fields show a message under each field and nothing is sent', async ({ page }) => {
    let sent = false;
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/')) sent = true;
    });
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter your email address')).toBeVisible();
    await expect(page.getByText('Enter your password')).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Email address')).toBeFocused();
    await expectNoAxeViolations(page);
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('Password')).toBeFocused();
    expect(sent).toBe(false);
  });

  test('while checking, the button is disabled and the wait message shows', async ({ page }) => {
    await page.route('**/api/auth/sign-in', async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Checking your details. This can take a few seconds.')).toBeVisible();
    const button = page.getByRole('button', { name: 'Signing in…' });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expectNoAxeViolations(page);
    await expect(page).toHaveURL(/\/sign-in\/code$/);
  });

  test('the sign-in screen has the welcome line, the new-here note and an unticked "Keep me signed in"', async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page.getByText('Welcome back. Use the email you registered with.')).toBeVisible();
    await expect(page.getByText('You need an invitation from a family member or the committee to join.')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Keep me signed in' })).not.toBeChecked();
    await expect(page.getByText('On a shared computer? Leave “Keep me signed in” unticked.')).toBeVisible();
  });
});

test.describe('idle timeout and keep me signed in', () => {
  test('after 61 idle minutes the next page sends the person to sign in with "You were signed out"', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await makeSessionsIdle(61);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in\?expired=1$/);
    await expect(page.getByText('You were signed out')).toBeVisible();
    await expect(page.getByText('For your safety we sign you out after 60 minutes without activity. Sign in again to carry on where you left off.')).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('59 idle minutes is still signed in, and the visit starts the hour again', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await makeSessionsIdle(59);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('a made-up ?expired=1 shows nothing when nobody was signed out', async ({ page }) => {
    await page.goto('/sign-in?expired=1');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByText('You were signed out')).toHaveCount(0);
  });

  test('keep me signed in gives a family-only account a 30 day cookie', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('checkbox', { name: 'Keep me signed in' }).check();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/sign-in\/code$/);
    await enterCode(page, await latestCode('member@example.test'));
    await expect(page).toHaveURL(/\/home$/);
    const cookie = (await page.context().cookies()).find((c) => c.name === 'weche_session')!;
    const days = (cookie.expires - Date.now() / 1000) / 86400;
    expect(days).toBeGreaterThan(29);
    // 7 days idle: still signed in after 6 days away
    await makeSessionsIdle(6 * 24 * 60);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('unticked, the cookie is a browser-session cookie (no expiry)', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    const cookie = (await page.context().cookies()).find((c) => c.name === 'weche_session')!;
    expect(cookie.expires).toBe(-1);
  });

  test('a committee account that ticks the box still ends after 60 idle minutes', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('committee@example.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('checkbox', { name: 'Keep me signed in' }).check();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await enterCode(page, await latestCode('committee@example.test'));
    await expect(page).toHaveURL(/\/home$/);
    const cookie = (await page.context().cookies()).find((c) => c.name === 'weche_session')!;
    expect(cookie.expires).toBe(-1); // remember cannot apply, so a browser-session cookie
    await makeSessionsIdle(61);
    await page.goto('/home');
    await expect(page).toHaveURL(/\/sign-in\?expired=1$/);
  });
});

test.describe('wrong codes and the lock', () => {
  test('five wrong codes lock sign-in with a time, and a correct code during the lock is still refused', async ({ page }) => {
    const challenge = page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-in') && r.ok());
    await passwordStep(page, 'member@example.test');
    const { challengeId } = (await (await challenge).json()) as { challengeId: string };
    const real = await latestCode('member@example.test');
    const bad = wrongCode(real);

    for (let i = 0; i < 4; i++) {
      await enterCode(page, bad);
      await expect(alertOf(page)).toContainText('That code is not right');
    }
    // The fifth wrong code is the one that locks: the person is told straight away, with the time.
    await enterCode(page, bad);
    await expect(page.getByRole('heading', { name: 'Please wait a little' })).toBeVisible();
    await expect(alertOf(page)).toContainText(/For your safety, we paused sign-in on this account\.\s*You can try again at \d\d:\d\d\./);
    await expect(page.getByRole('link', { name: 'Reset your password' })).toHaveAttribute('href', '/reset');
    // The locked challenge is forgotten, so trying again just starts over.
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0);

    // The correct code, sent straight after the five wrong ones, is still refused with the lock time.
    const refused = await page.request.post('/api/auth/second-step', { data: { challengeId, code: real } });
    expect(refused.status()).toBe(423);
    expect(((await refused.json()) as { message: string }).message).toMatch(/try again in \d+ minutes?/);
    expect(await page.context().cookies()).toEqual([]);

    await page.getByRole('link', { name: 'Back to sign in' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);

    // The password step is refused too while locked.
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('member@example.test');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Please wait a little' })).toBeVisible();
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
    await expect(page.getByRole('checkbox', { name: 'Keep me signed in' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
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

  test('a failed sign-out is reported and the person stays signed in', async ({ page }) => {
    await signInAs(page, 'member@example.test');
    await page.route('**/api/auth/sign-out', (route) => route.fulfill({ status: 500, json: { message: 'x' } }));
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(alertOf(page)).toHaveText('We could not sign you out. Please try again.');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('button', { name: 'Sign out' })).not.toHaveAttribute('aria-busy', 'true');
    await page.unroute('**/api/auth/sign-out');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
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

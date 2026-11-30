import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { OnboardingShell } from '@/app/(join)/_lib/OnboardingShell';
import { CreateAccountForm, type AccountState } from '@/app/(join)/join/account/CreateAccountForm';
import { EmailCodeForm, type CodeState } from '@/app/(join)/join/email/EmailCodeForm';
import { formatCountdown } from '@/app/(join)/_lib/countdown';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

afterEach(() => vi.useRealTimers());

describe('OnboardingShell', () => {
  it('shows the five steps with the current one marked, and passes axe', async () => {
    const { container } = render(
      <OnboardingShell step="account">
        <h1>Create your account</h1>
      </OnboardingShell>,
    );
    const nav = screen.getByRole('navigation', { name: 'Progress' });
    const items = within(nav).getAllByRole('listitem');
    expect(items.map((li) => li.textContent?.replace(/^\d/, ''))).toEqual([
      expect.stringContaining('Your account'),
      expect.stringContaining('Your family'),
      expect.stringContaining('Household'),
      expect.stringContaining('Preferences'),
      expect.stringContaining('Confirmation'),
    ]);
    expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain('Your account');
    expect(screen.queryByRole('button', { name: 'Save and finish later' })).toBeNull();
    expect(screen.getByRole('main')).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('offers "Save and finish later" with the Figma modal text when there is something to save', async () => {
    const save = vi.fn();
    const { container } = render(
      <OnboardingShell step="family" saveFor={{ email: 'amina@example.com', action: save }}>
        <h1>Find your place</h1>
      </OnboardingShell>,
    );
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain('Your family');
    await userEvent.click(screen.getByRole('button', { name: 'Save and finish later' }));
    const dialog = screen.getByRole('dialog', { name: 'Save and finish later?' });
    expect(dialog.textContent).toContain(
      'We saved what you have entered. We will email a link to amina@example.com so you can carry on. The link works for 14 days.',
    );
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep going' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save and finish later' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save and sign out' })).toBeTruthy();
  });
});

describe('CreateAccountForm', () => {
  const idle: AccountState = { status: 'idle' };

  it('ticks the password checklist as the person types', async () => {
    render(<CreateAccountForm action={vi.fn()} initial={idle} />);
    const rules = () => screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(rules()).toEqual(['Not yet: At least 10 characters', 'Not yet: Not a common password', 'Not yet: Different from your name and email']);
    await userEvent.type(screen.getByLabelText('First name'), 'Amina');
    await userEvent.type(screen.getByLabelText('Password'), 'amina-river-stones');
    expect(rules()).toEqual(['Done: At least 10 characters', 'Done: Not a common password', 'Not yet: Different from your name and email']);
    await userEvent.clear(screen.getByLabelText('Password'));
    await userEvent.type(screen.getByLabelText('Password'), 'blue-river-stones-9');
    expect(rules()).toEqual(['Done: At least 10 characters', 'Done: Not a common password', 'Done: Different from your name and email']);
  });

  it('shows the error state: summary, field messages, kept values; passes axe', async () => {
    const state: AccountState = {
      status: 'invalid',
      fields: { firstName: 'Enter your first name as in the family records', email: 'Use the email address your invitation was sent to' },
      values: { firstName: '', lastName: 'Wexample', email: 'amina@example.com' },
    };
    const { container } = render(<CreateAccountForm action={vi.fn()} initial={state} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Fix 2 things to continue');
    expect(screen.getByLabelText('First name').getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).toContain('Enter your first name as in the family records');
    expect(container.textContent).toContain('Use the email address your invitation was sent to');
    expect((screen.getByLabelText('Email address') as HTMLInputElement).value).toBe('amina@example.com');
    expect((screen.getByLabelText('Last name') as HTMLInputElement).value).toBe('Wexample');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the neutral message for an address that may have an account', () => {
    render(<CreateAccountForm action={vi.fn()} initial={{ status: 'exists' }} />);
    expect(screen.getByRole('alert').textContent).toContain('You may already have an account. Try signing in or resetting your password.');
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
    expect(screen.getByRole('link', { name: 'Reset your password' }).getAttribute('href')).toBe('/reset');
  });
});

describe('EmailCodeForm', () => {
  const props = { email: 'amina@example.com', resendInSeconds: 42, confirm: vi.fn(), resend: vi.fn() };

  it('formats the resend countdown', () => {
    expect(formatCountdown(42)).toBe('0:42');
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(5)).toBe('0:05');
  });

  it('shows the address, the code field and the countdown; passes axe', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { container } = render(<EmailCodeForm {...props} initial={{ status: 'idle' }} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Check your email');
    expect(container.textContent).toContain('We sent a 6-digit code to amina@example.com');
    expect(screen.getByLabelText('6-digit code')).toBeTruthy();
    expect(container.textContent).toContain('Send a new code in 0:42');
    await act(async () => {
      vi.advanceTimersByTime(42_000);
    });
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows a wrong-code message and the paused state', () => {
    const failed: CodeState = { status: 'error', message: 'That code is not right. You have 4 tries left.' };
    const { unmount } = render(<EmailCodeForm {...props} initial={failed} />);
    expect(screen.getByRole('alert').textContent).toContain('That code is not right. You have 4 tries left.');
    unmount();
    render(<EmailCodeForm {...props} initial={{ status: 'locked', until: new Date(2026, 11, 1, 14, 20).toISOString() }} />);
    expect(screen.getByRole('alert').textContent).toContain('You can try again at 14:20.');
    expect(screen.queryByLabelText('6-digit code')).toBeNull();
  });
});

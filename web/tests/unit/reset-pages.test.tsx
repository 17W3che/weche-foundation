import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import ResetDonePage from '@/app/(public)/reset/done/page';
import { NewPasswordForm } from '@/app/(public)/reset/new/[token]/NewPasswordForm';
import { ResetRequestForm } from '@/app/(public)/reset/ResetRequestForm';
import { SentView } from '@/app/(public)/reset/sent/SentView';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

const push = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace, refresh: vi.fn() }) }));

const EMAIL_KEY = 'weche.reset.email';
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  push.mockClear();
  replace.mockClear();
});

describe('reset request page', () => {
  it('asks for an email address (no phone) and has no axe violations', async () => {
    const { container } = render(<ResetRequestForm />);
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeTruthy();
    expect(screen.getByLabelText('Email address')).toBeTruthy();
    expect(container.textContent).not.toMatch(/phone/i);
    expect(container.textContent).toContain('For your safety we show the same message whether or not the account exists.');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('posts the email, remembers it in this tab only and goes to the sent page', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { status: 'sent', message: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<ResetRequestForm />);
    await userEvent.type(screen.getByLabelText('Email address'), '  amina@example.com ');
    await userEvent.click(screen.getByRole('button', { name: 'Send the link' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/reset/sent'));
    expect(fetchMock).toHaveBeenCalledWith('/api/reset/request', expect.objectContaining({ body: JSON.stringify({ email: 'amina@example.com' }) }));
    expect(sessionStorage.getItem(EMAIL_KEY)).toBe('amina@example.com');
    expect(localStorage.length).toBe(0);
  });

  it('asks for the address when it is empty and sends nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<ResetRequestForm />);
    await userEvent.click(screen.getByRole('button', { name: 'Send the link' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Please enter your email address.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('reset sent page', () => {
  it('shows the typed address, the 30-minute note and a resend button; no axe violations', async () => {
    sessionStorage.setItem(EMAIL_KEY, 'amina@example.com');
    const { container } = render(<SentView />);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(container.textContent).toContain('If there is an account for amina@example.com, we have sent a link to reset the password. It works for 30 minutes.');
    expect(container.textContent).toContain('Nothing arrived? Check spam, then:');
    expect(screen.getByRole('button', { name: 'Resend the email' })).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('resends and says so', async () => {
    sessionStorage.setItem(EMAIL_KEY, 'amina@example.com');
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { status: 'sent', message: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SentView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resend the email' }));
    expect(await screen.findByText('We sent the email again.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/reset/request', expect.objectContaining({ body: JSON.stringify({ email: 'amina@example.com' }) }));
  });

  it('goes back to the form when there is no remembered address', async () => {
    render(<SentView />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/reset'));
  });
});

describe('choose a new password page', () => {
  const rule = (name: string) => screen.getByText(name).closest('li')!;

  it('ticks the rules off live and has no axe violations', async () => {
    const { container } = render(<NewPasswordForm token="t" />);
    expect(rule('At least 10 characters').textContent).toContain('Not yet');
    await userEvent.type(screen.getByLabelText('New password'), 'a-fresh-password-9');
    expect(rule('At least 10 characters').textContent).toContain('Done');
    expect(rule('Not a common password').textContent).toContain('Done');
    expect(rule('The two passwords match').textContent).toContain('Not yet');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-fresh-password-9');
    expect(rule('The two passwords match').textContent).toContain('Done');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('does not tick "not common" for a common password', async () => {
    render(<NewPasswordForm token="t" />);
    await userEvent.type(screen.getByLabelText('New password'), 'Password123');
    expect(rule('Not a common password').textContent).toContain('Not yet');
  });

  it('will not send until all three rules are met', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<NewPasswordForm token="t" />);
    await userEvent.type(screen.getByLabelText('New password'), 'a-fresh-password-9');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'something-else-1');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the token and password in the body, then goes to the done page', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<NewPasswordForm token="the-token" />);
    await userEvent.type(screen.getByLabelText('New password'), 'a-fresh-password-9');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-fresh-password-9');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/reset/done'));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/reset/complete',
      expect.objectContaining({ body: JSON.stringify({ token: 'the-token', password: 'a-fresh-password-9' }) }),
    );
  });

  it('shows the neutral message and a way to ask again when the link is no good', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(400, { status: 'invalid', message: 'This link has expired or has already been used. Please ask for a new one.' })));
    render(<NewPasswordForm token="old" />);
    await userEvent.type(screen.getByLabelText('New password'), 'a-fresh-password-9');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-fresh-password-9');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect((await screen.findByRole('alert')).textContent).toContain('expired or has already been used');
    expect(screen.getByRole('link', { name: 'Ask for a new link' }).getAttribute('href')).toBe('/reset');
  });
});

describe('password changed page', () => {
  it('says so and links to sign in; no axe violations', async () => {
    const { container } = render(<ResetDonePage />);
    expect(screen.getByRole('heading', { name: 'Password changed' })).toBeTruthy();
    expect(container.textContent).toContain('You can sign in with your new password now. We signed you out of other devices for safety.');
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
    expect(await axe(container)).toHaveNoViolations();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { CodeForm } from '@/app/(public)/sign-in/code/CodeForm';
import { ExpiredNotice } from '@/app/(public)/sign-in/ExpiredNotice';
import { SignInForm } from '@/app/(public)/sign-in/SignInForm';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

const push = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace, refresh: vi.fn() }) }));

const read = vi.fn();
vi.mock('@/modules/identity/currentSession', () => ({ currentSessionRead: () => read() }));

const CHALLENGE = '11111111-1111-4111-8111-111111111111';
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  push.mockClear();
  replace.mockClear();
  read.mockReset();
});

describe('sign-in screen copy', () => {
  it('has the welcome line, the new-here note, an unticked "Keep me signed in" and no axe violations', async () => {
    const { container } = render(<SignInForm />);
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(container.textContent).toContain('Welcome back. Use the email you registered with.');
    expect(container.textContent).toContain('New here?');
    expect(container.textContent).toContain('You need an invitation from a family member or the committee to join.');
    expect(container.textContent).toContain('On a shared computer? Leave “Keep me signed in” unticked.');
    const box = screen.getByRole('checkbox', { name: 'Keep me signed in' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.getAttribute('aria-describedby')).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('sign-in field validation', () => {
  it('shows "Enter your password" under an empty password, marks it invalid and does not call the server', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email address'), 'amina@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const password = screen.getByLabelText('Password');
    expect(password.getAttribute('aria-invalid')).toBe('true');
    const describedBy = password.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)?.textContent).toBe('Enter your password');
    expect(screen.getByLabelText('Email address').getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(password);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows "Enter your email address" for an empty email, and both messages when both are empty', async () => {
    vi.stubGlobal('fetch', vi.fn());
    render(<SignInForm />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const email = screen.getByLabelText('Email address');
    expect(document.getElementById(email.getAttribute('aria-describedby')!)?.textContent).toBe('Enter your email address');
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(email);
  });

  it('treats a spaces-only email as empty', async () => {
    vi.stubGlobal('fetch', vi.fn());
    render(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email address'), '   ');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email address').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('sign-in loading state', () => {
  it('says it is checking, disables the button and marks it busy while the server answers', async () => {
    let finish!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((resolve) => (finish = resolve))));
    const { container } = render(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email address'), 'amina@example.test');
    await userEvent.type(screen.getByLabelText('Password'), 'a-long-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const status = await screen.findByText('Checking your details. This can take a few seconds.');
    expect(status.closest('[role="status"]')).toBeTruthy();
    const button = screen.getByRole('button', { name: /Signing in/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(await axe(container)).toHaveNoViolations();
    finish(reply(401, { status: 'failed', message: 'That email address and password do not match.' }));
    await waitFor(() => expect(screen.queryByText('Checking your details. This can take a few seconds.')).toBeNull());
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Keep me signed in', () => {
  it('is carried to the second step: kept for this tab, sent with the code, then forgotten', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { status: 'second_step', challengeId: CHALLENGE, message: 'x' })));
    render(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email address'), 'amina@example.test');
    await userEvent.type(screen.getByLabelText('Password'), 'a-long-password');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Keep me signed in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/sign-in/code'));

    const second = vi.fn().mockResolvedValue(reply(200, { status: 'ok', portal: 'family' }));
    vi.stubGlobal('fetch', second);
    render(<CodeForm />);
    await userEvent.type(screen.getByLabelText('6-digit code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(second).toHaveBeenCalled());
    expect(JSON.parse(second.mock.calls[0][1].body as string)).toEqual({ challengeId: CHALLENGE, code: '123456', remember: true });
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  it('sends remember: false when left unticked', async () => {
    sessionStorage.setItem('weche.signin.challenge', CHALLENGE);
    const second = vi.fn().mockResolvedValue(reply(200, { status: 'ok', portal: 'family' }));
    vi.stubGlobal('fetch', second);
    render(<CodeForm />);
    await userEvent.type(screen.getByLabelText('6-digit code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(second).toHaveBeenCalled());
    expect(JSON.parse(second.mock.calls[0][1].body as string).remember).toBe(false);
  });
});

describe('account paused', () => {
  const until = new Date(2026, 10, 29, 14, 20).toISOString();

  it('replaces the form with the paused screen and a link to reset the password', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(423, { status: 'locked', until, message: 'x' })));
    const { container } = render(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email address'), 'amina@example.test');
    await userEvent.type(screen.getByLabelText('Password'), 'a-long-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Please wait a little' })).toBeTruthy();
    expect(container.textContent).toContain('For your safety, we paused sign-in on this account.');
    expect(container.textContent).toContain('You can try again at 14:20.');
    expect(container.textContent).toContain('If you did not try to sign in, reset your password straight away.');
    expect(screen.getByRole('link', { name: 'Reset your password' }).getAttribute('href')).toBe('/reset');
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });

  it('shows the same screen when the lock starts on the code page', async () => {
    sessionStorage.setItem('weche.signin.challenge', CHALLENGE);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(423, { status: 'locked', until, message: 'x' })));
    render(<CodeForm />);
    await userEvent.type(screen.getByLabelText('6-digit code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Please wait a little' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Reset your password' }).getAttribute('href')).toBe('/reset');
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe('/sign-in');
  });
});

describe('session expired notice', () => {
  const run = async (expired: string | undefined) => {
    const node = await ExpiredNotice({ searchParams: Promise.resolve(expired ? { expired } : {}) });
    return render(<>{node}</>);
  };

  it('says "You were signed out" when the link says so and the session really sat idle', async () => {
    read.mockResolvedValue({ status: 'expired' });
    const { container } = await run('1');
    expect(screen.getByText('You were signed out')).toBeTruthy();
    expect(container.textContent).toContain('For your safety we sign you out after 60 minutes without activity. Sign in again to carry on where you left off.');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows nothing for a made-up ?expired=1 when no idle session exists', async () => {
    read.mockResolvedValue({ status: 'none' });
    const { container } = await run('1');
    expect(container.textContent).toBe('');
  });

  it('shows nothing without the flag, even for an idle session', async () => {
    read.mockResolvedValue({ status: 'expired' });
    const { container } = await run(undefined);
    expect(container.textContent).toBe('');
  });
});

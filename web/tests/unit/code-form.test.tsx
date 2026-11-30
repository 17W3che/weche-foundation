import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CodeForm } from '@/app/(public)/sign-in/code/CodeForm';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }) }));

const KEY = 'weche.signin.challenge';
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => sessionStorage.setItem(KEY, '11111111-1111-4111-8111-111111111111'));
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  replace.mockClear();
});

async function submit(code = '123456') {
  await userEvent.type(screen.getByLabelText('6-digit code'), code);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('CodeForm landing', () => {
  it('goes to / for a member and to /join for an applicant', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { status: 'ok', portal: 'family' })));
    const first = render(<CodeForm />);
    await submit();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    first.unmount();
    replace.mockClear();
    sessionStorage.setItem(KEY, '11111111-1111-4111-8111-111111111111');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { status: 'ok', portal: 'join' })));
    render(<CodeForm />);
    await submit();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/join'));
  });
});

describe('CodeForm challenge handling', () => {
  it('keeps the challenge after a wrong code so the person can try again', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(401, { status: 'failed', message: 'That code is not right.' })));
    render(<CodeForm />);
    await submit();
    expect((await screen.findByRole('alert')).textContent).toContain('That code is not right.');
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
  });

  it('forgets the challenge when the account is locked and shows the time', async () => {
    const until = new Date(2026, 10, 29, 14, 20).toISOString();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(423, { status: 'locked', until, message: 'x' })));
    render(<CodeForm />);
    await submit();
    expect((await screen.findByRole('alert')).textContent).toContain('You can try again at 14:20.');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('forgets the challenge when the code has expired', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(400, { status: 'expired', message: 'That code has expired. Please sign in again to get a new code.' })));
    render(<CodeForm />);
    await submit();
    await screen.findByRole('alert');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

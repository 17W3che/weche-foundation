import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SignOutButton } from '@/ui/SignOutButton';

const replace = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh, push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  replace.mockClear();
  refresh.mockClear();
});

describe('SignOutButton', () => {
  it('goes to /sign-in only after the server confirms', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/sign-in'));
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/sign-out', expect.objectContaining({ method: 'POST' }));
  });

  it.each([
    ['a 500 reply', () => vi.fn().mockResolvedValue(new Response('{}', { status: 500 }))],
    ['a 403 reply', () => vi.fn().mockResolvedValue(new Response('{}', { status: 403 }))],
    ['a network error', () => vi.fn().mockRejectedValue(new TypeError('network'))],
  ])('on %s shows a plain message, re-enables the button and does not navigate', async (_name, make) => {
    vi.stubGlobal('fetch', make());
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alert')).textContent).toBe('We could not sign you out. Please try again.');
    const button = screen.getByRole('button', { name: 'Sign out' });
    expect(button.getAttribute('aria-busy')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('clears the message when the next try succeeds', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 500 })).mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/sign-in'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

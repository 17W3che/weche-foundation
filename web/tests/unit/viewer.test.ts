import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect:${to}`);
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string): never => {
    throw new Redirect(to);
  },
}));

const session = vi.fn();
vi.mock('@/modules/identity/currentSession', () => ({ currentSession: () => session() }));
const membership = vi.fn();
vi.mock('@/modules/identity/membership', () => ({ membershipFor: (...a: unknown[]) => membership(...a) }));
vi.mock('@/modules/people/lookup', () => ({
  personForAccount: async () => ({ personId: 'p1', familyId: 'f1' }),
}));
vi.mock('@/db/client', () => ({ db: {} }));

import { requireViewer } from '@/modules/identity/viewer';

const base = { accountId: 'a1', email: 'x@example.test', createdAt: new Date(), expiresAt: new Date() };

async function redirectOf(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    if (e instanceof Redirect) return e.to;
    throw e;
  }
}

beforeEach(() => {
  session.mockReset();
  membership.mockReset();
});

describe('requireViewer', () => {
  it('sends signed-out people to /sign-in', async () => {
    session.mockResolvedValue(null);
    expect(await redirectOf(() => requireViewer('family'))).toBe('/sign-in');
  });

  it('sends people without the portal to /403', async () => {
    session.mockResolvedValue({ ...base, roles: ['member'] });
    membership.mockResolvedValue('approved');
    expect(await redirectOf(() => requireViewer('committee'))).toBe('/403');
  });

  it('sends a member whose request is submitted to /join', async () => {
    session.mockResolvedValue({ ...base, roles: ['member'] });
    membership.mockResolvedValue('submitted');
    expect(await redirectOf(() => requireViewer('family'))).toBe('/join');
  });

  it('does not send a committee account to /join, whatever the membership', async () => {
    session.mockResolvedValue({ ...base, roles: ['committee'] });
    membership.mockResolvedValue('none');
    expect(await redirectOf(() => requireViewer('family'))).toBeNull();
    expect(await redirectOf(() => requireViewer('committee'))).toBeNull();
  });

  it('returns the viewer for an approved member', async () => {
    session.mockResolvedValue({ ...base, roles: ['member'] });
    membership.mockResolvedValue('approved');
    expect(await requireViewer('family')).toEqual({
      accountId: 'a1',
      email: 'x@example.test',
      roles: ['member'],
      personId: 'p1',
      familyId: 'f1',
      membership: 'approved',
    });
  });
});

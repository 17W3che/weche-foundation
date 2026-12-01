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
// `session` resolves to a session, null (signed out) or 'expired' (signed out after sitting idle).
vi.mock('@/modules/identity/currentSession', () => ({
  currentSessionRead: async () => {
    const value = await session();
    if (value === 'expired') return { status: 'expired' };
    return value ? { status: 'active', session: value } : { status: 'none' };
  },
}));
const membership = vi.fn();
const request = vi.fn();
vi.mock('@/modules/identity/membership', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/identity/membership')>()),
  membershipFor: (...a: unknown[]) => membership(...a),
  requestFor: (...a: unknown[]) => request(...a),
}));
vi.mock('@/modules/people/lookup', () => ({
  personForAccount: async () => ({ personId: 'p1', familyId: 'f1' }),
}));
vi.mock('@/db/client', () => ({ db: {} }));
const welcome = vi.fn();
vi.mock('@/modules/onboarding/decisions', () => ({ welcomeState: (...a: unknown[]) => welcome(...a) }));

import { requireApplicant, requireNewMember, requireViewer } from '@/modules/identity/viewer';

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
  request.mockReset();
  welcome.mockReset();
  welcome.mockResolvedValue({ status: 'none' });
});

describe('requireViewer', () => {
  it('sends signed-out people to /sign-in', async () => {
    session.mockResolvedValue(null);
    expect(await redirectOf(() => requireViewer('family'))).toBe('/sign-in');
  });

  it('sends a person whose session sat idle to /sign-in?expired=1', async () => {
    session.mockResolvedValue('expired');
    expect(await redirectOf(() => requireViewer('family'))).toBe('/sign-in?expired=1');
    expect(await redirectOf(() => requireViewer('committee'))).toBe('/sign-in?expired=1');
  });

  it('sends an applicant with no role to /join, from either portal', async () => {
    session.mockResolvedValue({ ...base, roles: [] });
    for (const state of ['draft', 'submitted', 'question', 'rejected']) {
      membership.mockResolvedValue(state);
      expect(await redirectOf(() => requireViewer('family'))).toBe('/join');
      expect(await redirectOf(() => requireViewer('committee'))).toBe('/join');
    }
  });

  it('sends an account with no role and no request to /403', async () => {
    session.mockResolvedValue({ ...base, roles: [] });
    membership.mockResolvedValue('none');
    expect(await redirectOf(() => requireViewer('family'))).toBe('/403');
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

describe('requireApplicant', () => {
  const draft = { id: 'r1', status: 'draft', currentStep: 3, invitationId: 'i1' };

  it('sends signed-out people to /sign-in, and idle ones to /sign-in?expired=1', async () => {
    session.mockResolvedValue(null);
    expect(await redirectOf(() => requireApplicant())).toBe('/sign-in');
    session.mockResolvedValue('expired');
    expect(await redirectOf(() => requireApplicant())).toBe('/sign-in?expired=1');
  });

  it('sends approved people Home and people with no request to /403', async () => {
    session.mockResolvedValue({ ...base, roles: ['member'] });
    membership.mockResolvedValue('approved');
    expect(await redirectOf(() => requireApplicant())).toBe('/home');
    session.mockResolvedValue({ ...base, roles: [] });
    membership.mockResolvedValue('none');
    expect(await redirectOf(() => requireApplicant())).toBe('/403');
  });

  it('returns the applicant for an open request (draft, submitted, question)', async () => {
    session.mockResolvedValue({ ...base, roles: [] });
    for (const state of ['draft', 'submitted', 'question']) {
      membership.mockResolvedValue(state);
      request.mockResolvedValue({ ...draft, status: state });
      expect(await requireApplicant()).toEqual({ accountId: 'a1', email: 'x@example.test', membership: state, request: { ...draft, status: state } });
    }
  });

  it('lets a rejected person in only where the page allows it (the waiting page), else /join', async () => {
    session.mockResolvedValue({ ...base, roles: [] });
    membership.mockResolvedValue('rejected');
    request.mockResolvedValue({ ...draft, status: 'rejected' });
    expect(await redirectOf(() => requireApplicant())).toBe('/join');
    expect(await redirectOf(() => requireApplicant({ allow: ['submitted', 'question', 'rejected'] }))).toBeNull();
  });

  it('sends a submitted person away from a draft-only page to /join', async () => {
    session.mockResolvedValue({ ...base, roles: [] });
    membership.mockResolvedValue('submitted');
    request.mockResolvedValue({ ...draft, status: 'submitted' });
    expect(await redirectOf(() => requireApplicant({ allow: ['draft'] }))).toBe('/join');
  });
});

describe('the one-time welcome', () => {
  it('requireApplicant sends a member approved moments ago to /join/welcome, and Home once it was seen', async () => {
    session.mockResolvedValue({ ...base, roles: ['member'] });
    membership.mockResolvedValue('approved');
    welcome.mockResolvedValue({ status: 'pending', firstName: 'Amina' });
    expect(await redirectOf(() => requireApplicant())).toBe('/join/welcome');
    welcome.mockResolvedValue({ status: 'seen' });
    expect(await redirectOf(() => requireApplicant())).toBe('/home');
    welcome.mockResolvedValue({ status: 'recent', firstName: 'Amina' });
    expect(await redirectOf(() => requireApplicant())).toBe('/home');
  });

  it('requireNewMember lets in only a member whose welcome is pending', async () => {
    session.mockResolvedValue(null);
    expect(await redirectOf(() => requireNewMember())).toBe('/sign-in');
    session.mockResolvedValue('expired');
    expect(await redirectOf(() => requireNewMember())).toBe('/sign-in?expired=1');
    session.mockResolvedValue({ ...base, roles: [] });
    expect(await redirectOf(() => requireNewMember())).toBe('/join');
    session.mockResolvedValue({ ...base, roles: ['member'] });
    welcome.mockResolvedValue({ status: 'seen' });
    expect(await redirectOf(() => requireNewMember())).toBe('/home');
    welcome.mockResolvedValue({ status: 'none' });
    expect(await redirectOf(() => requireNewMember())).toBe('/home');
    welcome.mockResolvedValue({ status: 'not_approved' });
    expect(await redirectOf(() => requireNewMember())).toBe('/join');
    welcome.mockResolvedValue({ status: 'pending', firstName: 'Amina' });
    expect(await requireNewMember()).toEqual({ accountId: 'a1', firstName: 'Amina' });
    welcome.mockResolvedValue({ status: 'recent', firstName: 'Amina' });
    expect(await requireNewMember()).toEqual({ accountId: 'a1', firstName: 'Amina' });
  });
});

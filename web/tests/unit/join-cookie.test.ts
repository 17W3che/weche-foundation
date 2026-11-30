import { describe, expect, it } from 'vitest';
import { JOIN_COOKIE_MAX_AGE_MS, signJoinCookie, verifyJoinCookie } from '@/modules/invitations/joinCookie';
import { maskEmail } from '@/modules/invitations/maskEmail';
import { isReservedJoinSegment } from '@/modules/invitations/reserved';

const SECRET = 'a-test-secret-that-is-at-least-32-chars-long';
const NOW = new Date('2026-12-01T10:00:00.000Z');
const ID = '3f1c2f0e-6a6e-4a59-9a39-0c1d5f6a7b8c';

describe('join cookie', () => {
  it('round-trips the invitation id', () => {
    const value = signJoinCookie(ID, new Date(NOW.getTime() + 60_000), SECRET, NOW);
    expect(verifyJoinCookie(value, SECRET, NOW)).toBe(ID);
  });

  it('never lasts longer than 14 days even if the invitation does', () => {
    const value = signJoinCookie(ID, new Date(NOW.getTime() + 90 * 86_400_000), SECRET, NOW);
    const later = new Date(NOW.getTime() + JOIN_COOKIE_MAX_AGE_MS + 1000);
    expect(verifyJoinCookie(value, SECRET, later)).toBeNull();
    expect(verifyJoinCookie(value, SECRET, new Date(NOW.getTime() + JOIN_COOKIE_MAX_AGE_MS - 1000))).toBe(ID);
  });

  it('rejects an expired cookie', () => {
    const value = signJoinCookie(ID, new Date(NOW.getTime() + 1000), SECRET, NOW);
    expect(verifyJoinCookie(value, SECRET, new Date(NOW.getTime() + 2000))).toBeNull();
  });

  it('rejects a tampered id, tampered expiry and tampered signature', () => {
    const value = signJoinCookie(ID, new Date(NOW.getTime() + 60_000), SECRET, NOW);
    const [id, exp, sig] = value.split('.');
    expect(verifyJoinCookie(`${id.replace(/.$/, '0')}.${exp}.${sig}`, SECRET, NOW)).toBeNull();
    expect(verifyJoinCookie(`${id}.${Number(exp) + 100000}.${sig}`, SECRET, NOW)).toBeNull();
    expect(verifyJoinCookie(`${id}.${exp}.${sig.replace(/.$/, sig.endsWith('A') ? 'B' : 'A')}`, SECRET, NOW)).toBeNull();
  });

  it('rejects a cookie signed with another secret and malformed values', () => {
    const value = signJoinCookie(ID, new Date(NOW.getTime() + 60_000), SECRET, NOW);
    expect(verifyJoinCookie(value, `${SECRET}-other`, NOW)).toBeNull();
    for (const bad of ['', 'abc', 'a.b', 'a.b.c.d', `${ID}.notanumber.sig`, '.'.repeat(5)]) {
      expect(verifyJoinCookie(bad, SECRET, NOW)).toBeNull();
    }
  });
});

describe('maskEmail', () => {
  it('shows the first letter, bullets and the domain only', () => {
    expect(maskEmail('amina@example.com')).toBe('a•••••@example.com');
    expect(maskEmail('Daniel.Wexample@Mail.example.org')).toBe('d•••••@mail.example.org');
    expect(maskEmail('x@example.com')).toBe('x•••••@example.com');
  });
  it('never shows more of a malformed address', () => {
    expect(maskEmail('nonsense')).toBe('•••••');
  });
});

describe('reserved words', () => {
  it('knows the words under /join that are never tokens', () => {
    for (const w of ['account', 'email', 'family', 'household', 'preferences', 'waiting', 'welcome', 'resume', 'expired']) {
      expect(isReservedJoinSegment(w)).toBe(true);
    }
    expect(isReservedJoinSegment('Account')).toBe(true);
    expect(isReservedJoinSegment('3f1c2f0e')).toBe(false);
  });
});

describe('join request cookie', () => {
  it('round-trips the request id for 14 days and cannot be swapped with the invitation cookie', async () => {
    const { signRequestCookie, verifyRequestCookie, REQUEST_COOKIE_MAX_AGE_MS } = await import('@/modules/invitations/joinCookie');
    const value = signRequestCookie(ID, SECRET, NOW);
    expect(verifyRequestCookie(value, SECRET, NOW)).toBe(ID);
    expect(verifyRequestCookie(value, SECRET, new Date(NOW.getTime() + REQUEST_COOKIE_MAX_AGE_MS - 1000))).toBe(ID);
    expect(verifyRequestCookie(value, SECRET, new Date(NOW.getTime() + REQUEST_COOKIE_MAX_AGE_MS + 1000))).toBeNull();
    expect(verifyJoinCookie(value, SECRET, NOW)).toBeNull();
    expect(verifyRequestCookie(signJoinCookie(ID, new Date(NOW.getTime() + 60_000), SECRET, NOW), SECRET, NOW)).toBeNull();
    expect(verifyRequestCookie(value, 'another-secret-that-is-at-least-32-chars', NOW)).toBeNull();
  });
});

import { createHmac, timingSafeEqual } from 'node:crypto';

/** The cookie that remembers which invitation this browser is joining with. */
export const JOIN_COOKIE = 'weche_join';
export const JOIN_COOKIE_MAX_AGE_MS = 14 * 24 * 3_600_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(`join-cookie:${payload}`).digest('base64url');

/** `<invitation id>.<expiry in unix seconds>.<HMAC-SHA256(AUTH_SECRET)>`. Lasts until the invitation ends, at most 14 days. */
export function signJoinCookie(invitationId: string, invitationExpiresAt: Date, secret: string, now: Date = new Date()): string {
  const expiresMs = Math.min(invitationExpiresAt.getTime(), now.getTime() + JOIN_COOKIE_MAX_AGE_MS);
  const payload = `${invitationId}.${Math.floor(expiresMs / 1000)}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** The invitation id inside a genuine, unexpired cookie value; otherwise null. */
export function verifyJoinCookie(value: string, secret: string, now: Date = new Date()): string | null {
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [id, exp, signature] = parts;
  if (!UUID.test(id) || !/^[0-9]{1,12}$/.test(exp)) return null;
  const expected = Buffer.from(sign(`${id}.${exp}`, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Number(exp) * 1000 > now.getTime() ? id : null;
}

/** AUTH_SECRET, with the same rules as sign-in: at least 32 characters, and not the development placeholder in production. */
export function joinSecret(env: Record<string, string | undefined> = process.env): string {
  const value = env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error('AUTH_SECRET must be set to at least 32 characters');
  if (env.NODE_ENV === 'production' && value.startsWith('dev-only')) throw new Error('AUTH_SECRET is still the development placeholder');
  return value;
}

/** When a cookie signed now for this invitation stops working. */
export function joinCookieExpiresAt(invitationExpiresAt: Date, now: Date = new Date()): Date {
  return new Date(Math.floor(Math.min(invitationExpiresAt.getTime(), now.getTime() + JOIN_COOKIE_MAX_AGE_MS) / 1000) * 1000);
}

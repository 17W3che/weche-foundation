import { cookies } from 'next/headers';
import { headers } from 'next/headers';
import { SESSION_COOKIE } from '@/modules/identity/auth';
import type { SessionTicket } from '@/modules/identity/challenges';
import { JOIN_COOKIE, joinSecret, REQUEST_COOKIE, REQUEST_COOKIE_MAX_AGE_MS, signRequestCookie, verifyRequestCookie } from '@/modules/invitations/joinCookie';

/**
 * Cookies of the join pages. Between step 1 and step 2 there is no session yet: the request being created is
 * remembered in a signed, HttpOnly cookie (`weche_join_request`, 14 days). From step 2 on, the ordinary session
 * cookie is used, exactly as sign-in sets it (browser-session cookie, no "keep me signed in").
 */
const secure = () => process.env.NODE_ENV === 'production';

export async function readRequestCookie(): Promise<string | null> {
  const value = (await cookies()).get(REQUEST_COOKIE)?.value;
  return value ? verifyRequestCookie(value, joinSecret()) : null;
}

export async function setRequestCookie(requestId: string): Promise<void> {
  const now = new Date();
  (await cookies()).set(REQUEST_COOKIE, signRequestCookie(requestId, joinSecret(), now), {
    httpOnly: true,
    sameSite: 'lax',
    secure: secure(),
    path: '/',
    expires: new Date(now.getTime() + REQUEST_COOKIE_MAX_AGE_MS),
  });
}

/** Signs the browser in after an emailed code, and forgets the step-1/2 cookies (the invitation is used up). */
export async function startApplicantSession(session: SessionTicket): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, session.token, { httpOnly: true, sameSite: 'lax', secure: secure(), path: '/' });
  jar.delete(REQUEST_COOKIE);
  jar.delete(JOIN_COOKIE);
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/** Signs out on this browser and forgets every join cookie. */
export async function clearJoinState(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(REQUEST_COOKIE);
  jar.delete(JOIN_COOKIE);
}

/** APP_URL; only in development the address the request came to. Never trust the Host header elsewhere. */
export async function baseUrl(): Promise<string | undefined> {
  if (process.env.APP_URL) return process.env.APP_URL;
  if (process.env.NODE_ENV !== 'development') return undefined;
  const h = await headers();
  const host = h.get('host');
  return host ? `${h.get('x-forwarded-proto') ?? 'http'}://${host}` : undefined;
}

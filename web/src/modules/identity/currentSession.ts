import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { SESSION_COOKIE } from './auth';
import { inspectSession, type SessionInfo, type SessionRead } from './signIn';

/**
 * What this request's cookie is worth: an active session, an idle expiry (so the guard can say "You were signed out"),
 * or nothing. Reads the request cookie, so with cacheComponents it must be called inside a <Suspense> boundary
 * (the route-group layouts do).
 */
export async function currentSessionRead(): Promise<SessionRead> {
  // Make the render dynamic before inspectSession reads the clock (new Date), which Cache Components forbids while prerendering.
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return { status: 'none' };
  return inspectSession(token);
}

/** The signed-in session for this request, or null. */
export async function currentSession(): Promise<SessionInfo | null> {
  const read = await currentSessionRead();
  return read.status === 'active' ? read.session : null;
}

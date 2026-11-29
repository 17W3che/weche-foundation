import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { SESSION_COOKIE } from './auth';
import { readSession, type SessionInfo } from './signIn';

/**
 * The signed-in session for this request, or null. Reads the request cookie, so with
 * cacheComponents it must be called inside a <Suspense> boundary (the route-group layouts do).
 */
export async function currentSession(): Promise<SessionInfo | null> {
  // Make the render dynamic before readSession reads the clock (new Date), which Cache Components forbids while prerendering.
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return readSession(token);
}

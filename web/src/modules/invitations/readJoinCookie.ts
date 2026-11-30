import { cookies } from 'next/headers';
import { JOIN_COOKIE, joinSecret, verifyJoinCookie } from './joinCookie';

/** The invitation id this browser is joining with, or null (no cookie, tampered, or expired). Reads cookies: call inside <Suspense>. */
export async function readJoinCookie(): Promise<string | null> {
  const value = (await cookies()).get(JOIN_COOKIE)?.value;
  return value ? verifyJoinCookie(value, joinSecret()) : null;
}

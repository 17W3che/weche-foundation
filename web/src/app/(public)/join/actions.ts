'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { JOIN_COOKIE, joinCookieExpiresAt, joinSecret, signJoinCookie } from '@/modules/invitations/joinCookie';
import { lookupInvitation } from '@/modules/invitations/invitations';

/**
 * "Create your account": remembers which invitation this browser is joining with in a signed, HttpOnly cookie,
 * then moves on. An invitation that stopped working in the meantime goes to the same expired page as any other.
 */
export async function startJoin(token: string): Promise<void> {
  const found = await lookupInvitation(db, token);
  if (found.state !== 'valid') redirect('/join/expired');
  const now = new Date();
  (await cookies()).set(JOIN_COOKIE, signJoinCookie(found.invitationId, found.expiresAt, joinSecret(), now), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: joinCookieExpiresAt(found.expiresAt, now),
  });
  // TODO(Task 7): /join/account (create your account) is built in Task 7; until then this lands on a 404.
  redirect('/join/account');
}

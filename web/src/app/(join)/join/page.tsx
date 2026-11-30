import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { currentSessionRead } from '@/modules/identity/currentSession';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { readJoinCookie } from '@/modules/invitations/readJoinCookie';
import { emailStepView } from '@/modules/onboarding/requests';
import { readRequestCookie } from '../_lib/joinCookies';

export const instant = false;
export const metadata = { title: 'Join | Weche Platform' };

/**
 * Sends a joining person to where they carry on. Signed in: by request state (the first unfinished step, or the
 * waiting page once sent, also when rejected); approved people go Home. Not signed in yet: the email step when this
 * browser is between step 1 and 2, "Create your account" when it holds an invitation, otherwise sign-in.
 */
export default async function JoinIndex(): Promise<never> {
  const read = await currentSessionRead();
  if (read.status !== 'active') {
    const requestId = await readRequestCookie();
    if (requestId && (await emailStepView(db, requestId))) redirect('/join/email');
    if (await readJoinCookie()) redirect('/join/account');
  }
  const applicant = await requireApplicant({ allow: ['draft', 'submitted', 'question', 'rejected'] });
  redirect(joinPathFor(applicant.request));
}

'use server';

import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { requireApplicant } from '@/modules/identity/viewer';
import { MAX_REPLY, replyToQuestion } from '@/modules/onboarding/submit';
import type { ReplyState } from './ReplyForm';

/**
 * "Send reply". The request is the signed-in applicant's own, never taken from the browser. If the committee has no
 * open question any more (a second tab already replied), the page just reloads to show where things stand.
 */
export async function replyAction(body: string): Promise<ReplyState> {
  const applicant = await requireApplicant({ allow: ['question', 'submitted'] });
  let result: Awaited<ReturnType<typeof replyToQuestion>>;
  try {
    result = await replyToQuestion(db, { requestId: applicant.request.id, body: String(body ?? '').slice(0, MAX_REPLY + 1) });
  } catch {
    return { status: 'error', message: 'We could not send your reply. Please try again in a few minutes.' };
  }
  if (result.status === 'invalid') return { status: 'error', message: `Write your reply, using ${MAX_REPLY} characters or fewer` };
  redirect('/join/waiting');
}

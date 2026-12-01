'use server';

import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { getMailer } from '@/modules/mail/mailer';
import { submitRequest, type SubmitResult } from '@/modules/onboarding/submit';
import type { SendState } from './SendToCommittee';

/**
 * "Send to the committee". The request is the signed-in applicant's own, never taken from the browser. A second click
 * or a second tab finds the request already sent and just goes to the waiting page. If the person they picked has been
 * taken meanwhile, they go back to "find yourself" with the usual message.
 */
export async function sendToCommitteeAction(): Promise<SendState> {
  const applicant = await requireApplicant();
  let result: SubmitResult;
  try {
    result = await submitRequest(db, getMailer(), { requestId: applicant.request.id }, { defer: (sending) => after(sending) });
  } catch {
    return { status: 'error', message: 'We could not send your request. Please try again in a few minutes.' };
  }
  if (result.status === 'taken') redirect('/join/family?taken=1');
  if (result.status === 'incomplete') redirect(joinPathFor(applicant.request));
  redirect('/join/waiting');
}

'use server';

import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { db } from '@/db/client';
import { requireViewer } from '@/modules/identity/viewer';
import { getMailer } from '@/modules/mail/mailer';
import { addPersonForRequest, askQuestion, decide, MAX_DECISION_NOTE, MAX_QUESTION, type DecideResult } from '@/modules/onboarding/decisions';

/**
 * The committee's actions on one request. Each one checks the Committee portal session (requireViewer) and the
 * module checks the committee role again in the database; the actor is always the signed-in account, never a value
 * from the browser. Emails go after the response (after()).
 */

export type ActionState = { status: 'error'; message: string; fields?: Record<string, string> } | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const defer = (sending: Promise<void>) => after(sending);
const TRY_AGAIN = 'That did not work. Please try again in a few minutes.';

const DECIDE_MESSAGES: Partial<Record<DecideResult['status'], string>> = {
  invalid: `Write the reason for the applicant, using ${MAX_DECISION_NOTE} characters or fewer`,
  forbidden: 'Only committee members can decide on membership requests.',
  own_request: 'You cannot decide on your own request.',
  not_submitted: 'This request cannot be decided now. It may be waiting for the applicant (it can only be rejected then), or already decided.',
  already_decided: 'You have already decided on this request.',
  needs_person: 'Add the person record first.',
  account_disabled: 'This applicant\'s account has been disabled, so they cannot be approved. Reject the request or ask an administrator.',
  taken: 'This person is already linked to someone else. Ask the applicant which person they are, or reject the request.',
};

async function decideWith(requestId: string, decision: 'approve' | 'reject', note: string): Promise<ActionState> {
  const viewer = await requireViewer('committee');
  if (!UUID.test(String(requestId ?? ''))) redirect('/overview/requests');
  let result: DecideResult;
  try {
    result = await decide(db, getMailer(), { requestId, committeeAccountId: viewer.accountId, decision, note: String(note ?? '').slice(0, MAX_DECISION_NOTE + 1) }, { defer });
  } catch {
    return { status: 'error', message: TRY_AGAIN };
  }
  const done = result.status === 'recorded' ? 'recorded' : result.status === 'approved' ? 'approved' : result.status === 'rejected' ? 'rejected' : null;
  if (done) redirect(`/overview/requests/${requestId}?done=${done}`);
  return { status: 'error', message: DECIDE_MESSAGES[result.status] ?? TRY_AGAIN };
}

export async function approveAction(requestId: string): Promise<ActionState> {
  return decideWith(requestId, 'approve', '');
}

export async function rejectAction(requestId: string, reason: string): Promise<ActionState> {
  if (String(reason ?? '').trim().length === 0) return { status: 'error', message: 'Write the reason the applicant will read' };
  return decideWith(requestId, 'reject', reason);
}

export async function askAction(requestId: string, body: string): Promise<ActionState> {
  const viewer = await requireViewer('committee');
  if (!UUID.test(String(requestId ?? ''))) redirect('/overview/requests');
  let status: Awaited<ReturnType<typeof askQuestion>>['status'];
  try {
    ({ status } = await askQuestion(db, getMailer(), { requestId, committeeAccountId: viewer.accountId, body: String(body ?? '').slice(0, MAX_QUESTION + 1) }, { defer }));
  } catch {
    return { status: 'error', message: TRY_AGAIN };
  }
  if (status === 'ok') redirect(`/overview/requests/${requestId}?done=asked`);
  if (status === 'invalid') return { status: 'error', message: `Write your question, using ${MAX_QUESTION} characters or fewer` };
  if (status === 'forbidden') return { status: 'error', message: 'Only committee members can ask applicants questions.' };
  return { status: 'error', message: 'A question can only be asked while the request is with the committee, one at a time.' };
}

export async function addPersonAction(requestId: string, _previous: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await requireViewer('committee');
  if (!UUID.test(String(requestId ?? ''))) redirect('/overview/requests');
  const place = String(formData.get('household') ?? 'none');
  let result: Awaited<ReturnType<typeof addPersonForRequest>>;
  try {
    result = await addPersonForRequest(db, {
      requestId,
      committeeAccountId: viewer.accountId,
      firstName: String(formData.get('firstName') ?? '').slice(0, 200),
      lastName: String(formData.get('lastName') ?? '').slice(0, 200),
      bornOn: String(formData.get('bornOn') ?? '').slice(0, 20),
      householdId: place !== 'none' && place !== 'new' ? place : null,
      newHousehold: place === 'new',
    });
  } catch {
    return { status: 'error', message: TRY_AGAIN };
  }
  if (result.status === 'ok') redirect(`/overview/requests/${requestId}?done=added`);
  if (result.status === 'invalid') return { status: 'error', message: 'Check the details below.', fields: result.fields };
  if (result.status === 'forbidden') return { status: 'error', message: 'Only committee members can add people.' };
  return { status: 'error', message: 'A person can no longer be added to this request.' };
}

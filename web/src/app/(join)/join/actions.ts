'use server';

import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { db } from '@/db/client';
import { currentSession } from '@/modules/identity/currentSession';
import { MAX_EMAIL, MAX_PASSWORD, MAX_TOKEN } from '@/modules/identity/limits';
import { requestFor } from '@/modules/identity/membership';
import { revokeSession } from '@/modules/identity/signIn';
import { readJoinCookie } from '@/modules/invitations/readJoinCookie';
import { getMailer } from '@/modules/mail/mailer';
import {
  confirmEmail,
  finishResume,
  resendEmailCode,
  saveAndFinishLater,
  startOnboarding,
  startResume,
  type CodeResult,
  type SendResult,
} from '@/modules/onboarding/requests';
import { MAX_NAME } from '@/modules/onboarding/steps';
import type { AccountState } from './account/CreateAccountForm';
import type { CodeState, ResendState } from './email/EmailCodeForm';
import { baseUrl, clearJoinState, readRequestCookie, sessionToken, setRequestCookie, startApplicantSession } from '../_lib/joinCookies';

/**
 * Server actions of the join pages. They rely on Next's server action defaults: POST only, an Origin that must
 * match the Host (Next refuses cross-site action calls), and unguessable action ids. Every input is read as a
 * string with a length cap; who the person is comes only from signed cookies or the session, never the form.
 * Emails go out after the response, through `after`.
 */

const defer = (sending: Promise<void>) => after(sending);
const field = (formData: FormData, key: string, max: number) => String(formData.get(key) ?? '').slice(0, max + 1);

const CODE_MESSAGES = {
  expired: 'That code has expired. Send a new code to carry on.',
  dead: 'That code is not right. Please send a new code.',
  error: 'Something went wrong on our side. Please try again in a few minutes.',
} as const;

function badCode(triesLeft: number | undefined): string {
  if (triesLeft === undefined) return CODE_MESSAGES.dead;
  if (triesLeft <= 0) return CODE_MESSAGES.dead;
  return `That code is not right. You have ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`;
}

/** Step 1: create the pending account and email the code. */
export async function createAccount(_previous: AccountState, formData: FormData): Promise<AccountState> {
  const values = {
    firstName: field(formData, 'firstName', MAX_NAME),
    lastName: field(formData, 'lastName', MAX_NAME),
    email: field(formData, 'email', MAX_EMAIL),
  };
  const password = field(formData, 'password', MAX_PASSWORD);
  const result = await startOnboarding(db, getMailer(), { invitationId: await readJoinCookie(), ...values, password }, { defer });
  if (result.status === 'exists') return { status: 'exists' };
  if (result.status === 'invalid') return { status: 'invalid', fields: result.fields, values };
  await setRequestCookie(result.requestId);
  redirect('/join/email');
}

async function codeState(result: CodeResult): Promise<CodeState> {
  switch (result.status) {
    case 'ok':
      await startApplicantSession(result.session);
      redirect(result.path);
    case 'failed':
      return { status: 'error', message: badCode(result.triesLeft) };
    case 'expired':
      return { status: 'error', message: CODE_MESSAGES.expired };
    case 'locked':
      return { status: 'locked', until: result.until.toISOString() };
    case 'invalid':
      redirect('/join');
  }
}

function resendState(result: SendResult): ResendState {
  switch (result.status) {
    case 'sent':
      return { status: 'sent', seconds: 60 };
    case 'wait':
      return { status: 'wait', seconds: result.seconds };
    case 'locked':
      return { status: 'locked', until: result.until.toISOString() };
    case 'invalid':
      return { status: 'error', message: CODE_MESSAGES.error };
  }
}

/** Step 2: check the emailed code; on success the browser is signed in and moves to the next step. */
export async function confirmCode(_previous: CodeState, formData: FormData): Promise<CodeState> {
  const requestId = await readRequestCookie();
  if (!requestId) redirect('/join');
  return codeState(await confirmEmail(db, { requestId, code: field(formData, 'code', 16) }));
}

export async function resendCode(): Promise<ResendState> {
  const requestId = await readRequestCookie();
  if (!requestId) redirect('/join');
  return resendState(await resendEmailCode(db, getMailer(), { requestId }, { defer }));
}

/**
 * "Save and sign out": the request is the signed-in applicant's own, or (before the email step is done) the one in
 * this browser's signed request cookie. Then this browser is signed out and the join cookies are forgotten.
 */
export async function saveForLater(): Promise<void> {
  const session = await currentSession();
  const requestId = session ? (await requestFor(db, session.accountId))?.id : await readRequestCookie();
  if (requestId) await saveAndFinishLater(db, getMailer(), { requestId }, { defer, appUrl: await baseUrl() });
  const token = await sessionToken();
  if (token) await revokeSession(token);
  await clearJoinState();
  redirect('/sign-in');
}

/** "Carry on" link: email a code. */
export async function requestResumeCode(token: string): Promise<ResendState & { challengeId?: string }> {
  const result = await startResume(db, getMailer(), { token: String(token ?? '').slice(0, MAX_TOKEN + 1) }, { defer });
  if (result.status === 'sent' && result.challengeId) return { status: 'sent', seconds: 60, challengeId: result.challengeId };
  if (result.status === 'invalid') redirect(`/join/resume/${encodeURIComponent(String(token ?? '').slice(0, MAX_TOKEN))}`);
  return resendState(result);
}

/** "Carry on" link: check the code; on success the browser is signed in and goes to the first unfinished step. */
export async function confirmResumeCode(token: string, _previous: CodeState, formData: FormData): Promise<CodeState> {
  const result = await finishResume(db, {
    token: String(token ?? '').slice(0, MAX_TOKEN + 1),
    challengeId: field(formData, 'challengeId', 64),
    code: field(formData, 'code', 16),
  });
  if (result.status === 'invalid') redirect(`/join/resume/${encodeURIComponent(String(token ?? '').slice(0, MAX_TOKEN))}`);
  return codeState(result);
}

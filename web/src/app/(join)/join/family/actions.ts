'use server';

import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { askCommitteeToAdd, chooseFamily, claimPerson, confirmSpouseFamily, searchPeopleForRequest, updateApplicantName, MAX_NOTE, type NameResult } from '@/modules/onboarding/family';
import type { AskState, ChooseState, ClaimState, SearchState } from './FamilyStep';

/**
 * Server actions of step 3. Each one re-checks who is asking (the signed-in applicant's own open draft request)
 * before it does anything: the request id is never taken from the browser. Inputs are read as strings and capped.
 */

const TROUBLE = 'Something went wrong on our side. Please try again in a few minutes.';
const next = () => joinPathFor({ status: 'draft', currentStep: 4 });

async function mine() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  return { accountId: applicant.accountId, requestId: applicant.request.id };
}

export async function chooseFamilyAction(familyId: string): Promise<ChooseState> {
  const { requestId } = await mine();
  const result = await chooseFamily(db, { requestId, familyId: String(familyId ?? '').slice(0, 64) });
  return result.status === 'ok' ? { status: 'ok' } : { status: 'error', message: TROUBLE };
}

export async function searchPeopleAction(query: string): Promise<SearchState> {
  const { requestId, accountId } = await mine();
  const result = await searchPeopleForRequest(db, { requestId, accountId, query: String(query ?? '').slice(0, 200) });
  if (result.status === 'ok') return { status: 'ok', matches: result.matches };
  if (result.status === 'limited') return { status: 'limited', message: 'Please wait a moment before searching again' };
  return { status: 'error', message: TROUBLE };
}

export async function claimPersonAction(personId: string): Promise<ClaimState> {
  const { requestId } = await mine();
  const result = await claimPerson(db, { requestId, personId: String(personId ?? '').slice(0, 64) });
  if (result?.status === 'ok') redirect(next());
  if (result?.status === 'taken') return { status: 'taken', message: 'Someone else is already confirming this person. Choose again, or ask the committee for help.' };
  return { status: 'error', message: 'You cannot choose this person. Choose someone else, or ask the committee to add you.' };
}

export async function askCommitteeAction(note: string): Promise<AskState> {
  const { requestId } = await mine();
  const result = await askCommitteeToAdd(db, { requestId, note: String(note ?? '').slice(0, MAX_NOTE + 1) });
  if (result?.status === 'ok') redirect(next());
  return { status: 'error', message: result?.message ?? TROUBLE };
}

export async function changeNameAction(firstName: string, lastName: string): Promise<NameResult> {
  const { requestId } = await mine();
  return updateApplicantName(db, { requestId, firstName: String(firstName ?? '').slice(0, 200), lastName: String(lastName ?? '').slice(0, 200) });
}

/** The marriage screen's "Continue". */
export async function confirmSpouseAction(): Promise<void> {
  const { requestId } = await mine();
  const result = await confirmSpouseFamily(db, { requestId });
  redirect(result?.status === 'ok' ? next() : '/join');
}

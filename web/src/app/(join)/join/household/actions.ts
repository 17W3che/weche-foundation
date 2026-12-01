'use server';

import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { addDependant, finishHousehold, listDependants, removeDependant } from '@/modules/onboarding/household';
import { HOUSEHOLD_MESSAGES } from '@/modules/onboarding/householdRules';
import type { AddState, ListState } from './HouseholdStep';

/**
 * Server actions of step 4. The request is always the signed-in applicant's own open draft (never taken from the
 * browser); inputs are read as strings and capped. Each returns the fresh list so the page needs no reload.
 */

const TROUBLE = 'Something went wrong on our side. Please try again in a few minutes.';
const str = (value: unknown, max: number) => String(value ?? '').slice(0, max + 1);

async function mine() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  if (applicant.request.currentStep < 4) redirect(joinPathFor(applicant.request));
  return applicant.request.id;
}

export async function addDependantAction(input: { firstName: string; lastName: string; bornOn: string; relation: string; mode: string }): Promise<AddState> {
  const requestId = await mine();
  const result = await addDependant(db, {
    requestId,
    firstName: str(input?.firstName, 100),
    lastName: str(input?.lastName, 100),
    bornOn: str(input?.bornOn, 20),
    relation: str(input?.relation, 20),
    mode: str(input?.mode, 20),
  });
  if (result.status === 'invalid') return { status: 'invalid', fields: result.fields };
  if (result.status === 'full') return { status: 'error', message: HOUSEHOLD_MESSAGES.tooMany };
  if (result.status === 'unavailable') return { status: 'error', message: TROUBLE };
  return { status: 'ok', id: result.id, dependants: await listDependants(db, requestId) };
}

export async function removeDependantAction(dependantId: string): Promise<ListState> {
  const requestId = await mine();
  await removeDependant(db, { requestId, dependantId: str(dependantId, 40) });
  return { dependants: await listDependants(db, requestId) };
}

/** "Continue" and "Skip for now" both go to step 5. */
export async function finishHouseholdAction(skipped: boolean): Promise<void> {
  const requestId = await mine();
  const result = await finishHousehold(db, { requestId, skipped: skipped === true });
  redirect(result.status === 'ok' ? '/join/preferences' : '/join');
}

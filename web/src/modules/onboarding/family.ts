import { and, count, eq, gt, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { family, invitation, membershipRequest, peopleSearchAttempt, person } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { shortName } from '@/modules/people/names';
import { adultCutoff, findPeople, type PersonMatch } from '@/modules/people/search';
import { ACCOUNT_STEP_MESSAGES } from './steps';

/**
 * Onboarding step 3, "Choose your family, then find yourself".
 *
 *  - `chooseFamily` records the family; a different family drops a chosen person (and returns the request to step 3).
 *  - `searchPeopleForRequest` is the "find yourself" search: people of the chosen family who could be claimed, at most
 *    10, name, relation text and household number only; at most 30 searches per applicant in 10 minutes.
 *  - `claimPerson` ties the request to one existing person record. The person row is locked while the claim is checked,
 *    and a partial unique index (migration 0012) backs it up, so one person is claimed by at most one open request.
 *    A dependant, a child under 18, a deceased person or anyone with an account cannot be claimed (a child is claimed
 *    by their guardian). A second claim is `taken`, and never says who holds it.
 *  - `askCommitteeToAdd` is "Not in the list?": no person, an optional note for the committee.
 *  - `confirmSpouseFamily` is the marriage variant: a spouse invitation has nothing to choose; the family is the
 *    inviter's, and the person record is created at approval.
 *  - Every state change is audited in the same transaction; audit details never hold names or notes.
 * Every function works only on the applicant's own open draft request (status draft, step 3 or later).
 */

export const SEARCH_LIMIT = 30;
export const SEARCH_WINDOW_MS = 10 * 60_000;
export const MAX_NOTE = 500;
export const MAX_PERSON_NAME = 60;
const MAX_QUERY = 60;

export interface FamilyOptions {
  now?: () => Date;
  requestId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clockOf = (options: FamilyOptions) => (options.now ?? (() => new Date()))();

interface OpenDraft {
  id: string;
  accountId: string;
  familyId: string | null;
  personId: string | null;
  firstName: string;
  lastName: string;
  step: number;
  kind: 'family' | 'spouse';
  invitationFamilyId: string | null;
  spouseOfPersonId: string | null;
}

/** The applicant's open draft request at step 3 or later, optionally locked for the rest of the transaction. */
async function openDraft(db: Db | Tx, requestId: string, lock = false): Promise<OpenDraft | null> {
  if (!UUID.test(String(requestId ?? ''))) return null;
  const query = db
    .select({
      id: membershipRequest.id,
      accountId: membershipRequest.accountId,
      familyId: membershipRequest.familyId,
      personId: membershipRequest.personId,
      firstName: membershipRequest.firstName,
      lastName: membershipRequest.lastName,
      status: membershipRequest.status,
      step: membershipRequest.currentStep,
      kind: invitation.kind,
      invitationFamilyId: invitation.familyId,
      spouseOfPersonId: invitation.spouseOfPersonId,
    })
    .from(membershipRequest)
    .leftJoin(invitation, eq(invitation.id, membershipRequest.invitationId))
    .where(eq(membershipRequest.id, requestId));
  const [row] = await (lock ? query.for('update', { of: membershipRequest }) : query);
  if (!row || row.status !== 'draft' || row.step < 3) return null;
  return {
    id: row.id,
    accountId: row.accountId,
    familyId: row.familyId,
    personId: row.personId,
    firstName: row.firstName,
    lastName: row.lastName,
    step: row.step,
    kind: row.kind === 'spouse' ? 'spouse' : 'family',
    invitationFamilyId: row.invitationFamilyId,
    spouseOfPersonId: row.spouseOfPersonId,
  };
}

const audit = (tx: Tx, request: OpenDraft, action: string, detail: Record<string, unknown>, options: FamilyOptions) =>
  writeAudit(tx, { actorAccountId: request.accountId, action, subjectType: 'membership_request', subjectId: request.id, detail, requestId: options.requestId });

// ---------------------------------------------------------------------------------------------- view

export type FamilyStepView =
  | { kind: 'family'; firstName: string; lastName: string; familyId: string | null; familyLabel: string | null; personId: string | null }
  | { kind: 'spouse'; firstName: string; lastName: string; familyId: string; familyLabel: string; spouseName: string };

/** What the step-3 page shows, or null when this request is not an open draft at step 3 or later. */
export async function familyStepView(db: Db, requestId: string): Promise<FamilyStepView | null> {
  const request = await openDraft(db, requestId);
  if (!request) return null;
  const labelOf = async (familyId: string | null) => {
    if (!familyId) return null;
    const [row] = await db.select({ name: family.name }).from(family).where(eq(family.id, familyId));
    return row ? `${row.name} family` : null;
  };
  if (request.kind === 'spouse') {
    // A spouse invitation never falls back to the picker: without the person they married there is nothing to show.
    if (!request.invitationFamilyId || !request.spouseOfPersonId) return null;
    const [spouse] = await db.select({ firstName: person.firstName, lastName: person.lastName }).from(person).where(eq(person.id, request.spouseOfPersonId));
    const familyLabel = await labelOf(request.invitationFamilyId);
    if (!spouse || !familyLabel) return null;
    return { kind: 'spouse', firstName: request.firstName, lastName: request.lastName, familyId: request.invitationFamilyId, familyLabel, spouseName: shortName(spouse) };
  }
  return {
    kind: 'family',
    firstName: request.firstName,
    lastName: request.lastName,
    familyId: request.familyId,
    familyLabel: await labelOf(request.familyId),
    personId: request.personId,
  };
}

// ---------------------------------------------------------------------------------------------- choose

export async function chooseFamily(db: Db, input: { requestId: string; familyId: string }, options: FamilyOptions = {}): Promise<{ status: 'ok' } | { status: 'invalid' }> {
  const familyId = String(input.familyId ?? '');
  if (!UUID.test(familyId)) return { status: 'invalid' };
  return db.transaction(async (tx) => {
    const request = await openDraft(tx, input.requestId, true);
    if (!request || request.kind === 'spouse') return { status: 'invalid' } as const;
    const [known] = await tx.select({ id: family.id }).from(family).where(eq(family.id, familyId));
    if (!known) return { status: 'invalid' } as const;
    if (request.familyId !== familyId) {
      // A different family means the earlier person (and any "add me" note) no longer applies: back to choosing.
      await tx
        .update(membershipRequest)
        .set({ familyId, personId: null, addNote: null, addRequestedAt: null, currentStep: 3 })
        .where(eq(membershipRequest.id, request.id));
      await audit(tx, request, 'onboarding.family_chosen', { changed: true }, options);
    }
    return { status: 'ok' } as const;
  });
}

export async function confirmSpouseFamily(db: Db, input: { requestId: string }, options: FamilyOptions = {}): Promise<{ status: 'ok' } | { status: 'invalid' }> {
  return db.transaction(async (tx) => {
    const request = await openDraft(tx, input.requestId, true);
    if (!request || request.kind !== 'spouse' || !request.invitationFamilyId) return { status: 'invalid' } as const;
    await tx
      .update(membershipRequest)
      .set({ familyId: request.invitationFamilyId, personId: null, currentStep: 4 })
      .where(eq(membershipRequest.id, request.id));
    await audit(tx, request, 'onboarding.family_chosen', { via: 'spouse_invitation' }, options);
    return { status: 'ok' } as const;
  });
}

// ---------------------------------------------------------------------------------------------- search

export type SearchResult = { status: 'ok'; matches: PersonMatch[] } | { status: 'limited' } | { status: 'invalid' };

export async function searchPeopleForRequest(
  db: Db,
  input: { requestId: string; accountId: string; query: string },
  options: FamilyOptions = {},
): Promise<SearchResult> {
  const now = clockOf(options);
  const outcome = await db.transaction(async (tx) => {
    const request = await openDraft(tx, input.requestId);
    if (!request || request.accountId !== input.accountId || request.kind === 'spouse' || !request.familyId) return { status: 'invalid' } as const;
    // Searches by one applicant are counted one at a time.
    await tx.execute(sql`SELECT id FROM account WHERE id = ${request.accountId} FOR UPDATE`);
    const since = new Date(now.getTime() - SEARCH_WINDOW_MS);
    const [recent] = await tx
      .select({ n: count() })
      .from(peopleSearchAttempt)
      .where(and(eq(peopleSearchAttempt.accountId, request.accountId), gt(peopleSearchAttempt.createdAt, since)));
    if (recent.n >= SEARCH_LIMIT) return { status: 'limited' } as const;
    await tx.insert(peopleSearchAttempt).values({ accountId: request.accountId, createdAt: now });
    return { status: 'ok', familyId: request.familyId, requestId: request.id } as const;
  });
  if (outcome.status !== 'ok') return outcome;
  const matches = await findPeople(
    db,
    { familyId: outcome.familyId, query: String(input.query ?? '').slice(0, MAX_QUERY) },
    { claimableFor: { requestId: outcome.requestId, now } },
  );
  return { status: 'ok', matches };
}

// ---------------------------------------------------------------------------------------------- claim

export type ClaimResult = { status: 'ok' } | { status: 'taken' } | { status: 'invalid' };

/** Statuses in which a request holds its person: with the committee, or approved. A draft holds nobody. */
const HOLDING = sql`('submitted', 'question', 'approved')`;

/** True when a request other than `requestId`, in a holding status, already has this person. */
async function heldByAnother(tx: Tx, personId: string, requestId: string): Promise<boolean> {
  const [holder] = await tx
    .select({ id: membershipRequest.id })
    .from(membershipRequest)
    .where(and(eq(membershipRequest.personId, personId), sql`${membershipRequest.id} <> ${requestId}`, sql`${membershipRequest.status} in ${HOLDING}`))
    .limit(1);
  return Boolean(holder);
}

const isUniqueViolation = (error: unknown): boolean => {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
};

/**
 * Claims a person for the draft. Drafts hold nobody: two applicants may both pick the same person while drafting, and
 * the one whose request is submitted first holds them (see `assertPersonStillClaimable`). `taken` means someone else
 * already holds this person, or the person already has an account; it never says who.
 */
export async function claimPerson(db: Db, input: { requestId: string; personId: string }, options: FamilyOptions = {}): Promise<ClaimResult> {
  const personId = String(input.personId ?? '');
  if (!UUID.test(personId)) return { status: 'invalid' };
  const now = clockOf(options);
  try {
    return await db.transaction(async (tx): Promise<ClaimResult> => {
      const request = await openDraft(tx, input.requestId, true);
      if (!request || request.kind === 'spouse' || !request.familyId) return { status: 'invalid' };
      // Locked: claims and submit-time checks of one person run one after the other.
      const [target] = await tx
        .select({
          familyId: person.familyId,
          accountId: person.accountId,
          diedOn: person.diedOn,
          bornOn: person.bornOn,
          managedBy: person.managedByPersonId,
        })
        .from(person)
        .where(eq(person.id, personId))
        .for('update');
      if (!target || target.familyId !== request.familyId || target.diedOn !== null || target.managedBy !== null) return { status: 'invalid' };
      if (target.bornOn !== null && target.bornOn > adultCutoff(now)) return { status: 'invalid' };

      if (target.accountId !== null || (await heldByAnother(tx, personId, request.id))) {
        await audit(tx, request, 'onboarding.person_claim_refused', { reason: 'taken' }, options);
        return { status: 'taken' };
      }
      await tx
        .update(membershipRequest)
        .set({ personId, addNote: null, addRequestedAt: null, currentStep: 4 })
        .where(eq(membershipRequest.id, request.id));
      await audit(tx, request, 'onboarding.person_claimed', {}, options);
      return { status: 'ok' };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { status: 'taken' };
    throw error;
  }
}

/**
 * For the submit step (Task 10), inside ITS transaction, before the request leaves 'draft': locks the person row and
 * says whether the request's person can still be held. `taken` when another request in submitted, question or
 * approved already holds them, or they now have an account. A request with no person (add-me, spouse) is `ok`.
 * Because the person row is locked, two drafts submitting for one person are checked one at a time: the first one to
 * become 'submitted' (in that same transaction) wins and the second gets `taken`.
 */
export async function assertPersonStillClaimable(tx: Tx, requestId: string): Promise<{ status: 'ok' } | { status: 'taken' }> {
  const [request] = await tx.select({ personId: membershipRequest.personId }).from(membershipRequest).where(eq(membershipRequest.id, requestId));
  if (!request?.personId) return { status: 'ok' };
  const [target] = await tx.select({ accountId: person.accountId }).from(person).where(eq(person.id, request.personId)).for('update');
  if (!target || target.accountId !== null) return { status: 'taken' };
  return (await heldByAnother(tx, request.personId, requestId)) ? { status: 'taken' } : { status: 'ok' };
}

// ---------------------------------------------------------------------------------------------- "ask the committee to add me"

export type AddRequestResult = { status: 'ok' } | { status: 'invalid'; message: string | null };

export async function askCommitteeToAdd(db: Db, input: { requestId: string; note: string }, options: FamilyOptions = {}): Promise<AddRequestResult> {
  const note = String(input.note ?? '').trim();
  if (note.length > MAX_NOTE) return { status: 'invalid', message: `Use ${MAX_NOTE} characters or fewer` };
  const now = clockOf(options);
  return db.transaction(async (tx): Promise<AddRequestResult> => {
    const request = await openDraft(tx, input.requestId, true);
    if (!request || request.kind === 'spouse' || !request.familyId) return { status: 'invalid', message: null };
    await tx
      .update(membershipRequest)
      .set({ personId: null, addNote: note || null, addRequestedAt: now, currentStep: 4 })
      .where(eq(membershipRequest.id, request.id));
    await audit(tx, request, 'onboarding.add_requested', { has_note: note.length > 0 }, options);
    return { status: 'ok' };
  });
}

// ---------------------------------------------------------------------------------------------- "Your name"

export type NameResult =
  | { status: 'ok'; firstName: string; lastName: string }
  | { status: 'invalid'; fields: Partial<Record<'firstName' | 'lastName', string>> };

/** The name typed at step 1 (or inherited after a recovery) can be corrected here: 1 to 60 characters each. */
export async function updateApplicantName(
  db: Db,
  input: { requestId: string; firstName: string; lastName: string },
  options: FamilyOptions = {},
): Promise<NameResult> {
  const firstName = String(input.firstName ?? '').trim();
  const lastName = String(input.lastName ?? '').trim();
  const fields: Partial<Record<'firstName' | 'lastName', string>> = {};
  if (!firstName) fields.firstName = ACCOUNT_STEP_MESSAGES.firstNameMissing;
  else if (firstName.length > MAX_PERSON_NAME) fields.firstName = `Use ${MAX_PERSON_NAME} characters or fewer`;
  if (!lastName) fields.lastName = ACCOUNT_STEP_MESSAGES.lastNameMissing;
  else if (lastName.length > MAX_PERSON_NAME) fields.lastName = `Use ${MAX_PERSON_NAME} characters or fewer`;
  if (Object.keys(fields).length > 0) return { status: 'invalid', fields };

  return db.transaction(async (tx): Promise<NameResult> => {
    const request = await openDraft(tx, input.requestId, true);
    if (!request) return { status: 'invalid', fields: {} };
    await tx.update(membershipRequest).set({ firstName, lastName }).where(eq(membershipRequest.id, request.id));
    await audit(tx, request, 'onboarding.name_changed', {}, options);
    return { status: 'ok', firstName, lastName };
  });
}

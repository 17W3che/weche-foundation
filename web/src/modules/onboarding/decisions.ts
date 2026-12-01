import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import {
  account,
  household,
  invitation,
  membershipDecision,
  membershipMessage,
  membershipRequest,
  onboardingDependant,
  person,
  relationship,
  roleGrant,
} from '@/db/schema';
import { canOpen, ROLES, type Role } from '@/modules/access/roles';
import { writeAudit } from '@/modules/audit/audit';
import type { Mailer } from '@/modules/mail/mailer';
import { membershipDecisionEmail, membershipQuestionEmail } from '@/modules/mail/templates';
import { assertPersonStillClaimable, MAX_PERSON_NAME } from './family';
import { isRealDate, todayOf } from './householdRules';
import { adultCutoff } from '@/modules/people/search';

/**
 * The committee's side of a membership request (Committee portal, "Membership requests").
 *
 *  - `decide`: one decision per committee member per request (`membership_decision` is unique on the pair). Only a
 *    request with the committee ('submitted') can be decided; an open question must be answered first. One 'reject'
 *    with a reason rejects at once (the reason is emailed to the applicant). The second DISTINCT 'approve' approves, in
 *    the same transaction as everything it grants: role `member`, the account made active, the person record linked
 *    (or created, for a spouse invitation), the dependants turned into people, the request 'approved'. The request row
 *    is locked first, so two members approving together end with exactly one completion.
 *  - `askQuestion`: puts the request to 'question' with the committee's message; one open question at a time.
 *  - `addPersonForRequest`: for "ask the committee to add me", the committee creates the person record (required
 *    before the second approval); the request then holds that person.
 *  - Every action re-checks in the database that the actor holds a committee role and is not the applicant.
 *  - Emails go after the commit (through `defer`, e.g. Next's `after`); a failed send is logged by error class only.
 *    Audit details hold counts and enum values only: never names, notes, reasons or message text.
 */

export const APPROVALS_NEEDED = 2;
export const MAX_DECISION_NOTE = 500;
export const MAX_QUESTION = 2000;

export interface DecisionOptions {
  now?: () => Date;
  requestId?: string;
  defer?: (sending: Promise<void>) => void;
  /** Base of the links in applicant emails; defaults to APP_URL. */
  appUrl?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clockOf = (options: DecisionOptions) => (options.now ?? (() => new Date()))();

/** Every role that opens the Committee portal. */
export const COMMITTEE_ROLES: readonly Role[] = ROLES.filter((role) => canOpen([role], 'committee'));

/** True only when the error is the one-decision-per-member unique constraint (another member's race, a double click). */
export function isDuplicateDecision(error: unknown): boolean {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: unknown; constraint_name?: unknown; constraint?: unknown };
    if (pg.code === '23505') return (pg.constraint_name ?? pg.constraint) === 'membership_decision_request_member_unique';
  }
  return false;
}

/** True when the account is active and holds a role that opens the Committee portal. */
export async function isCommitteeAccount(db: Db | Tx, accountId: string): Promise<boolean> {
  if (!UUID.test(String(accountId ?? ''))) return false;
  const rows = await db
    .select({ role: roleGrant.role })
    .from(roleGrant)
    .innerJoin(account, eq(account.id, roleGrant.accountId))
    .where(and(eq(roleGrant.accountId, accountId), eq(account.status, 'active')));
  return canOpen(
    rows.map((r) => r.role as Role),
    'committee',
  );
}

/** Sends after the commit; a failure is logged by error class only and never fails the action. */
function deliver(options: DecisionOptions, label: string, send: () => Promise<void>): Promise<void> {
  const sending = (async () => {
    try {
      await send();
    } catch (error) {
      console.error(`${label} email failed:`, error instanceof Error ? error.name : 'unknown');
    }
  })();
  if (options.defer) {
    options.defer(sending);
    return Promise.resolve();
  }
  return sending;
}

const applicantBase = (options: DecisionOptions) => (options.appUrl ?? process.env.APP_URL ?? '').replace(/\/+$/, '');

interface LockedRequest {
  id: string;
  accountId: string;
  email: string;
  accountStatus: string;
  status: string;
  familyId: string | null;
  personId: string | null;
  firstName: string;
  lastName: string;
  addRequestedAt: Date | null;
  kind: string | null;
  spouseOfPersonId: string | null;
}

/** The request row, locked for the rest of the transaction, with its applicant's address and invitation kind. */
async function lockRequest(tx: Tx, requestId: string): Promise<LockedRequest | null> {
  if (!UUID.test(String(requestId ?? ''))) return null;
  const [row] = await tx
    .select({
      id: membershipRequest.id,
      accountId: membershipRequest.accountId,
      email: account.email,
      accountStatus: account.status,
      status: membershipRequest.status,
      familyId: membershipRequest.familyId,
      personId: membershipRequest.personId,
      firstName: membershipRequest.firstName,
      lastName: membershipRequest.lastName,
      addRequestedAt: membershipRequest.addRequestedAt,
      kind: invitation.kind,
      spouseOfPersonId: invitation.spouseOfPersonId,
    })
    .from(membershipRequest)
    .innerJoin(account, eq(account.id, membershipRequest.accountId))
    .leftJoin(invitation, eq(invitation.id, membershipRequest.invitationId))
    .where(eq(membershipRequest.id, requestId))
    .for('update', { of: membershipRequest });
  return row ?? null;
}

// ---------------------------------------------------------------------------------------------- decide

export type Decision = 'approve' | 'reject';
export type DecideResult =
  | { status: 'recorded'; approvals: number }
  | { status: 'approved' }
  | { status: 'rejected' }
  | { status: 'invalid' }
  | { status: 'forbidden' }
  | { status: 'own_request' }
  | { status: 'not_submitted' }
  | { status: 'already_decided' }
  /** An "add me" request: the committee must add the person record before the second approval. */
  | { status: 'needs_person' }
  /** The person can no longer be linked (someone else holds them, or they have an account now). Nothing changed. */
  | { status: 'taken' }
  /** The applicant's account was disabled meanwhile: nothing is granted and nobody is emailed. */
  | { status: 'account_disabled' };

/** Thrown inside the transaction to roll the whole approval back. */
class Rollback extends Error {
  constructor(readonly result: DecideResult) {
    super('rollback');
  }
}

export async function decide(
  db: Db,
  mailer: Mailer,
  input: { requestId: string; committeeAccountId: string; decision: Decision; note?: string },
  options: DecisionOptions = {},
): Promise<DecideResult> {
  const decision = input.decision;
  if (decision !== 'approve' && decision !== 'reject') return { status: 'invalid' };
  const note = String(input.note ?? '').trim();
  if (note.length > MAX_DECISION_NOTE) return { status: 'invalid' };
  if (decision === 'reject' && note.length === 0) return { status: 'invalid' };
  const now = clockOf(options);
  const actor = input.committeeAccountId;

  let outcome: { result: DecideResult; mail?: { to: string; approved: boolean; reason?: string } };
  try {
    outcome = await db.transaction(async (tx) => {
      if (!(await isCommitteeAccount(tx, actor))) return { result: { status: 'forbidden' } as const };
      const request = await lockRequest(tx, input.requestId);
      if (!request) return { result: { status: 'not_submitted' } as const };
      if (request.accountId === actor) return { result: { status: 'own_request' } as const };
      // A request with an open question can still be rejected (an applicant who never replies must not hold their
      // person for ever); approving waits for the reply.
      const decidable = decision === 'reject' ? ['submitted', 'question'] : ['submitted'];
      if (!decidable.includes(request.status)) return { result: { status: 'not_submitted' } as const };

      const earlier = await tx
        .select({ by: membershipDecision.committeeAccountId, decision: membershipDecision.decision })
        .from(membershipDecision)
        .where(eq(membershipDecision.requestId, request.id));
      if (earlier.some((d) => d.by === actor)) return { result: { status: 'already_decided' } as const };
      // Only approvals from people who still hold a committee role (and an active account) count.
      let earlierApprovals = 0;
      for (const d of earlier) if (d.decision === 'approve' && (await isCommitteeAccount(tx, d.by))) earlierApprovals += 1;
      const approvals = earlierApprovals + (decision === 'approve' ? 1 : 0);
      const completes = decision === 'approve' && approvals >= APPROVALS_NEEDED;
      const audit = (action: string, detail: Record<string, unknown>, subject: { type: string; id: string } = { type: 'membership_request', id: request.id }) =>
        writeAudit(tx, { actorAccountId: actor, action, subjectType: subject.type, subjectId: subject.id, detail, requestId: options.requestId });

      if (completes && request.kind !== 'spouse' && !request.personId) return { result: { status: 'needs_person' } as const };
      if (completes && request.accountStatus === 'disabled') return { result: { status: 'account_disabled' } as const };

      await tx.insert(membershipDecision).values({ requestId: request.id, committeeAccountId: actor, decision, note: note || null, createdAt: now });
      await audit('onboarding.decision_recorded', { decision, has_note: note.length > 0, approvals });

      if (decision === 'reject') {
        await tx.update(membershipRequest).set({ status: 'rejected', rejectedReason: note, decidedAt: now }).where(eq(membershipRequest.id, request.id));
        await audit('onboarding.rejected', { approvals_before: approvals });
        return { result: { status: 'rejected' } as const, mail: { to: request.email, approved: false, reason: note } };
      }
      if (!completes) return { result: { status: 'recorded', approvals } as const };

      const counts = await completeApproval(tx, request);
      await tx.insert(roleGrant).values({ accountId: request.accountId, role: 'member' }).onConflictDoNothing({ target: [roleGrant.accountId, roleGrant.role] });
      await tx.update(account).set({ status: 'active' }).where(and(eq(account.id, request.accountId), eq(account.status, 'pending')));
      await tx.update(membershipRequest).set({ status: 'approved', decidedAt: now }).where(eq(membershipRequest.id, request.id));
      await audit('onboarding.approved', { approvals, ...counts });
      await audit('account.role_granted', { role: 'member', via: 'membership_request' }, { type: 'account', id: request.accountId });
      return { result: { status: 'approved' } as const, mail: { to: request.email, approved: true } };
    });
  } catch (error) {
    if (error instanceof Rollback) return error.result;
    if (isDuplicateDecision(error)) return { status: 'already_decided' };
    throw error;
  }

  if (outcome.mail) {
    const { to, approved, reason } = outcome.mail;
    const base = applicantBase(options);
    await deliver(options, 'membership decision', async () => {
      if (approved && !base) throw new Error('APP_URL must be set so the sign-in link can be built');
      await mailer.send({ to, ...membershipDecisionEmail(approved ? { approved, link: `${base}/sign-in` } : { approved, reason }) });
    });
  }
  return outcome.result;
}

/**
 * The second approval's work, in the caller's transaction (the request row is locked). Throws `Rollback` when the
 * person can no longer be linked, so nothing of the approval is kept.
 */
async function completeApproval(tx: Tx, request: LockedRequest) {
  if (!request.familyId) throw new Rollback({ status: 'not_submitted' });
  let personId = request.personId;
  let personCreated = false;

  if (!personId) {
    // A spouse invitation: the person record is made now, in the family and household of the person they married.
    if (request.kind !== 'spouse' || !request.spouseOfPersonId) throw new Rollback({ status: 'needs_person' });
    const [spouse] = await tx
      .select({ householdId: person.householdId, familyId: person.familyId })
      .from(person)
      .where(eq(person.id, request.spouseOfPersonId));
    if (!spouse) throw new Rollback({ status: 'taken' });
    const [created] = await tx
      .insert(person)
      .values({ familyId: spouse.familyId, householdId: spouse.householdId, firstName: request.firstName, lastName: request.lastName, accountId: request.accountId })
      .returning({ id: person.id });
    personId = created.id;
    personCreated = true;
    await tx.insert(relationship).values({ personId: request.spouseOfPersonId, relatedPersonId: personId, kind: 'spouse' }).onConflictDoNothing();
    await tx.update(membershipRequest).set({ personId }).where(eq(membershipRequest.id, request.id));
  } else {
    if ((await assertPersonStillClaimable(tx, request.id)).status === 'taken') throw new Rollback({ status: 'taken' });
    // Guarded: only a person of the request's family who has no account yet.
    const linked = await tx
      .update(person)
      .set({ accountId: request.accountId })
      .where(and(eq(person.id, personId), isNull(person.accountId), eq(person.familyId, request.familyId)))
      .returning({ id: person.id });
    if (linked.length === 0) throw new Rollback({ status: 'taken' });
  }

  const [member] = await tx.select({ familyId: person.familyId, householdId: person.householdId }).from(person).where(eq(person.id, personId));
  const created = await createDependants(tx, { requestId: request.id, memberPersonId: personId, familyId: member.familyId, householdId: member.householdId, lastName: request.lastName });
  return { person_created: personCreated, ...created };
}

/**
 * The request's dependants become people managed by the new member: in the member's family and household, last name
 * defaulting to the applicant's, a parent link for a son or daughter. Before creating anyone, a person already in the
 * family records with the same first name, last name and birth date (ignoring case and spaces) and no account is
 * LINKED instead: they get the member as guardian if they have none (a guardian they already have is kept, e.g. the
 * other parent), the member's household if they have none, and the parent link. One listed twice is handled once.
 */
async function createDependants(
  tx: Tx,
  member: { requestId: string; memberPersonId: string; familyId: string; householdId: string | null; lastName: string },
): Promise<{ dependants_created: number; dependants_linked: number; dependants_skipped: number }> {
  const rows = await tx.select().from(onboardingDependant).where(eq(onboardingDependant.requestId, member.requestId));
  const key = (p: { firstName: string; lastName: string; bornOn: string | null }) => `${p.firstName.trim().toLowerCase()}|${p.lastName.trim().toLowerCase()}|${p.bornOn}`;
  const seen = new Set<string>();
  let created = 0;
  let linked = 0;
  let skipped = 0;
  for (const d of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const value = { firstName: d.firstName.trim(), lastName: (d.lastName ?? member.lastName).trim(), bornOn: d.bornOn };
    if (seen.has(key(value))) {
      skipped += 1;
      continue;
    }
    seen.add(key(value));
    const parent = d.relation === 'son' || d.relation === 'daughter';
    const [match] = await tx
      .select({ id: person.id, managedBy: person.managedByPersonId, householdId: person.householdId })
      .from(person)
      .where(
        and(
          eq(person.familyId, member.familyId),
          isNull(person.accountId),
          eq(person.bornOn, value.bornOn),
          sql`lower(trim(${person.firstName})) = lower(${value.firstName})`,
          sql`lower(trim(${person.lastName})) = lower(${value.lastName})`,
          sql`${person.id} <> ${member.memberPersonId}`,
        ),
      )
      .orderBy(sql`${person.managedByPersonId} = ${member.memberPersonId} desc nulls last`, person.createdAt)
      .limit(1)
      .for('update');
    let childId: string;
    if (match) {
      await tx
        .update(person)
        .set({ managedByPersonId: match.managedBy ?? member.memberPersonId, householdId: match.householdId ?? member.householdId })
        .where(eq(person.id, match.id));
      childId = match.id;
      linked += 1;
    } else {
      const [child] = await tx
        .insert(person)
        .values({ familyId: member.familyId, householdId: member.householdId, managedByPersonId: member.memberPersonId, ...value })
        .returning({ id: person.id });
      childId = child.id;
      created += 1;
    }
    if (parent) await tx.insert(relationship).values({ personId: member.memberPersonId, relatedPersonId: childId, kind: 'parent' }).onConflictDoNothing();
    // TODO(invite): a dependant marked 'invite' gets an invitation to their own account once their email is collected (later sprint).
  }
  return { dependants_created: created, dependants_linked: linked, dependants_skipped: skipped };
}

// ---------------------------------------------------------------------------------------------- ask a question

export type AskResult = { status: 'ok' } | { status: 'invalid' } | { status: 'forbidden' } | { status: 'not_submitted' };

export async function askQuestion(
  db: Db,
  mailer: Mailer,
  input: { requestId: string; committeeAccountId: string; body: string },
  options: DecisionOptions = {},
): Promise<AskResult> {
  const body = String(input.body ?? '').trim();
  if (body.length < 1 || body.length > MAX_QUESTION) return { status: 'invalid' };
  const now = clockOf(options);
  const actor = input.committeeAccountId;
  const outcome = await db.transaction(async (tx) => {
    if (!(await isCommitteeAccount(tx, actor))) return { result: { status: 'forbidden' } as const };
    const request = await lockRequest(tx, input.requestId);
    if (!request) return { result: { status: 'not_submitted' } as const };
    if (request.accountId === actor) return { result: { status: 'forbidden' } as const };
    // 'question' already means a question is open: one at a time.
    if (request.status !== 'submitted') return { result: { status: 'not_submitted' } as const };
    await tx.insert(membershipMessage).values({ requestId: request.id, authorAccountId: actor, kind: 'question', body, createdAt: now });
    await tx.update(membershipRequest).set({ status: 'question' }).where(eq(membershipRequest.id, request.id));
    await writeAudit(tx, {
      actorAccountId: actor,
      action: 'onboarding.question_asked',
      subjectType: 'membership_request',
      subjectId: request.id,
      detail: { length: body.length },
      requestId: options.requestId,
    });
    return { result: { status: 'ok' } as const, to: request.email };
  });
  const to = 'to' in outcome ? outcome.to : undefined;
  if (outcome.result.status === 'ok' && to) {
    const base = applicantBase(options);
    await deliver(options, 'membership question', async () => {
      if (!base) throw new Error('APP_URL must be set so the reply link can be built');
      await mailer.send({ to, ...membershipQuestionEmail({ link: `${base}/join/waiting` }) });
    });
  }
  return outcome.result;
}

// ---------------------------------------------------------------------------------------------- add the person

export type AddPersonResult =
  | { status: 'ok'; personId: string }
  | { status: 'invalid'; fields: Partial<Record<'firstName' | 'lastName' | 'bornOn' | 'householdId', string>> }
  | { status: 'forbidden' }
  | { status: 'unavailable' };

export const ADD_PERSON_MESSAGES = {
  firstName: 'Enter their first name',
  lastName: 'Enter their last name',
  tooLong: `Use ${MAX_PERSON_NAME} characters or fewer`,
  bornOn: 'Enter a real date in the past, for example 1990-03-02',
  underAge: 'This person is under 18. A child is added by their guardian, not as a member.',
  householdId: 'Choose a household of this family',
} as const;

export async function addPersonForRequest(
  db: Db,
  input: { requestId: string; committeeAccountId: string; firstName: string; lastName: string; bornOn?: string | null; householdId?: string | null; newHousehold?: boolean },
  options: DecisionOptions = {},
): Promise<AddPersonResult> {
  const now = clockOf(options);
  const firstName = String(input.firstName ?? '').trim();
  const lastName = String(input.lastName ?? '').trim();
  const bornOn = String(input.bornOn ?? '').trim();
  const householdId = String(input.householdId ?? '').trim();
  const fields: Extract<AddPersonResult, { status: 'invalid' }>['fields'] = {};
  if (!firstName) fields.firstName = ADD_PERSON_MESSAGES.firstName;
  else if (firstName.length > MAX_PERSON_NAME) fields.firstName = ADD_PERSON_MESSAGES.tooLong;
  if (!lastName) fields.lastName = ADD_PERSON_MESSAGES.lastName;
  else if (lastName.length > MAX_PERSON_NAME) fields.lastName = ADD_PERSON_MESSAGES.tooLong;
  if (bornOn && (!isRealDate(bornOn) || bornOn >= todayOf(now))) fields.bornOn = ADD_PERSON_MESSAGES.bornOn;
  else if (bornOn && bornOn > adultCutoff(now)) fields.bornOn = ADD_PERSON_MESSAGES.underAge;
  if (householdId && !UUID.test(householdId)) fields.householdId = ADD_PERSON_MESSAGES.householdId;

  const actor = input.committeeAccountId;
  return db.transaction(async (tx): Promise<AddPersonResult> => {
    if (!(await isCommitteeAccount(tx, actor))) return { status: 'forbidden' };
    const request = await lockRequest(tx, input.requestId);
    if (!request || request.accountId === actor) return { status: request ? 'forbidden' : 'unavailable' };
    if (!['submitted', 'question'].includes(request.status) || request.kind === 'spouse' || !request.addRequestedAt || request.personId || !request.familyId) {
      return { status: 'unavailable' };
    }
    if (householdId && !fields.householdId) {
      const [h] = await tx.select({ id: household.id }).from(household).where(and(eq(household.id, householdId), eq(household.familyId, request.familyId)));
      if (!h) fields.householdId = ADD_PERSON_MESSAGES.householdId;
    }
    if (Object.keys(fields).length > 0) return { status: 'invalid', fields };

    let placedIn: string | null = householdId || null;
    if (!placedIn && input.newHousehold) {
      const [h] = await tx.insert(household).values({ familyId: request.familyId }).returning({ id: household.id });
      placedIn = h.id;
    }
    const [created] = await tx
      .insert(person)
      .values({ familyId: request.familyId, householdId: placedIn, firstName, lastName, bornOn: bornOn || null })
      .returning({ id: person.id });
    // The request holds the person from now on (the partial unique index covers submitted and question).
    await tx.update(membershipRequest).set({ personId: created.id }).where(eq(membershipRequest.id, request.id));
    await writeAudit(tx, {
      actorAccountId: actor,
      action: 'people.person_added_for_request',
      subjectType: 'membership_request',
      subjectId: request.id,
      detail: { person_id: created.id, household: householdId ? 'existing' : input.newHousehold ? 'new' : 'none', has_born_on: bornOn.length > 0 },
      requestId: options.requestId,
    });
    return { status: 'ok', personId: created.id };
  });
}

// ---------------------------------------------------------------------------------------------- welcome (Onboarding 7)

/** After the welcome is first shown, the page itself still opens for this long (a second render of the same visit). */
export const WELCOME_GRACE_MS = 10 * 60_000;

export type WelcomeState =
  | { status: 'pending'; firstName: string }
  | { status: 'recent'; firstName: string }
  | { status: 'seen' }
  | { status: 'not_approved' }
  | { status: 'none' };

/**
 * Whether this account's approved request still has its one-time welcome to show. Only 'pending' sends anyone to the
 * welcome page; 'recent' (first shown less than 10 minutes ago) only keeps the page itself open, because the server can
 * render it more than once for one visit (the redirect target, a refresh).
 */
export async function welcomeState(db: Db | Tx, accountId: string, options: { now?: () => Date } = {}): Promise<WelcomeState> {
  if (!UUID.test(String(accountId ?? ''))) return { status: 'none' };
  const [row] = await db
    .select({ status: membershipRequest.status, firstName: membershipRequest.firstName, seenAt: membershipRequest.welcomeSeenAt })
    .from(membershipRequest)
    .where(eq(membershipRequest.accountId, accountId));
  if (!row) return { status: 'none' };
  if (row.status !== 'approved') return { status: 'not_approved' };
  if (!row.seenAt) return { status: 'pending', firstName: row.firstName };
  const now = (options.now ?? (() => new Date()))();
  return now.getTime() - row.seenAt.getTime() < WELCOME_GRACE_MS ? { status: 'recent', firstName: row.firstName } : { status: 'seen' };
}

/** Marks the welcome as shown. True only for the call that marked it. */
export async function markWelcomeSeen(db: Db, accountId: string, options: DecisionOptions = {}): Promise<boolean> {
  const now = clockOf(options);
  return db.transaction(async (tx) => {
    const marked = await tx
      .update(membershipRequest)
      .set({ welcomeSeenAt: now })
      .where(and(eq(membershipRequest.accountId, accountId), eq(membershipRequest.status, 'approved'), isNull(membershipRequest.welcomeSeenAt)))
      .returning({ id: membershipRequest.id });
    if (marked.length === 0) return false;
    await writeAudit(tx, { actorAccountId: accountId, action: 'onboarding.welcome_seen', subjectType: 'membership_request', subjectId: marked[0].id, requestId: options.requestId });
    return true;
  });
}

// ---------------------------------------------------------------------------------------------- committee recipients

/** Up to `limit` distinct addresses of active accounts that hold a committee-granting role. */
export async function committeeAddresses(db: Db | Tx, limit = 20): Promise<string[]> {
  const rows = await db
    .selectDistinct({ email: account.email })
    .from(account)
    .innerJoin(roleGrant, eq(roleGrant.accountId, account.id))
    .where(and(eq(account.status, 'active'), inArray(roleGrant.role, [...COMMITTEE_ROLES])))
    .orderBy(account.email)
    .limit(limit);
  return rows.map((r) => r.email);
}

/** How many approvals each request has so far. */
export async function approvalCounts(db: Db | Tx, requestIds: string[]): Promise<Map<string, number>> {
  if (requestIds.length === 0) return new Map();
  const rows = await db
    .select({ requestId: membershipDecision.requestId, n: count() })
    .from(membershipDecision)
    .where(and(inArray(membershipDecision.requestId, requestIds), eq(membershipDecision.decision, 'approve')))
    .groupBy(membershipDecision.requestId);
  return new Map(rows.map((r) => [r.requestId, Number(r.n)]));
}

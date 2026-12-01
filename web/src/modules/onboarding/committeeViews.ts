import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '@/db/client';
import { account, family, household, invitation, membershipDecision, membershipRequest, onboardingDependant, person } from '@/db/schema';
import { maskEmail } from '@/modules/invitations/maskEmail';
import { shortName } from '@/modules/people/names';
import { findPeople } from '@/modules/people/search';
import { approvalCounts, APPROVALS_NEEDED } from './decisions';
import { ageOn, relationLabel, todayOf } from './householdRules';
import { listMessages, type MessageView } from './submit';

/**
 * What the committee's "Membership requests" pages show. Only what the committee needs to decide: the applicant's
 * name, a masked email, the family claim, the household they listed (names, relation and age, never a birth date),
 * the conversation and the decisions so far. Nothing here is shown to applicants or family members.
 */

export type RequestFilter = 'decide' | 'waiting' | 'decided';
export const FILTER_STATUSES: Record<RequestFilter, readonly string[]> = {
  decide: ['submitted'],
  waiting: ['question'],
  decided: ['approved', 'rejected'],
};
const LIST_LIMIT = 200;

export type RequestStatus = 'submitted' | 'question' | 'approved' | 'rejected';

export interface RequestListItem {
  id: string;
  name: string;
  familyLabel: string | null;
  /** How they say they belong: "Claims Naomi D.", "Asked to be added", "Spouse of Daniel D.". */
  claim: string;
  submittedAt: Date | null;
  decidedAt: Date | null;
  approvals: number;
  status: RequestStatus;
}

const spouseOf = alias(person, 'spouse_of');
const claimed = alias(person, 'claimed');

type NameRow = { firstName: string; lastName: string } | null;
const named = (p: NameRow) => (p ? shortName(p) : null);

function claimText(row: { kind: string | null; spouse: NameRow; claimed: NameRow; addRequestedAt: Date | null }): string {
  if (row.kind === 'spouse') {
    const s = named(row.spouse);
    return s ? `Spouse of ${s}` : 'Spouse';
  }
  const c = named(row.claimed);
  if (row.addRequestedAt) return c ? `Asked to be added; added as ${c}` : 'Asked to be added';
  return c ? `Claims ${c}` : 'Not chosen';
}

export async function listRequests(db: Db, filter: RequestFilter): Promise<RequestListItem[]> {
  const rows = await db
    .select({
      id: membershipRequest.id,
      firstName: membershipRequest.firstName,
      lastName: membershipRequest.lastName,
      familyName: family.name,
      status: membershipRequest.status,
      submittedAt: membershipRequest.submittedAt,
      decidedAt: membershipRequest.decidedAt,
      addRequestedAt: membershipRequest.addRequestedAt,
      kind: invitation.kind,
      spouse: { firstName: spouseOf.firstName, lastName: spouseOf.lastName },
      claimed: { firstName: claimed.firstName, lastName: claimed.lastName },
    })
    .from(membershipRequest)
    .leftJoin(family, eq(family.id, membershipRequest.familyId))
    .leftJoin(invitation, eq(invitation.id, membershipRequest.invitationId))
    .leftJoin(spouseOf, eq(spouseOf.id, invitation.spouseOfPersonId))
    .leftJoin(claimed, eq(claimed.id, membershipRequest.personId))
    .where(inArray(membershipRequest.status, [...FILTER_STATUSES[filter]]))
    .orderBy(filter === 'decided' ? desc(membershipRequest.decidedAt) : asc(membershipRequest.submittedAt), asc(membershipRequest.id))
    .limit(LIST_LIMIT);
  const counts = await approvalCounts(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    id: r.id,
    name: `${r.firstName} ${r.lastName}`.trim(),
    familyLabel: r.familyName ? `${r.familyName} family` : null,
    claim: claimText(r),
    submittedAt: r.submittedAt,
    decidedAt: r.decidedAt,
    approvals: counts.get(r.id) ?? 0,
    status: r.status as RequestStatus,
  }));
}

/** How many requests each filter holds (for the tab labels). */
export async function requestCounts(db: Db): Promise<Record<RequestFilter, number>> {
  const rows = await db.select({ status: membershipRequest.status }).from(membershipRequest).where(inArray(membershipRequest.status, ['submitted', 'question', 'approved', 'rejected']));
  const of = (f: RequestFilter) => rows.filter((r) => FILTER_STATUSES[f].includes(r.status)).length;
  return { decide: of('decide'), waiting: of('waiting'), decided: of('decided') };
}

export type RequestWho =
  | { kind: 'person'; name: string; relationText: string | null }
  | { kind: 'add'; note: string | null; addedName: string | null }
  | { kind: 'spouse'; text: string };

export interface DecisionView {
  id: string;
  by: string;
  decision: 'approve' | 'reject';
  note: string | null;
  createdAt: Date;
  mine: boolean;
}

export interface RequestDetail {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  maskedEmail: string;
  status: RequestStatus;
  submittedAt: Date | null;
  decidedAt: Date | null;
  rejectedReason: string | null;
  familyLabel: string | null;
  who: RequestWho;
  dependants: Array<{ name: string; relation: string; age: number }>;
  messages: MessageView[];
  decisions: DecisionView[];
  approvals: number;
  approvalsNeeded: number;
  myDecision: DecisionView | null;
  /** The viewer is the applicant (never true for a real committee member; the pages still refuse it). */
  isOwn: boolean;
  /** Approve and reject (the request is with the committee and the viewer has not decided). */
  canDecide: boolean;
  /** Reject only: also while a question is open, so an applicant who never replies does not hold their person for ever. */
  canReject: boolean;
  canAsk: boolean;
  /** "Add me" request with no person record yet: the committee adds one (required before the second approval). */
  canAddPerson: boolean;
  households: Array<{ id: string; number: string }>;
}

export async function requestDetail(db: Db, requestId: string, viewerAccountId: string, options: { now?: () => Date } = {}): Promise<RequestDetail | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(requestId ?? ''))) return null;
  const now = (options.now ?? (() => new Date()))();
  const [row] = await db
    .select({
      id: membershipRequest.id,
      accountId: membershipRequest.accountId,
      email: account.email,
      firstName: membershipRequest.firstName,
      lastName: membershipRequest.lastName,
      status: membershipRequest.status,
      submittedAt: membershipRequest.submittedAt,
      decidedAt: membershipRequest.decidedAt,
      rejectedReason: membershipRequest.rejectedReason,
      familyId: membershipRequest.familyId,
      familyName: family.name,
      personId: membershipRequest.personId,
      addNote: membershipRequest.addNote,
      addRequestedAt: membershipRequest.addRequestedAt,
      kind: invitation.kind,
      spouse: { firstName: spouseOf.firstName, lastName: spouseOf.lastName },
      claimed: { firstName: claimed.firstName, lastName: claimed.lastName },
    })
    .from(membershipRequest)
    .innerJoin(account, eq(account.id, membershipRequest.accountId))
    .leftJoin(family, eq(family.id, membershipRequest.familyId))
    .leftJoin(invitation, eq(invitation.id, membershipRequest.invitationId))
    .leftJoin(spouseOf, eq(spouseOf.id, invitation.spouseOfPersonId))
    .leftJoin(claimed, eq(claimed.id, membershipRequest.personId))
    .where(eq(membershipRequest.id, requestId));
  if (!row || !['submitted', 'question', 'approved', 'rejected'].includes(row.status)) return null;
  const status = row.status as RequestStatus;

  const claimedName = named(row.claimed);
  let who: RequestWho;
  if (row.kind === 'spouse') {
    who = { kind: 'spouse', text: claimText(row) };
  } else if (row.addRequestedAt) {
    who = { kind: 'add', note: row.addNote, addedName: claimedName };
  } else {
    let relationText: string | null = null;
    if (row.personId && row.familyId) {
      // The same relation text "find yourself" shows (only while the person has no account yet).
      const [match] = await findPeople(db, { familyId: row.familyId, query: '', personId: row.personId });
      relationText = match?.relationText ?? null;
    }
    who = { kind: 'person', name: claimedName ?? 'Not chosen', relationText };
  }

  const today = todayOf(now);
  const dependantRows = await db
    .select()
    .from(onboardingDependant)
    .where(eq(onboardingDependant.requestId, row.id))
    .orderBy(asc(onboardingDependant.createdAt), asc(onboardingDependant.id));
  const dependants = dependantRows.map((d) => ({
    name: `${d.firstName} ${d.lastName ?? row.lastName}`.trim(),
    relation: relationLabel(d.relation),
    age: ageOn(d.bornOn, today),
  }));

  const decisionRows = await db
    .select({
      id: membershipDecision.id,
      by: membershipDecision.committeeAccountId,
      email: account.email,
      decision: membershipDecision.decision,
      note: membershipDecision.note,
      createdAt: membershipDecision.createdAt,
    })
    .from(membershipDecision)
    .innerJoin(account, eq(account.id, membershipDecision.committeeAccountId))
    .where(eq(membershipDecision.requestId, row.id))
    .orderBy(asc(membershipDecision.createdAt), asc(membershipDecision.id));
  const deciderPeople = decisionRows.length
    ? await db
        .select({ accountId: person.accountId, firstName: person.firstName, lastName: person.lastName })
        .from(person)
        .where(
          inArray(
            person.accountId,
            decisionRows.map((d) => d.by),
          ),
        )
    : [];
  const decisions: DecisionView[] = decisionRows.map((d) => {
    const p = deciderPeople.find((x) => x.accountId === d.by);
    return {
      id: d.id,
      by: p ? shortName(p) : d.email,
      decision: d.decision === 'reject' ? 'reject' : 'approve',
      note: d.note,
      createdAt: d.createdAt,
      mine: d.by === viewerAccountId,
    };
  });
  const myDecision = decisions.find((d) => d.mine) ?? null;
  const isOwn = row.accountId === viewerAccountId;
  const canAddPerson = !isOwn && (status === 'submitted' || status === 'question') && row.kind !== 'spouse' && row.addRequestedAt !== null && row.personId === null;
  const households =
    canAddPerson && row.familyId
      ? await db
          .select({ id: household.id, number: household.number })
          .from(household)
          .where(and(eq(household.familyId, row.familyId)))
          .orderBy(asc(household.number))
      : [];

  return {
    id: row.id,
    name: `${row.firstName} ${row.lastName}`.trim(),
    firstName: row.firstName,
    lastName: row.lastName,
    maskedEmail: maskEmail(row.email),
    status,
    submittedAt: row.submittedAt,
    decidedAt: row.decidedAt,
    rejectedReason: row.rejectedReason,
    familyLabel: row.familyName ? `${row.familyName} family` : null,
    who,
    dependants,
    messages: await listMessages(db, row.id),
    decisions,
    approvals: decisions.filter((d) => d.decision === 'approve').length,
    approvalsNeeded: APPROVALS_NEEDED,
    myDecision,
    isOwn,
    canDecide: !isOwn && status === 'submitted' && myDecision === null,
    canReject: !isOwn && (status === 'submitted' || status === 'question') && myDecision === null,
    canAsk: !isOwn && status === 'submitted',
    canAddPerson,
    households,
  };
}

import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { family, invitation, membershipRequest, person } from '@/db/schema';
import { shortName } from '@/modules/people/names';
import { findPeople } from '@/modules/people/search';
import { listDependants } from './household';
import { getPreferences, type Preferences } from './preferences';

/** Who the applicant says they are, as the review step shows it. */
export type ReviewWho =
  | { kind: 'person'; displayName: string; relationText: string }
  | { kind: 'spouse'; text: string }
  | { kind: 'add' };

export interface ReviewSummary {
  /** "Amina Wanjiru". */
  fullName: string;
  familyLabel: string | null;
  who: ReviewWho;
  /** Full names of the people they look after. */
  dependants: string[];
  preferences: Preferences;
}

/**
 * What the applicant reads before sending the request: only what they already entered, nothing new. The claimed
 * person is shown the way "find yourself" shows them (short name and relation text; never dates, phones or addresses).
 */
export async function reviewSummary(db: Db, requestId: string): Promise<ReviewSummary | null> {
  const [row] = await db
    .select({
      accountId: membershipRequest.accountId,
      firstName: membershipRequest.firstName,
      lastName: membershipRequest.lastName,
      familyId: membershipRequest.familyId,
      personId: membershipRequest.personId,
      kind: invitation.kind,
      spouseOfPersonId: invitation.spouseOfPersonId,
    })
    .from(membershipRequest)
    .leftJoin(invitation, eq(invitation.id, membershipRequest.invitationId))
    .where(eq(membershipRequest.id, requestId));
  if (!row) return null;

  let familyLabel: string | null = null;
  if (row.familyId) {
    const [f] = await db.select({ name: family.name }).from(family).where(eq(family.id, row.familyId));
    familyLabel = f ? `${f.name} family` : null;
  }

  let who: ReviewWho = { kind: 'add' };
  if (row.kind === 'spouse' && row.spouseOfPersonId) {
    const [spouse] = await db.select({ firstName: person.firstName, lastName: person.lastName }).from(person).where(eq(person.id, row.spouseOfPersonId));
    who = { kind: 'spouse', text: spouse ? `Spouse of ${shortName(spouse)}` : 'Spouse' };
  } else if (row.personId && row.familyId) {
    const [match] = await findPeople(db, { familyId: row.familyId, query: '', personId: row.personId });
    if (match) who = { kind: 'person', displayName: match.displayName, relationText: match.relationText };
  }

  const dependants = await listDependants(db, requestId);
  return {
    fullName: `${row.firstName} ${row.lastName}`.trim(),
    familyLabel,
    who,
    dependants: dependants.map((d) => `${d.firstName} ${d.lastName}`.trim()),
    preferences: await getPreferences(db, row.accountId),
  };
}

import { and, asc, inArray, isNull, eq, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { household, membershipRequest, person, relationship } from '@/db/schema';
import { shortName } from './names';

/**
 * What the "find yourself" list may show: a short name, how the person is
 * related, and their household number. Nothing else (no dates of birth,
 * phones or addresses) may ever be added here.
 */
export interface PersonMatch {
  personId: string;
  displayName: string;
  relationText: string;
  householdNumber: string | null;
}

const LIMIT = 10;

/** Escapes LIKE wildcards so user input is matched literally. */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

type NameParts = { firstName: string; lastName: string; diedOn: string | null };

function label(p: NameParts): string {
  return shortName(p) + (p.diedOn ? ' (late)' : '');
}

/** The date (YYYY-MM-DD) 18 years before `now`: a person born after it is under 18. */
export function adultCutoff(now: Date): string {
  const d = new Date(now.getTime());
  d.setUTCFullYear(d.getUTCFullYear() - 18);
  return d.toISOString().slice(0, 10);
}

/**
 * With `claimableFor`, only people the applicant could actually claim are listed: no dependants (they are claimed by
 * their guardian), nobody deceased, nobody under 18, and nobody another request already holds (submitted, question or approved; drafts hold nobody).
 */
export interface FindOptions {
  claimableFor?: { requestId: string; now: Date };
}

/**
 * People of one family who have no account yet, whose first or last name
 * starts with `query` (case-insensitive). An empty query lists the first 10
 * by name. Gender is not recorded, so relations use the neutral "Child of".
 */
export async function findPeople(db: Db, input: { familyId: string; query: string; personId?: string }, options: FindOptions = {}): Promise<PersonMatch[]> {
  const term = input.query.trim();
  const conditions = [eq(person.familyId, input.familyId), isNull(person.accountId)];
  // One known person (the review step shows the person an applicant picked).
  if (input.personId) conditions.push(eq(person.id, input.personId));
  if (options.claimableFor) {
    const { requestId, now } = options.claimableFor;
    conditions.push(
      isNull(person.managedByPersonId),
      isNull(person.diedOn),
      or(isNull(person.bornOn), sql`${person.bornOn} <= ${adultCutoff(now)}`)!,
      sql`not exists (select 1 from ${membershipRequest} r where r.person_id = ${person.id} and r.id <> ${requestId} and r.status in ('submitted', 'question', 'approved'))`,
    );
  }
  if (term) {
    const pattern = `${escapeLike(term)}%`;
    conditions.push(
      or(
        sql`${person.firstName} ILIKE ${pattern} ESCAPE '\\'`,
        sql`${person.lastName} ILIKE ${pattern} ESCAPE '\\'`,
        sql`(${person.firstName} || ' ' || ${person.lastName}) ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  const rows = await db
    .select({
      id: person.id,
      firstName: person.firstName,
      lastName: person.lastName,
      diedOn: person.diedOn,
      householdNumber: household.number,
    })
    .from(person)
    .leftJoin(household, eq(household.id, person.householdId))
    .where(and(...conditions))
    .orderBy(asc(sql`lower(${person.firstName})`), asc(sql`lower(${person.lastName})`), asc(person.id))
    .limit(LIMIT);
  if (rows.length === 0) return [];

  const parentRows = await db
    .select({
      childId: relationship.relatedPersonId,
      firstName: person.firstName,
      lastName: person.lastName,
      diedOn: person.diedOn,
    })
    .from(relationship)
    .innerJoin(person, eq(person.id, relationship.personId))
    .where(and(eq(person.familyId, input.familyId), eq(relationship.kind, 'parent'), inArray(relationship.relatedPersonId, rows.map((r) => r.id))))
    .orderBy(asc(person.bornOn), asc(sql`lower(${person.firstName})`), asc(person.id));
  const parentsOf = new Map<string, string[]>();
  for (const p of parentRows) parentsOf.set(p.childId, [...(parentsOf.get(p.childId) ?? []), label(p)]);

  return rows.map((r) => {
    const parents = parentsOf.get(r.id) ?? [];
    return {
      personId: r.id,
      displayName: shortName(r),
      relationText: parents.length ? `Child of ${parents.join(' and ')}` : 'Family member',
      householdNumber: r.householdNumber,
    };
  });
}

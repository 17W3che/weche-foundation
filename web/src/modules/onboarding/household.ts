import { and, asc, count, eq } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { membershipRequest, onboardingDependant } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { householdDraft, type HouseholdDraft } from './draft';
import { ageOn, MAX_DEPENDANTS, todayOf, validateDependant, type DependantFields, type DependantInput } from './householdRules';

/**
 * Onboarding step 4, "Who do you look after?".
 *
 * Dependants are held on the request (`onboarding_dependant`) until approval; Task 11 turns them into people managed
 * by the new member, and no person row is made now. An invitation ("Invite them to create their own account") sends
 * nothing now: it is created after approval (a later sprint), the choice is only stored. Every change is audited in
 * the same transaction with counts and enum values only, never names or birth dates. Everything works only on the
 * applicant's own open draft request at step 4 or later, and the row is locked while it is checked, so the limit of
 * 12 holds when two adds run together.
 */

export interface HouseholdOptions {
  now?: () => Date;
  requestId?: string;
}
const clockOf = (options: HouseholdOptions) => (options.now ?? (() => new Date()))();

const audit = (tx: Tx, draft: HouseholdDraft, action: string, detail: Record<string, unknown>, options: HouseholdOptions) =>
  writeAudit(tx, { actorAccountId: draft.accountId, action, subjectType: 'membership_request', subjectId: draft.id, detail, requestId: options.requestId });

export interface DependantView {
  id: string;
  firstName: string;
  /** The applicant's last name when none was entered. */
  lastName: string;
  relation: string;
  mode: string;
  age: number;
}

/** The dependants on the request, oldest entry first, with the age worked out now. */
export async function listDependants(db: Db | Tx, requestId: string, options: HouseholdOptions = {}): Promise<DependantView[]> {
  const draft = await householdDraft(db, requestId);
  if (!draft) return [];
  const today = todayOf(clockOf(options));
  const rows = await db
    .select()
    .from(onboardingDependant)
    .where(eq(onboardingDependant.requestId, draft.id))
    .orderBy(asc(onboardingDependant.createdAt), asc(onboardingDependant.id));
  return rows.map((r) => ({ id: r.id, firstName: r.firstName, lastName: r.lastName ?? draft.lastName, relation: r.relation, mode: r.mode, age: ageOn(r.bornOn, today) }));
}

export type AddResult = { status: 'ok'; id: string } | { status: 'invalid'; fields: DependantFields } | { status: 'full' } | { status: 'unavailable' };

export async function addDependant(db: Db, input: DependantInput & { requestId: string }, options: HouseholdOptions = {}): Promise<AddResult> {
  const checked = validateDependant(input, todayOf(clockOf(options)));
  return db.transaction(async (tx): Promise<AddResult> => {
    const draft = await householdDraft(tx, input.requestId, true);
    if (!draft) return { status: 'unavailable' };
    if (!checked.ok) return { status: 'invalid', fields: checked.fields };
    const [{ n }] = await tx.select({ n: count() }).from(onboardingDependant).where(eq(onboardingDependant.requestId, draft.id));
    if (n >= MAX_DEPENDANTS) return { status: 'full' };
    const { firstName, lastName, bornOn, relation, mode } = checked.value;
    const [row] = await tx.insert(onboardingDependant).values({ requestId: draft.id, firstName, lastName, bornOn, relation, mode }).returning({ id: onboardingDependant.id });
    await audit(tx, draft, 'onboarding.dependant_added', { relation, mode, dependants: n + 1 }, options);
    return { status: 'ok', id: row.id };
  });
}

export async function removeDependant(db: Db, input: { requestId: string; dependantId: string }, options: HouseholdOptions = {}): Promise<{ status: 'ok' } | { status: 'missing' }> {
  return db.transaction(async (tx) => {
    const draft = await householdDraft(tx, input.requestId, true);
    if (!draft || !/^[0-9a-f-]{36}$/i.test(String(input.dependantId ?? ''))) return { status: 'missing' } as const;
    const gone = await tx
      .delete(onboardingDependant)
      .where(and(eq(onboardingDependant.id, input.dependantId), eq(onboardingDependant.requestId, draft.id)))
      .returning({ relation: onboardingDependant.relation, mode: onboardingDependant.mode });
    if (gone.length === 0) return { status: 'missing' } as const;
    const [{ n }] = await tx.select({ n: count() }).from(onboardingDependant).where(eq(onboardingDependant.requestId, draft.id));
    await audit(tx, draft, 'onboarding.dependant_removed', { relation: gone[0].relation, mode: gone[0].mode, dependants: n }, options);
    return { status: 'ok' } as const;
  });
}

/** "Continue" and "Skip for now": the household step is done (adding nobody is allowed); the request moves to step 5. */
export async function finishHousehold(db: Db, input: { requestId: string; skipped: boolean }, options: HouseholdOptions = {}): Promise<{ status: 'ok' } | { status: 'unavailable' }> {
  return db.transaction(async (tx) => {
    const draft = await householdDraft(tx, input.requestId, true);
    if (!draft) return { status: 'unavailable' } as const;
    const [{ n }] = await tx.select({ n: count() }).from(onboardingDependant).where(eq(onboardingDependant.requestId, draft.id));
    if (draft.step < 5) await tx.update(membershipRequest).set({ currentStep: 5 }).where(eq(membershipRequest.id, draft.id));
    await audit(tx, draft, 'onboarding.household_done', { skipped: input.skipped, dependants: n }, options);
    return { status: 'ok' } as const;
  });
}


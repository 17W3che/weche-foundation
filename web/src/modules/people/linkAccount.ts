import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { account, family, person } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { adultCutoff } from './search';

/**
 * Bootstrap (`npm run account:link`): ties an existing account to its person record from the CSV import, so that
 * person can invite others. Only approval does this for people who join through the app; the first members (the
 * committee) are made with `npm run account:create` and linked with this.
 *
 * One transaction, both rows locked: the account must exist, be active and have no person yet; the person must be
 * of the named family with that import ref, have no account, be alive and be an adult (or have no birth date).
 * Audited as `people.account_linked` without names or addresses.
 */
export type LinkResult =
  | { status: 'ok'; personId: string }
  | { status: 'no_account' | 'account_inactive' | 'account_has_person' | 'no_person' | 'person_has_account' | 'deceased' | 'under_18' };

export async function linkAccountToPerson(
  db: Db,
  input: { email: string; familyName: string; importRef: string },
  options: { now?: () => Date; requestId?: string } = {},
): Promise<LinkResult> {
  const now = (options.now ?? (() => new Date()))();
  const email = String(input.email ?? '').trim().toLowerCase();
  const familyName = String(input.familyName ?? '').trim().replace(/\s+family$/i, '');
  const importRef = String(input.importRef ?? '').trim();
  return db.transaction(async (tx): Promise<LinkResult> => {
    const [acc] = await tx.select({ id: account.id, status: account.status }).from(account).where(eq(account.email, email)).for('update');
    if (!acc) return { status: 'no_account' };
    if (acc.status !== 'active') return { status: 'account_inactive' };
    const [already] = await tx.select({ id: person.id }).from(person).where(eq(person.accountId, acc.id));
    if (already) return { status: 'account_has_person' };

    const [target] = await tx
      .select({ id: person.id, accountId: person.accountId, diedOn: person.diedOn, bornOn: person.bornOn })
      .from(person)
      .innerJoin(family, eq(family.id, person.familyId))
      .where(and(sql`lower(${family.name}) = lower(${familyName})`, eq(person.importRef, importRef)))
      .for('update', { of: person });
    if (!target || !importRef) return { status: 'no_person' };
    if (target.accountId !== null) return { status: 'person_has_account' };
    if (target.diedOn !== null) return { status: 'deceased' };
    if (target.bornOn !== null && target.bornOn > adultCutoff(now)) return { status: 'under_18' };

    await tx.update(person).set({ accountId: acc.id }).where(eq(person.id, target.id));
    await writeAudit(tx, {
      actorAccountId: null,
      action: 'people.account_linked',
      subjectType: 'person',
      subjectId: target.id,
      detail: { account_id: acc.id, via: 'link-account script' },
      requestId: options.requestId,
    });
    return { status: 'ok', personId: target.id };
  });
}

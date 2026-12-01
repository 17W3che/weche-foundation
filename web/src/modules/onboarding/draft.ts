import { eq } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { membershipRequest } from '@/db/schema';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface HouseholdDraft {
  id: string;
  accountId: string;
  lastName: string;
  step: number;
}

/**
 * The applicant's open draft request at step 4 or later (after a family or person was chosen), optionally locked
 * for the rest of the transaction. Steps 4 and 5 (household, preferences) work only on this.
 */
export async function householdDraft(db: Db | Tx, requestId: string, lock = false): Promise<HouseholdDraft | null> {
  if (!UUID.test(String(requestId ?? ''))) return null;
  const query = db
    .select({ id: membershipRequest.id, accountId: membershipRequest.accountId, lastName: membershipRequest.lastName, status: membershipRequest.status, step: membershipRequest.currentStep })
    .from(membershipRequest)
    .where(eq(membershipRequest.id, requestId));
  const [row] = await (lock ? query.for('update') : query);
  if (!row || row.status !== 'draft' || row.step < 4) return null;
  return { id: row.id, accountId: row.accountId, lastName: row.lastName, step: row.step };
}

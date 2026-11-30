import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { person } from '@/db/schema';

/** The person record linked to an account, if any. */
export async function personForAccount(db: Db, accountId: string): Promise<{ personId: string; familyId: string } | null> {
  const [row] = await db.select({ personId: person.id, familyId: person.familyId }).from(person).where(eq(person.accountId, accountId)).limit(1);
  return row ?? null;
}

import { and, eq, isNull } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { authSession } from '@/db/schema';

/**
 * Signs the account out everywhere: sets `revoked_at` on every unrevoked session. Pass the caller's
 * transaction so the revoke commits with whatever caused it. Returns how many sessions were revoked.
 */
export async function revokeAllSessions(db: Db | Tx, accountId: string, now: Date = new Date()): Promise<number> {
  const revoked = await db
    .update(authSession)
    .set({ revokedAt: now })
    .where(and(eq(authSession.accountId, accountId), isNull(authSession.revokedAt)))
    .returning({ id: authSession.id });
  return revoked.length;
}

import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { account, roleGrant, type Role } from '@/db/schema';
import { scryptHasher } from '@/modules/identity/password';

/**
 * DEVELOPMENT AND TEST DATA ONLY.
 *
 * Every seeded account uses this password. It exists so developers and the
 * automated tests can sign in to a local database. It must never be used for
 * a real account, and seeding refuses to run when NODE_ENV=production.
 */
export const SEED_PASSWORD = 'weche-local-dev-only-1';

export const SEED_ACCOUNTS: ReadonlyArray<{ email: string; roles: readonly Role[] }> = [
  { email: 'member@example.test', roles: ['member'] },
  { email: 'committee@example.test', roles: ['committee'] },
  { email: 'both@example.test', roles: ['member', 'committee'] },
];

function refuseInProduction() {
  if (process.env.NODE_ENV === 'production') throw new Error('Seeding is disabled when NODE_ENV=production');
}

/**
 * Creates or refreshes one account (idempotent): sets the password hash and
 * status, and adds any missing role grants. Returns the account id.
 */
export async function upsertAccount(
  db: Db,
  input: { email: string; password: string; roles: readonly Role[]; status?: string },
): Promise<string> {
  refuseInProduction();
  const passwordHash = await scryptHasher.hash(input.password);
  const status = input.status ?? 'active';
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(account)
      .values({ email: input.email, passwordHash, status })
      .onConflictDoUpdate({ target: account.email, set: { passwordHash, status } })
      .returning({ id: account.id });
    for (const role of input.roles) {
      const existing = await tx
        .select({ id: roleGrant.id })
        .from(roleGrant)
        .where(and(eq(roleGrant.accountId, row.id), eq(roleGrant.role, role)))
        .limit(1);
      if (existing.length === 0) await tx.insert(roleGrant).values({ accountId: row.id, role });
    }
    return row.id;
  });
}

/** Seeds the three development accounts. Safe to run repeatedly. */
export async function seedDevAccounts(db: Db): Promise<void> {
  refuseInProduction();
  for (const { email, roles } of SEED_ACCOUNTS) {
    await upsertAccount(db, { email, password: SEED_PASSWORD, roles });
  }
}

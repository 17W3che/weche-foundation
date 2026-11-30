import { randomBytes } from 'node:crypto';
import type { Db } from '@/db/client';
import { account, roleGrant, ROLES, type Role } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { scryptHasher } from './password';

export class AccountExistsError extends Error {
  constructor() {
    super('An account with that email already exists');
  }
}

/**
 * Creates a real account with a generated password and writes an audit entry,
 * in one transaction. Returns the password ONCE; it is never stored in clear.
 * Refuses to touch an existing account (unlike the development seed).
 */
export async function createAccount(
  db: Db,
  input: { email: string; roles: readonly Role[] },
): Promise<{ accountId: string; password: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Not a valid email address');
  if (input.roles.length === 0) throw new Error('At least one role is required');
  for (const r of input.roles) if (!ROLES.includes(r)) throw new Error(`Unknown role: ${r}`);

  const password = randomBytes(18).toString('base64url');
  const passwordHash = await scryptHasher.hash(password);
  const accountId = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(account)
      .values({ email, passwordHash })
      .onConflictDoNothing({ target: account.email })
      .returning({ id: account.id });
    if (rows.length === 0) throw new AccountExistsError();
    const id = rows[0].id;
    for (const role of input.roles) await tx.insert(roleGrant).values({ accountId: id, role });
    await writeAudit(tx, {
      actorAccountId: null,
      action: 'account.created',
      subjectType: 'account',
      subjectId: id,
      detail: { roles: [...input.roles], via: 'create-account script' },
    });
    return id;
  });
  return { accountId, password };
}

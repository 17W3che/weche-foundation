import type { Db } from '@/db/client';
import { account, roleGrant, type Role } from '@/db/schema';
import { scryptHasher } from '@/modules/identity/password';
import { importPeopleCsv } from '@/modules/people/importCsv';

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
      await tx.insert(roleGrant).values({ accountId: row.id, role }).onConflictDoNothing({ target: [roleGrant.accountId, roleGrant.role] });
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

/**
 * Obviously fake people for three families, shaped like the Figma "find
 * yourself" screen: Margaret family has two "Amina W." (one a child of
 * Samuel W. (late) and Grace W., one a child of Peter W. and Jane W.) and an
 * "Amina O.". Loaded through the same CSV importer real data will use.
 */
const SEED_PEOPLE_CSV = [
  'ref,family,first_name,last_name,born_on,died_on,household,father_ref,mother_ref,spouse_ref,married_on',
  'seed-m1,Margaret,Samuel,Wexample,1948-04-02,2015-03-01,M-A,,,seed-m2,1972-06-10',
  'seed-m2,Margaret,Grace,Wexample,1952-09-14,,M-A,,,seed-m1,',
  'seed-m3,Margaret,Amina,Wexample,1980-01-20,,M-A,seed-m1,seed-m2,,',
  'seed-m4,Margaret,Peter,Wexample,1955-07-07,,M-B,,,seed-m5,1980-05-05',
  'seed-m5,Margaret,Jane,Wexample,1958-11-30,,M-B,,,seed-m4,',
  'seed-m6,Margaret,Amina,Wexample,1990-03-03,,M-B,seed-m4,seed-m5,,',
  'seed-m7,Margaret,Joseph,Oexample,1960-02-02,,M-C,,,,',
  'seed-m8,Margaret,Amina,Oexample,1992-12-12,,M-C,seed-m7,,,',
  'seed-d1,David,Daniel,Dexample,1950-05-01,,D-A,,,seed-d2,1975-01-01',
  'seed-d2,David,Esther,Dexample,1954-08-08,,D-A,,,seed-d1,',
  'seed-d3,David,Tobias,Dexample,1982-10-10,,D-A,seed-d1,seed-d2,,',
  'seed-d4,David,Naomi,Dexample,1985-06-06,,D-A,seed-d1,seed-d2,,',
  'seed-w1,William,Walter,Wexample,1945-03-03,,W-A,,,seed-w2,1970-02-02',
  'seed-w2,William,Hannah,Wexample,1949-09-09,,W-A,,,seed-w1,',
  'seed-w3,William,Wanda,Wexample,1975-07-07,,W-A,seed-w1,seed-w2,,',
].join('\n');

/** Seeds the fake people. Safe to run repeatedly (matched on the import ref). */
export async function seedDevPeople(db: Db): Promise<{ people: number }> {
  refuseInProduction();
  const result = await importPeopleCsv(db, SEED_PEOPLE_CSV, { dryRun: false });
  if (result.errors.length) throw new Error(`Seed people failed: ${result.errors.map((e) => `line ${e.line}: ${e.message}`).join('; ')}`);
  return { people: result.people };
}

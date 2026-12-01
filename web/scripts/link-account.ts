import { existsSync } from 'node:fs';
import { createDb } from '../src/db/client';
import { linkAccountToPerson } from '../src/modules/people/linkAccount';

// Usage: npm run account:link -- <email> <family name> <person ref>
// Ties an existing, active account (made with account:create) to its imported person record (the `ref` column of the
// people CSV), so that person can invite others. Example: npm run account:link -- grace@example.com David d-12
if (existsSync('.env')) process.loadEnvFile('.env');

const MESSAGES: Record<string, string> = {
  no_account: 'No account has that email. Create it first with npm run account:create.',
  account_inactive: 'That account is not active.',
  account_has_person: 'That account is already linked to a person.',
  no_person: 'No person with that ref in that family. Check the family name and the ref column of the CSV.',
  person_has_account: 'That person is already linked to an account.',
  deceased: 'That person is recorded as deceased.',
  under_18: 'That person is under 18. Children are managed by a guardian, not linked to an account.',
};

const [email, familyName, ref] = process.argv.slice(2);
if (!email || !familyName || !ref) {
  console.error('Usage: npm run account:link -- <email> <family name> <person ref>');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { db, close } = createDb(url, { max: 1 });
try {
  const result = await linkAccountToPerson(db, { email, familyName, importRef: ref });
  if (result.status === 'ok') {
    console.log(`Linked ${email} to person ${ref} of the ${familyName} family`);
  } else {
    console.error(MESSAGES[result.status]);
    process.exitCode = 1;
  }
} finally {
  await close();
}

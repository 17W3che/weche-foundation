import { existsSync } from 'node:fs';
import { createDb } from '../src/db/client';
import { ROLES, type Role } from '../src/db/schema';
import { createAccount } from '../src/modules/identity/createAccount';

// Usage: npm run account:create -- person@example.com member,committee
// Prints a generated password once. Share it over a private channel and ask the person to choose their own at /reset.
// A family member who should be able to invite others also needs their person record: npm run account:link.
if (existsSync('.env')) process.loadEnvFile('.env');

const [email, rolesArg] = process.argv.slice(2);
if (!email || !rolesArg) {
  console.error('Usage: create-account <email> <role[,role]>   roles: ' + ROLES.join(', '));
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { db, close } = createDb(url, { max: 1 });
try {
  const { password } = await createAccount(db, { email, roles: rolesArg.split(',') as Role[] });
  console.log(`Created ${email}\nPassword (shown once): ${password}`);
} finally {
  await close();
}

import { existsSync } from 'node:fs';
import { createDb } from '../src/db/client';
import { SEED_ACCOUNTS, seedDevAccounts, seedDevPeople } from '../src/db/seed';

// Development only: creates the three local test accounts and some fake people (see src/db/seed.ts
// for the dev-only password). Refuses to run with NODE_ENV=production.
if (existsSync('.env')) process.loadEnvFile('.env');

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed: NODE_ENV is production');
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { db, close } = createDb(url, { max: 1 });
try {
  await seedDevAccounts(db);
  console.log(`Seeded ${SEED_ACCOUNTS.length} development accounts`);
  const { people } = await seedDevPeople(db);
  console.log(`Seeded ${people} development people`);
} finally {
  await close();
}

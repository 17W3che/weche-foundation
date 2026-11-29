import { existsSync } from 'node:fs';
import { createDb } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';

if (existsSync('.env')) process.loadEnvFile('.env');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { db, close } = createDb(url, { max: 1 });
try {
  await runMigrations(db);
  console.log('Migrations applied');
} finally {
  await close();
}

import { existsSync, readFileSync } from 'node:fs';
import { createDb } from '../src/db/client';
import { importPeopleCsv } from '../src/modules/people/importCsv';

// Usage: npm run people:import -- path/to/people.csv [--dry-run]
// Loads people into the database named by DATABASE_URL (and nowhere else).
// Format and rules: docs/engineering/people-import.md
// Exits non-zero when the file has errors; nothing is written in that case.
if (existsSync('.env')) process.loadEnvFile('.env');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const rest = args.filter((a) => a !== '--dry-run');
const flags = rest.filter((a) => a.startsWith('-'));
const files = rest.filter((a) => !a.startsWith('-'));
if (flags.length || files.length !== 1) {
  console.error('Usage: npm run people:import -- <file.csv> [--dry-run]');
  if (flags.length) console.error(`Unknown option(s): ${flags.join(' ')}. The database always comes from DATABASE_URL.`);
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

let text: string;
try {
  text = readFileSync(files[0], 'utf8');
} catch (error) {
  console.error(`Cannot read ${files[0]}: ${(error as Error).message}`);
  process.exit(1);
}

if (!dryRun) {
  try {
    const u = new URL(url);
    console.log(`Writing to database ${u.pathname.replace(/^\//, '')} on ${u.host}`);
  } catch {
    console.error('DATABASE_URL is not a valid URL');
    process.exit(1);
  }
}

const { db, close } = createDb(url, { max: 1 });
let failed = false;
try {
  const result = await importPeopleCsv(db, text, { dryRun });
  console.log(`${dryRun ? 'Dry run (nothing written)' : 'Imported'}: ${result.people} people, ${result.households} households, ${result.relationships} relationships`);
  if (result.errors.length) {
    failed = true;
    console.error(`${result.errors.length} error(s); nothing was written:`);
    for (const e of result.errors) console.error(`  line ${e.line}: ${e.message}`);
  }
} finally {
  await close();
}
process.exit(failed ? 1 : 0);

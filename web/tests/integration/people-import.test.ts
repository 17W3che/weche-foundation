import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importPeopleCsv } from '@/modules/people/importCsv';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.cleanup();
});

const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await t.client.unsafe(sql, params as never[])) as unknown as R[];
const count = async (table: string) => Number((await q<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`))[0].n);

const HEADER = 'ref,family,first_name,last_name,born_on,died_on,household,father_ref,mother_ref,spouse_ref,married_on';
const GOOD = [
  HEADER,
  'p1,Margaret,Samuel,Wanjiru,1950-02-03,2015-03-01,H1,,,p2,1975-06-01',
  'p2,Margaret,Grace,Wanjiru,1955-01-01,,H1,,,p1,',
  'p3,Margaret,Amina,Wanjiru,1980-05-05,,H1,p1,p2,,',
  'p4,Margaret,Peter,Wanjiru,,,,,,,',
  'p5,David,Child,Odhiambo,,,,p4,,,',
].join('\n');
const FIXED = GOOD.replace('p5,David,Child,Odhiambo,,,,p4,,,', 'p5,David,Child,Odhiambo,,,,,,,');

describe('importPeopleCsv', () => {
  it('dry run reports counts and changes nothing', async () => {
    const r = await importPeopleCsv(t.db, FIXED, { dryRun: true });
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ people: 5, households: 1, relationships: 3 });
    expect(await count('person')).toBe(0);
    expect(await count('household')).toBe(0);
    expect(await count('relationship')).toBe(0);
    expect(await count('audit_log')).toBe(0);
  });

  it('imports people, households, parent and single spouse edges; audits counts only', async () => {
    // p5 is in David family but p4 is in Margaret: cross-family parent ref is an error
    const bad = await importPeopleCsv(t.db, GOOD, { dryRun: false });
    expect(bad.errors.map((e) => e.line)).toEqual([6]);
    expect(await count('person')).toBe(0);

    const r = await importPeopleCsv(t.db, FIXED, { dryRun: false });
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ people: 5, households: 1, relationships: 3 });
    expect(await count('person')).toBe(5);
    expect(await count('household')).toBe(1);
    const spouse = await q(`SELECT p.first_name, r.married_on::text FROM relationship r JOIN person p ON p.id = r.person_id WHERE kind = 'spouse'`);
    expect(spouse).toEqual([{ first_name: 'Samuel', married_on: '1975-06-01' }]);
    expect(await count(`relationship WHERE kind = 'parent'`)).toBe(2);
    const audit = await q<{ detail: Record<string, unknown>; action: string }>(`SELECT action, detail FROM audit_log WHERE action = 'people.imported'`);
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toEqual({ people: 5, households: 1, relationships: 3 });
  });

  it('re-running the same file does not duplicate anything', async () => {
    const csv = FIXED;
    const before = [await count('person'), await count('household'), await count('relationship')];
    const r = await importPeopleCsv(t.db, csv, { dryRun: false });
    expect(r.errors).toEqual([]);
    expect([await count('person'), await count('household'), await count('relationship')]).toEqual(before);
  });

  it('re-running updates changed fields', async () => {
    const csv = GOOD.replace('p5,David,Child,Odhiambo,,,,p4,,,', 'p5,David,Renamed,Odhiambo,,,,,,,');
    await importPeopleCsv(t.db, csv, { dryRun: false });
    const rows = await q(`SELECT first_name FROM person WHERE import_ref = 'p5'`);
    expect(rows).toEqual([{ first_name: 'Renamed' }]);
    expect(await count('person')).toBe(5);
  });

  it('collects all errors with line numbers and rolls everything back', async () => {
    const before = await count('person');
    const csv = [
      HEADER,
      'x1,Nowhere,A,B,,,,,,,',
      'x2,Margaret,C,D,31/12/1990,,,,,,',
      'x3,Margaret,E,F,,,,ghost,,,',
      'x1,Margaret,G,H,,,,,,,',
      ',Margaret,I,J,,,,,,,',
      'x6,Margaret,,K,,,,,,,',
      'x7,Margaret,L,M,,,,,,x8,',
    ].join('\n');
    const r = await importPeopleCsv(t.db, csv, { dryRun: false });
    const lines = r.errors.map((e) => e.line);
    expect(lines).toEqual(expect.arrayContaining([2, 3, 4, 5, 6, 7, 8]));
    expect(r.errors.find((e) => e.line === 2)!.message).toMatch(/family/i);
    expect(r.errors.find((e) => e.line === 3)!.message).toMatch(/date/i);
    expect(r.errors.find((e) => e.line === 4)!.message).toMatch(/ghost/);
    expect(await count('person')).toBe(before);
  });

  it('a bad header is an error', async () => {
    const r = await importPeopleCsv(t.db, 'ref,family\nx,Margaret', { dryRun: false });
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.errors[0].line).toBe(1);
  });

  it('handles quoted fields, CRLF, and blank lines', async () => {
    const csv = [HEADER, 'q1,Beth,"Mary, Ann","O""Neil",,,,,,,', '', 'q2,Beth,Jo,Neil,,,,,,,'].join('\r\n');
    const r = await importPeopleCsv(t.db, csv, { dryRun: false });
    expect(r.errors).toEqual([]);
    expect(await q(`SELECT first_name, last_name FROM person WHERE import_ref = 'q1'`)).toEqual([{ first_name: 'Mary, Ann', last_name: 'O"Neil' }]);
  });

  it('relationships are idempotent when a parent is added later', async () => {
    const csv1 = [HEADER, 'r1,Salome,Kid,Z,,,,,,,', 'r2,Salome,Dad,Z,,,,,,,'].join('\n');
    await importPeopleCsv(t.db, csv1, { dryRun: false });
    const csv2 = [HEADER, 'r1,Salome,Kid,Z,,,,r2,,,', 'r2,Salome,Dad,Z,,,,,,,'].join('\n');
    await importPeopleCsv(t.db, csv2, { dryRun: false });
    await importPeopleCsv(t.db, csv2, { dryRun: false });
    expect(await count(`relationship r JOIN person p ON p.id = r.person_id WHERE p.import_ref = 'r2'`)).toBe(1);
  });
});

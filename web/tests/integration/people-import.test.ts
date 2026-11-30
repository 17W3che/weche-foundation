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

describe('importPeopleCsv: households on re-run', () => {
  it('moving one person to a new label gives them a new household', async () => {
    const f = 'Mary';
    const v1 = [HEADER, `h1,${f},A,X,,,L1,,,,`, `h2,${f},B,X,,,L1,,,,`, `h3,${f},C,X,,,L1,,,,`].join('\n');
    await importPeopleCsv(t.db, v1, { dryRun: false });
    const hh = async (ref: string) => (await q<{ household_id: string }>(`SELECT household_id FROM person WHERE import_ref = $1`, [ref]))[0].household_id;
    const [a, b, c] = [await hh('h1'), await hh('h2'), await hh('h3')];
    expect(a).toBe(b);
    expect(a).toBe(c);
    const v2 = [HEADER, `h1,${f},A,X,,,L1,,,,`, `h2,${f},B,X,,,L1,,,,`, `h3,${f},C,X,,,L2,,,,`].join('\n');
    const r = await importPeopleCsv(t.db, v2, { dryRun: false });
    expect(r.households).toBe(2);
    expect(await hh('h1')).toBe(a);
    expect(await hh('h2')).toBe(a);
    const moved = await hh('h3');
    expect(moved).not.toBe(a);
    // and re-running v2 is stable
    await importPeopleCsv(t.db, v2, { dryRun: false });
    expect(await hh('h3')).toBe(moved);
    expect(await hh('h1')).toBe(a);
  });

  it('renaming a label keeps the household', async () => {
    const f = 'Tabitha';
    await importPeopleCsv(t.db, [HEADER, `n1,${f},A,X,,,Old,,,,`, `n2,${f},B,X,,,Old,,,,`].join('\n'), { dryRun: false });
    const before = await q(`SELECT household_id FROM person WHERE import_ref IN ('n1','n2')`);
    await importPeopleCsv(t.db, [HEADER, `n1,${f},A,X,,,New,,,,`, `n2,${f},B,X,,,New,,,,`].join('\n'), { dryRun: false });
    const after = await q(`SELECT household_id FROM person WHERE import_ref IN ('n1','n2')`);
    expect(after).toEqual(before);
  });
});

describe('importPeopleCsv: relationship validation', () => {
  const run = (rowsText: string[]) => importPeopleCsv(t.db, [HEADER, ...rowsText].join('\n'), { dryRun: true });

  it('rejects a parent loop and reports rows on it', async () => {
    const r = await run(['c1,Elizabeth,A,X,,,,c2,,,', 'c2,Elizabeth,B,X,,,,c1,,,', 'c3,Elizabeth,C,X,,,,,,,']);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3]);
    expect(r.errors[0].message).toMatch(/loop/);
  });

  it('rejects a longer loop through the mother side', async () => {
    const r = await run(['d1,Elizabeth,A,X,,,,,d2,,', 'd2,Elizabeth,B,X,,,,d3,,,', 'd3,Elizabeth,C,X,,,,d1,,,']);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 4]);
  });

  it('rejects father_ref equal to mother_ref', async () => {
    const r = await run(['e1,Elizabeth,A,X,,,,e2,e2,,', 'e2,Elizabeth,B,X,,,,,,,']);
    expect(r.errors).toEqual([{ line: 2, message: expect.stringMatching(/same person/) }]);
  });

  it('rejects a parent who is also the spouse, either way round', async () => {
    const r1 = await run(['f1,Elizabeth,A,X,,,,f2,,f2,', 'f2,Elizabeth,B,X,,,,,,,']);
    expect(r1.errors.map((e) => e.line)).toEqual([2]);
    const r2 = await run(['g1,Elizabeth,A,X,,,,g2,,,', 'g2,Elizabeth,B,X,,,,,,g1,']);
    expect(r2.errors.map((e) => e.line)).toEqual([3]);
  });

  it('rejects self parent, self spouse and married_on without a spouse', async () => {
    const r = await run(['s1,Elizabeth,A,X,,,,s1,,,', 's2,Elizabeth,B,X,,,,,,s2,', 's3,Elizabeth,C,X,,,,,,,2000-01-01']);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 4]);
    expect(r.errors[0].message).toMatch(/same person/);
    expect(r.errors[2].message).toMatch(/needs a spouse_ref/);
  });
});

describe('importPeopleCsv: file shape', () => {
  it('rejects an unterminated quote with its starting line', async () => {
    const r = await importPeopleCsv(t.db, `${HEADER}\nu1,Beth,"Open,X,,,,,,,\nu2,Beth,A,B,,,,,,,`, { dryRun: true });
    expect(r.errors).toEqual([{ line: 2, message: expect.stringMatching(/Unterminated quote/) }]);
  });

  it('rejects duplicate header names', async () => {
    const r = await importPeopleCsv(t.db, `${HEADER},ref\nu1,Beth,A,B,,,,,,,,`, { dryRun: true });
    expect(r.errors[0].message).toMatch(/Duplicate column/);
  });
});


import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { family, household, person, relationship } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';

export interface ImportError {
  line: number;
  message: string;
}
export interface ImportResult {
  people: number;
  households: number;
  relationships: number;
  errors: ImportError[];
}

export const IMPORT_COLUMNS = [
  'ref',
  'family',
  'first_name',
  'last_name',
  'born_on',
  'died_on',
  'household',
  'father_ref',
  'mother_ref',
  'spouse_ref',
  'married_on',
] as const;
type Column = (typeof IMPORT_COLUMNS)[number];
type Row = { line: number } & Record<Column, string>;

/** Minimal RFC 4180 reader: quoted fields, doubled quotes, CRLF or LF, blank lines skipped. */
export function parseCsv(text: string): { line: number; fields: string[] }[] {
  const out: { line: number; fields: string[] }[] = [];
  const src = text.replace(/^﻿/, '');
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  let touched = false;
  const endRecord = () => {
    fields.push(field);
    if (touched && !(fields.length === 1 && fields[0].trim() === '')) out.push({ line: startLine, fields });
    fields = [];
    field = '';
    touched = false;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (c === '\n') line++;
        field += c;
      }
      continue;
    }
    if (!touched) startLine = line;
    if (c === '"') {
      inQuotes = true;
      touched = true;
    } else if (c === ',') {
      fields.push(field);
      field = '';
      touched = true;
    } else if (c === '\r') {
      if (src[i + 1] === '\n') i++;
      endRecord();
      line++;
    } else if (c === '\n') {
      endRecord();
      line++;
    } else {
      field += c;
      touched = true;
    }
  }
  if (touched || field) endRecord();
  return out;
}

function validIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Imports people from CSV text. All-or-nothing: every problem is collected
 * (with its line number) before anything is written, and the write happens in
 * one transaction. Re-running a file is safe: people are matched on
 * (family, ref) and relationships are only added when missing.
 * With `dryRun` nothing is written and no audit row is made; the counts are
 * what a real run would process (people, distinct households and relationships
 * listed in the file).
 */
export async function importPeopleCsv(db: Db, csvText: string, opts: { dryRun: boolean }): Promise<ImportResult> {
  const result: ImportResult = { people: 0, households: 0, relationships: 0, errors: [] };
  const fail = (line: number, message: string) => result.errors.push({ line, message });

  const records = parseCsv(csvText);
  if (records.length === 0) {
    fail(1, 'The file is empty');
    return result;
  }
  const header = records[0].fields.map((h) => h.trim());
  const missing = IMPORT_COLUMNS.filter((c) => !header.includes(c));
  const unknown = header.filter((h) => !(IMPORT_COLUMNS as readonly string[]).includes(h));
  if (missing.length || unknown.length) {
    if (missing.length) fail(records[0].line, `Missing column(s): ${missing.join(', ')}`);
    if (unknown.length) fail(records[0].line, `Unknown column(s): ${unknown.join(', ')}`);
    return result;
  }

  const rows: Row[] = [];
  for (const rec of records.slice(1)) {
    if (rec.fields.length !== header.length) {
      fail(rec.line, `Expected ${header.length} columns but found ${rec.fields.length}`);
      continue;
    }
    const row = { line: rec.line } as Row;
    header.forEach((h, i) => {
      row[h as Column] = rec.fields[i].trim();
    });
    rows.push(row);
  }

  const families = await db.select({ id: family.id, name: family.name }).from(family);
  const familyByName = new Map(families.map((f) => [f.name.toLowerCase(), f.id]));

  const byRef = new Map<string, Row>();
  const familyOf = new Map<string, string>();
  for (const r of rows) {
    if (!r.ref) {
      fail(r.line, 'ref is required');
      continue;
    }
    const prior = byRef.get(r.ref);
    if (prior) {
      fail(r.line, `Duplicate ref "${r.ref}" (first used on line ${prior.line})`);
      continue;
    }
    byRef.set(r.ref, r);
    const fid = familyByName.get(r.family.toLowerCase());
    if (!fid) fail(r.line, `Unknown family "${r.family}"`);
    else familyOf.set(r.ref, fid);
  }

  for (const r of rows) {
    if (!r.ref || byRef.get(r.ref) !== r) continue;
    if (!r.first_name) fail(r.line, 'first_name is required');
    if (!r.last_name) fail(r.line, 'last_name is required');
    for (const col of ['born_on', 'died_on', 'married_on'] as const) {
      if (r[col] && !validIsoDate(r[col])) fail(r.line, `${col} must be a date like 2024-03-31 (got "${r[col]}")`);
    }
    for (const col of ['father_ref', 'mother_ref', 'spouse_ref'] as const) {
      const target = r[col];
      if (!target) continue;
      if (target === r.ref) fail(r.line, `${col} cannot point to the same person`);
      else if (!byRef.has(target)) fail(r.line, `${col} "${target}" is not a ref in this file`);
      else if (familyOf.get(target) !== familyOf.get(r.ref) && familyOf.has(target) && familyOf.has(r.ref)) {
        fail(r.line, `${col} "${target}" belongs to a different family`);
      }
    }
    if (r.married_on && !r.spouse_ref) fail(r.line, 'married_on needs a spouse_ref');
  }
  if (result.errors.length) {
    result.errors.sort((a, b) => a.line - b.line);
    return result;
  }

  // Valid from here on. Work out what to write.
  const householdKeys = new Set<string>();
  for (const r of rows) if (r.household) householdKeys.add(`${familyOf.get(r.ref)}\u0000${r.household}`);

  const parentEdges: { parent: string; child: string }[] = [];
  const spouseEdges = new Map<string, { a: string; b: string; marriedOn: string | null }>();
  for (const r of rows) {
    if (r.father_ref) parentEdges.push({ parent: r.father_ref, child: r.ref });
    if (r.mother_ref) parentEdges.push({ parent: r.mother_ref, child: r.ref });
    if (r.spouse_ref) {
      const [a, b] = r.ref < r.spouse_ref ? [r.ref, r.spouse_ref] : [r.spouse_ref, r.ref];
      const key = `${a}\u0000${b}`;
      const prior = spouseEdges.get(key);
      spouseEdges.set(key, { a, b, marriedOn: prior?.marriedOn ?? (r.married_on || null) });
    }
  }
  result.people = rows.length;
  result.households = householdKeys.size;
  result.relationships = parentEdges.length + spouseEdges.size;
  if (opts.dryRun) return result;

  await db.transaction(async (tx) => {
    // Households: reuse the one an already-imported member of the same label has, else create one.
    const householdId = new Map<string, string>();
    for (const key of householdKeys) {
      const [fid, label] = key.split('\u0000');
      const refs = rows.filter((r) => r.household === label && familyOf.get(r.ref) === fid).map((r) => r.ref);
      const existing = await tx
        .select({ householdId: person.householdId })
        .from(person)
        .where(sql`${person.familyId} = ${fid} AND ${person.importRef} IN ${refs} AND ${person.householdId} IS NOT NULL`)
        .limit(1);
      if (existing[0]?.householdId) householdId.set(key, existing[0].householdId);
      else {
        const [created] = await tx.insert(household).values({ familyId: fid }).returning({ id: household.id });
        householdId.set(key, created.id);
      }
    }

    const personId = new Map<string, string>();
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const saved = await tx
        .insert(person)
        .values(
          chunk.map((r) => ({
            familyId: familyOf.get(r.ref)!,
            importRef: r.ref,
            firstName: r.first_name,
            lastName: r.last_name,
            bornOn: r.born_on || null,
            diedOn: r.died_on || null,
            householdId: r.household ? householdId.get(`${familyOf.get(r.ref)}\u0000${r.household}`)! : null,
          })),
        )
        .onConflictDoUpdate({
          target: [person.familyId, person.importRef],
          targetWhere: sql`${person.importRef} is not null`,
          set: {
            firstName: sql`excluded.first_name`,
            lastName: sql`excluded.last_name`,
            bornOn: sql`excluded.born_on`,
            diedOn: sql`excluded.died_on`,
            householdId: sql`excluded.household_id`,
          },
        })
        .returning({ id: person.id, importRef: person.importRef });
      for (const s of saved) personId.set(s.importRef!, s.id);
    }

    const edges = [
      ...parentEdges.map((e) => ({
        personId: personId.get(e.parent)!,
        relatedPersonId: personId.get(e.child)!,
        kind: 'parent' as const,
        marriedOn: null,
      })),
      ...[...spouseEdges.values()].map((e) => ({
        personId: personId.get(e.a)!,
        relatedPersonId: personId.get(e.b)!,
        kind: 'spouse' as const,
        marriedOn: e.marriedOn,
      })),
    ];
    for (let i = 0; i < edges.length; i += 500) {
      await tx.insert(relationship).values(edges.slice(i, i + 500)).onConflictDoNothing();
    }

    await writeAudit(tx, {
      actorAccountId: null,
      action: 'people.imported',
      detail: { people: result.people, households: result.households, relationships: result.relationships },
    });
  });
  return result;
}

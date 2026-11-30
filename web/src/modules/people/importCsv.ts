import { inArray, sql } from 'drizzle-orm';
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
export function parseCsv(text: string): { records: { line: number; fields: string[] }[]; unterminatedQuoteLine: number | null } {
  const out: { line: number; fields: string[] }[] = [];
  const src = text.replace(/^\uFEFF/, '');
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  let touched = false;
  let quoteLine = 0;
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
      quoteLine = line;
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
  if (inQuotes) return { records: out, unterminatedQuoteLine: quoteLine };
  if (touched || field) endRecord();
  return { records: out, unterminatedQuoteLine: null };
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

  const { records, unterminatedQuoteLine } = parseCsv(csvText);
  if (unterminatedQuoteLine !== null) {
    fail(unterminatedQuoteLine, 'Unterminated quote: a field opened with " is never closed');
    return result;
  }
  if (records.length === 0) {
    fail(1, 'The file is empty');
    return result;
  }
  const header = records[0].fields.map((h) => h.trim());
  const dupHeaders = header.filter((h, i) => header.indexOf(h) !== i);
  if (dupHeaders.length) {
    fail(records[0].line, `Duplicate column name(s): ${[...new Set(dupHeaders)].join(', ')}`);
    return result;
  }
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
    if (r.father_ref && r.father_ref === r.mother_ref) fail(r.line, 'father_ref and mother_ref cannot be the same person');
    if (r.spouse_ref && (r.spouse_ref === r.father_ref || r.spouse_ref === r.mother_ref)) {
      fail(r.line, 'A parent cannot also be the spouse');
    }
  }
  // A person cannot be their own ancestor, and a couple cannot also be parent and child.
  const parentsOfRef = (ref: string) => [byRef.get(ref)?.father_ref, byRef.get(ref)?.mother_ref].filter((x): x is string => !!x && x !== ref && byRef.has(x));
  const state = new Map<string, 1 | 2>();
  const cycleLines = new Set<number>();
  const visit = (ref: string, stack: string[]) => {
    state.set(ref, 1);
    stack.push(ref);
    for (const parent of parentsOfRef(ref)) {
      if (state.get(parent) === 1) {
        for (const member of stack.slice(stack.indexOf(parent))) cycleLines.add(byRef.get(member)!.line);
      } else if (!state.has(parent)) visit(parent, stack);
    }
    stack.pop();
    state.set(ref, 2);
  };
  for (const ref of byRef.keys()) if (!state.has(ref)) visit(ref, []);
  for (const line of cycleLines) fail(line, 'Parent links form a loop (a person cannot be their own ancestor)');
  for (const r of rows) {
    if (!r.ref || byRef.get(r.ref) !== r || !r.spouse_ref || !byRef.has(r.spouse_ref)) continue;
    if (parentsOfRef(r.spouse_ref).includes(r.ref)) {
      fail(r.line, 'A parent and child cannot be listed as spouses');
    }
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
    // Households: one per (family, label). Reuse an existing household only when the
    // label's already-imported members all sit in it and no other label has a larger claim.
    const refList = rows.map((r) => r.ref);
    const current = refList.length
      ? await tx
          .select({ familyId: person.familyId, importRef: person.importRef, householdId: person.householdId })
          .from(person)
          .where(inArray(person.importRef, refList))
      : [];
    const currentHousehold = new Map<string, string | null>();
    for (const c of current) currentHousehold.set(`${c.familyId}\u0000${c.importRef}`, c.householdId);
    const claims = new Map<string, Map<string, number>>(); // key -> household id -> members in it
    for (const key of householdKeys) {
      const [fid, label] = key.split('\u0000');
      const counts = new Map<string, number>();
      for (const r of rows) {
        if (r.household !== label || familyOf.get(r.ref) !== fid) continue;
        const h = currentHousehold.get(`${fid}\u0000${r.ref}`);
        if (h) counts.set(h, (counts.get(h) ?? 0) + 1);
      }
      claims.set(key, counts);
    }
    const owner = new Map<string, string>(); // household id -> label key that keeps it
    for (const [key, counts] of claims) {
      if (counts.size !== 1) continue;
      const [h, n] = [...counts][0];
      const rival = owner.get(h);
      if (!rival || n > claims.get(rival)!.get(h)! || (n === claims.get(rival)!.get(h)! && key < rival)) owner.set(h, key);
    }
    const householdId = new Map<string, string>();
    for (const [h, key] of owner) householdId.set(key, h);
    for (const key of [...householdKeys].sort()) {
      if (householdId.has(key)) continue;
      const [fid] = key.split('\u0000');
      const [created] = await tx.insert(household).values({ familyId: fid }).returning({ id: household.id });
      householdId.set(key, created.id);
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

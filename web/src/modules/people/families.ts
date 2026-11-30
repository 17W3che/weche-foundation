import { asc } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { family } from '@/db/schema';

export interface FamilyOption {
  id: string;
  name: string;
  /** Display text, e.g. "David family". */
  label: string;
}

export async function listFamilies(db: Db): Promise<FamilyOption[]> {
  const rows = await db.select({ id: family.id, name: family.name }).from(family).orderBy(asc(family.sortOrder));
  return rows.map((r) => ({ ...r, label: `${r.name} family` }));
}

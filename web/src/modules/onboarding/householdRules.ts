/**
 * Onboarding step 4 ("Who do you look after?"): the rules for a dependant, shared by the form (live) and the server
 * (authoritative). Pure: safe to import in client components. Dates are 'YYYY-MM-DD' strings in UTC; an age is
 * computed from the birth date every time it is shown and never stored.
 */

export const MAX_DEPENDANTS = 12;
export const MAX_DEPENDANT_NAME = 60;
/** An invitation to create their own account is only offered from this age. */
export const MIN_INVITE_AGE = 13;
export const ADULT_AGE = 18;
export const MAX_AGE_YEARS = 120;

export const RELATIONS = ['son', 'daughter', 'other'] as const;
export const MODES = ['manage', 'invite'] as const;
export type Relation = (typeof RELATIONS)[number];
export type Mode = (typeof MODES)[number];

export const HOUSEHOLD_MESSAGES = {
  firstNameMissing: 'Enter their first name',
  nameTooLong: `Use ${MAX_DEPENDANT_NAME} characters or fewer`,
  bornOnMissing: 'Enter their date of birth',
  bornOnInvalid: 'Enter a real date, for example 2017-03-02',
  bornOnFuture: 'The date of birth must be in the past',
  bornOnOld: `The date of birth cannot be more than ${MAX_AGE_YEARS} years ago`,
  relation: 'Choose son, daughter or other',
  mode: 'Choose how you want to add them',
  tooYoungToInvite: `An invitation is only possible from age ${MIN_INVITE_AGE}`,
  tooMany: `You can add up to ${MAX_DEPENDANTS} children or dependants`,
} as const;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today's calendar date in UTC. */
export function todayOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** True when the text is a real calendar date. */
export function isRealDate(value: string): boolean {
  const m = DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Whole years between the dates (the birthday counts on the day itself; 29 February counts from 1 March in other years). */
export function ageOn(bornOn: string, today: string): number {
  if (!isRealDate(bornOn) || !isRealDate(today)) return 0;
  const [by, bm, bd] = bornOn.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return Math.max(0, age);
}

/** The oldest allowed birth date for `today`: exactly 120 years ago (29 February falls back to 28 February). */
function oldestBirth(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y - MAX_AGE_YEARS, m - 1, d));
  if (date.getUTCMonth() !== m - 1) date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

export interface DependantInput {
  firstName: string;
  lastName: string;
  bornOn: string;
  relation: string;
  mode: string;
}
export interface DependantValue {
  firstName: string;
  lastName: string | null;
  bornOn: string;
  relation: Relation;
  mode: Mode;
}
export type DependantFields = Partial<Record<'firstName' | 'lastName' | 'bornOn' | 'relation' | 'mode' | 'form', string>>;
export type DependantCheck = { ok: true; value: DependantValue } | { ok: false; fields: DependantFields };

export function validateDependant(input: DependantInput, today: string): DependantCheck {
  const firstName = String(input.firstName ?? '').trim();
  const lastName = String(input.lastName ?? '').trim();
  const bornOn = String(input.bornOn ?? '').trim();
  const relation = String(input.relation ?? '');
  const mode = String(input.mode ?? '');
  const fields: DependantFields = {};

  if (firstName === '') fields.firstName = HOUSEHOLD_MESSAGES.firstNameMissing;
  else if (firstName.length > MAX_DEPENDANT_NAME) fields.firstName = HOUSEHOLD_MESSAGES.nameTooLong;
  if (lastName.length > MAX_DEPENDANT_NAME) fields.lastName = HOUSEHOLD_MESSAGES.nameTooLong;

  if (bornOn === '') fields.bornOn = HOUSEHOLD_MESSAGES.bornOnMissing;
  else if (!isRealDate(bornOn)) fields.bornOn = HOUSEHOLD_MESSAGES.bornOnInvalid;
  else if (bornOn >= today) fields.bornOn = HOUSEHOLD_MESSAGES.bornOnFuture;
  else if (bornOn < oldestBirth(today)) fields.bornOn = HOUSEHOLD_MESSAGES.bornOnOld;

  if (!(RELATIONS as readonly string[]).includes(relation)) fields.relation = HOUSEHOLD_MESSAGES.relation;
  if (!(MODES as readonly string[]).includes(mode)) fields.mode = HOUSEHOLD_MESSAGES.mode;
  else if (mode === 'invite' && !fields.bornOn && ageOn(bornOn, today) < MIN_INVITE_AGE) fields.mode = HOUSEHOLD_MESSAGES.tooYoungToInvite;

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { firstName, lastName: lastName === '' ? null : lastName, bornOn, relation: relation as Relation, mode: mode as Mode } };
}

export function relationLabel(relation: string): string {
  return relation === 'son' ? 'Son' : relation === 'daughter' ? 'Daughter' : 'Dependant';
}

/** "Daughter · age 9 · you manage this account until they turn 18" (neutral wording: the records hold no gender). */
export function dependantLine(d: { relation: string; age: number; mode: string }): string {
  const head = `${relationLabel(d.relation)} · age ${d.age}`;
  if (d.mode === 'invite') return `${head} · will be invited to create their own account`;
  if (d.age >= ADULT_AGE) return `${head} · you manage this dependant`;
  return `${head} · you manage this account until they turn ${ADULT_AGE}`;
}

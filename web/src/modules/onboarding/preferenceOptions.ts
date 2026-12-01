/**
 * Onboarding step 5 ("Make it comfortable"): the choices, shared by the form and the server. Pure: safe in client
 * components. The language choice is stored only: translations come later.
 */

export const TEXT_COOKIE = 'weche_text';
export const TEXT_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 3600;

export const TEXT_SIZES = [
  { value: 'standard', label: 'Standard', scale: '100%' },
  { value: 'large', label: 'Large', scale: '112.5%' },
  { value: 'extra_large', label: 'Extra large', scale: '125%' },
] as const;
export type TextSize = (typeof TEXT_SIZES)[number]['value'];

export const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'sw', label: 'Kiswahili' },
] as const;
export type Language = (typeof LANGUAGES)[number]['value'];

/** In the order of the Figma screen. */
export const REMINDERS = [
  { value: 'contributions', label: 'Contributions' },
  { value: 'events', label: 'Events' },
  { value: 'benevolent', label: 'Benevolent fund renewals' },
  { value: 'elections', label: 'Elections' },
] as const;
export type Reminder = (typeof REMINDERS)[number]['value'];

export const DEFAULT_TEXT_SIZE: TextSize = 'standard';

export function parseTextSize(value: unknown): TextSize | null {
  return TEXT_SIZES.find((s) => s.value === value)?.value ?? null;
}
export function parseLanguage(value: unknown): Language | null {
  return LANGUAGES.find((l) => l.value === value)?.value ?? null;
}
/** Known reminders only, each once, in the screen's order; null when anything unknown is present. */
export function parseReminders(value: unknown): Reminder[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((v) => REMINDERS.some((r) => r.value === v))) return null;
  return REMINDERS.filter((r) => value.includes(r.value)).map((r) => r.value);
}

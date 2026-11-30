import { isCommonPassword } from './commonPasswords';

export const MIN_PASSWORD_LENGTH = 10;

export type PasswordProblem = 'too_short' | 'common' | 'same_as_email';

/** The rules a new password must meet, in the order they are shown. Empty means acceptable. */
export function checkPasswordRules(password: string, email: string): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  if ([...password].length < MIN_PASSWORD_LENGTH) problems.push('too_short');
  if (isCommonPassword(password)) problems.push('common');
  const local = email.slice(0, Math.max(email.lastIndexOf('@'), 0) || email.length).trim().toLowerCase();
  if (local.length > 0 && password.normalize('NFC').trim().toLowerCase() === local.normalize('NFC')) problems.push('same_as_email');
  return problems;
}

export type NewAccountPasswordProblem = 'too_short' | 'common' | 'personal';

/** Names and email local parts this short are too common inside other words to forbid. */
const MIN_PERSONAL_LENGTH = 4;

const fold = (value: string) => value.normalize('NFC').trim().toLowerCase();

/**
 * The three rules shown while creating an account (Figma "Create your account"): at least 10 characters, not a
 * common password, and "different from your name and email": it must not contain the first name, the last name or
 * the email local part when that is 4 or more characters long, and must not equal the local part at all.
 */
export function checkNewAccountPassword(password: string, person: { email: string; firstName: string; lastName: string }): NewAccountPasswordProblem[] {
  const problems: NewAccountPasswordProblem[] = [];
  if ([...password].length < MIN_PASSWORD_LENGTH) problems.push('too_short');
  if (isCommonPassword(password)) problems.push('common');
  const folded = fold(password);
  const at = person.email.lastIndexOf('@');
  const local = fold(at > 0 ? person.email.slice(0, at) : person.email);
  const parts = [fold(person.firstName), fold(person.lastName), local].filter((part) => [...part].length >= MIN_PERSONAL_LENGTH);
  if (folded.length > 0 && ((local.length > 0 && folded === local) || parts.some((part) => folded.includes(part)))) problems.push('personal');
  return problems;
}

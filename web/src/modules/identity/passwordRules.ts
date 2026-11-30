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

import { MAX_EMAIL, MAX_PASSWORD } from '@/modules/identity/limits';
import { checkNewAccountPassword, type NewAccountPasswordProblem } from '@/modules/identity/passwordRules';

/**
 * Onboarding step 1 ("Create your account"): field checks shared by the form (live) and the server (authoritative).
 * Pure: safe to import in client components.
 */

export const MAX_NAME = 100;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export const ACCOUNT_STEP_MESSAGES = {
  firstNameMissing: 'Enter your first name as in the family records',
  lastNameMissing: 'Enter your last name as in the family records',
  nameTooLong: `Use ${MAX_NAME} characters or fewer`,
  emailMissing: 'Enter your email address',
  emailShape: 'Enter an email address like name@example.com',
  emailNotInvited: 'Use the email address your invitation was sent to',
  passwordMissing: 'Choose a password',
  passwordRules: 'Choose a password that meets all three rules below',
  noInvitation: 'Open the invitation link from your email to join.',
  exists: 'You may already have an account. Try signing in or resetting your password.',
} as const;

/** The live checklist under the password, in the Figma order. */
export const PASSWORD_CHECKLIST: ReadonlyArray<{ problem: NewAccountPasswordProblem; label: string }> = [
  { problem: 'too_short', label: 'At least 10 characters' },
  { problem: 'common', label: 'Not a common password' },
  { problem: 'personal', label: 'Different from your name and email' },
];

export interface AccountStepInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
}

export type FieldErrors = Partial<Record<'firstName' | 'lastName' | 'email' | 'password' | 'form', string>>;

export type AccountStepCheck = { ok: true; value: AccountStepInput } | { ok: false; fields: FieldErrors };

export function validateAccountStep(input: AccountStepInput): AccountStepCheck {
  const firstName = String(input.firstName ?? '').trim();
  const lastName = String(input.lastName ?? '').trim();
  const email = String(input.email ?? '').trim().toLowerCase();
  const password = String(input.password ?? '');
  const fields: FieldErrors = {};

  if (firstName === '') fields.firstName = ACCOUNT_STEP_MESSAGES.firstNameMissing;
  else if (firstName.length > MAX_NAME) fields.firstName = ACCOUNT_STEP_MESSAGES.nameTooLong;
  if (lastName === '') fields.lastName = ACCOUNT_STEP_MESSAGES.lastNameMissing;
  else if (lastName.length > MAX_NAME) fields.lastName = ACCOUNT_STEP_MESSAGES.nameTooLong;
  if (email === '') fields.email = ACCOUNT_STEP_MESSAGES.emailMissing;
  else if (email.length > MAX_EMAIL || !EMAIL_SHAPE.test(email)) fields.email = ACCOUNT_STEP_MESSAGES.emailShape;
  if (password === '') fields.password = ACCOUNT_STEP_MESSAGES.passwordMissing;
  else if (password.length > MAX_PASSWORD || checkNewAccountPassword(password, { email, firstName, lastName }).length > 0) {
    fields.password = ACCOUNT_STEP_MESSAGES.passwordRules;
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { firstName, lastName, email, password } };
}

/** "Fix 2 things to continue" over the form, or null when only a form-level message is set. */
export function fixSummary(fields: FieldErrors): string | null {
  const n = Object.keys(fields).filter((key) => key !== 'form').length;
  if (n === 0) return null;
  return `Fix ${n} ${n === 1 ? 'thing' : 'things'} to continue`;
}

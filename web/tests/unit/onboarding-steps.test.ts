import { describe, expect, it } from 'vitest';
import { checkNewAccountPassword } from '@/modules/identity/passwordRules';
import { ACCOUNT_STEP_MESSAGES, fixSummary, PASSWORD_CHECKLIST, validateAccountStep } from '@/modules/onboarding/steps';

const good = { firstName: 'Amina', lastName: 'Wexample', email: 'amina@example.test', password: 'blue-river-stones-9' };

describe('checkNewAccountPassword', () => {
  it('accepts a long, uncommon, impersonal password', () => {
    expect(checkNewAccountPassword(good.password, good)).toEqual([]);
  });
  it('flags short and common passwords', () => {
    expect(checkNewAccountPassword('short', good)).toContain('too_short');
    expect(checkNewAccountPassword('password123', good)).toContain('common');
  });
  it('flags a password containing the first or last name (4+ letters) or the email local part, in any case', () => {
    expect(checkNewAccountPassword('my-AMINA-house-1', good)).toEqual(['personal']);
    expect(checkNewAccountPassword('the-wexample-clan', good)).toEqual(['personal']);
    expect(checkNewAccountPassword('xx-amina-xx-yy', { ...good, firstName: 'Zed', lastName: 'Oyo', email: 'amina@example.test' })).toEqual(['personal']);
  });
  it('ignores names shorter than 4 letters, but not a password equal to the local part', () => {
    expect(checkNewAccountPassword('zed-and-oyo-river', { ...good, firstName: 'Zed', lastName: 'Oyo', email: 'abc@example.test' })).toEqual([]);
    expect(checkNewAccountPassword('abcdefghij', { ...good, email: 'abcdefghij@example.test' })).toEqual(['personal']);
  });
});

describe('validateAccountStep', () => {
  it('passes good input, trimmed, with a normalised email', () => {
    expect(validateAccountStep({ ...good, firstName: ' Amina ', email: ' Amina@Example.TEST ' })).toEqual({
      ok: true,
      value: { firstName: 'Amina', lastName: 'Wexample', email: 'amina@example.test', password: good.password },
    });
  });

  it('keys errors by field with the spec texts', () => {
    const result = validateAccountStep({ firstName: ' ', lastName: '', email: 'nope', password: 'short' });
    expect(result).toEqual({
      ok: false,
      fields: {
        firstName: 'Enter your first name as in the family records',
        lastName: 'Enter your last name as in the family records',
        email: 'Enter an email address like name@example.com',
        password: 'Choose a password that meets all three rules below',
      },
    });
    expect(validateAccountStep({ ...good, email: '', password: '' })).toEqual({
      ok: false,
      fields: { email: ACCOUNT_STEP_MESSAGES.emailMissing, password: ACCOUNT_STEP_MESSAGES.passwordMissing },
    });
  });

  it('caps the length of every field', () => {
    const long = 'a'.repeat(101);
    const result = validateAccountStep({ ...good, firstName: long, lastName: long, email: `${'a'.repeat(250)}@x.test`, password: 'p'.repeat(1025) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fields).sort()).toEqual(['email', 'firstName', 'lastName', 'password']);
  });

  it('lists the checklist in the Figma order', () => {
    expect(PASSWORD_CHECKLIST.map((r) => r.label)).toEqual(['At least 10 characters', 'Not a common password', 'Different from your name and email']);
  });
});

describe('fixSummary', () => {
  it('counts the things to fix', () => {
    expect(fixSummary({ firstName: 'x' })).toBe('Fix 1 thing to continue');
    expect(fixSummary({ firstName: 'x', email: 'y' })).toBe('Fix 2 things to continue');
    expect(fixSummary({ form: 'x' })).toBeNull();
  });
});

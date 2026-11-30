import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS, isCommonPassword } from '@/modules/identity/commonPasswords';
import { checkPasswordRules } from '@/modules/identity/passwordRules';

describe('common passwords', () => {
  it('has at least 200 lowercase entries', () => {
    expect(COMMON_PASSWORDS.size).toBeGreaterThanOrEqual(200);
    for (const word of COMMON_PASSWORDS) expect(word).toBe(word.toLowerCase());
  });

  it('matches case-insensitively', () => {
    expect(isCommonPassword('PassWord123')).toBe(true);
    expect(isCommonPassword('QWERTY123')).toBe(true);
    expect(isCommonPassword('a-fresh-password-9')).toBe(false);
  });
});

describe('checkPasswordRules', () => {
  it('lists every broken rule', () => {
    expect(checkPasswordRules('short', 'a@example.test')).toEqual(['too_short']);
    expect(checkPasswordRules('password', 'a@example.test')).toEqual(['too_short', 'common']);
    expect(checkPasswordRules('password123', 'a@example.test')).toEqual(['common']);
    expect(checkPasswordRules('Amina.Wanjiru', 'amina.wanjiru@example.test')).toEqual(['same_as_email']);
    expect(checkPasswordRules('a-fresh-password-9', 'a@example.test')).toEqual([]);
  });

  it('counts characters, not bytes', () => {
    expect(checkPasswordRules('éééééééééé', 'a@example.test')).toEqual([]);
    expect(checkPasswordRules('ééééééééé', 'a@example.test')).toEqual(['too_short']);
  });
});

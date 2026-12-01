import { describe, expect, it } from 'vitest';
import { ageOn, dependantLine, MAX_DEPENDANTS, MIN_INVITE_AGE, relationLabel, todayOf, validateDependant } from '@/modules/onboarding/householdRules';

describe('ageOn', () => {
  it('counts whole years and moves up on the birthday', () => {
    expect(ageOn('2017-06-15', '2026-06-14')).toBe(8);
    expect(ageOn('2017-06-15', '2026-06-15')).toBe(9);
    expect(ageOn('2017-06-15', '2026-12-31')).toBe(9);
  });
  it('handles 29 February birthdays', () => {
    expect(ageOn('2016-02-29', '2026-02-28')).toBe(9);
    expect(ageOn('2016-02-29', '2026-03-01')).toBe(10);
  });
  it('is 0 for a baby under one and never negative', () => {
    expect(ageOn('2026-01-10', '2026-06-01')).toBe(0);
    expect(ageOn('2027-01-10', '2026-06-01')).toBe(0);
  });
});

describe('todayOf', () => {
  it('is the UTC calendar date', () => {
    expect(todayOf(new Date('2026-11-30T23:59:59.000Z'))).toBe('2026-11-30');
  });
});

const TODAY = '2026-11-30';
const valid = { firstName: 'Tiana', lastName: '', bornOn: '2017-03-02', relation: 'daughter', mode: 'manage' };

describe('validateDependant', () => {
  it('accepts a normal child and trims names; a blank last name becomes null', () => {
    expect(validateDependant({ ...valid, firstName: '  Tiana ' }, TODAY)).toEqual({
      ok: true,
      value: { firstName: 'Tiana', lastName: null, bornOn: '2017-03-02', relation: 'daughter', mode: 'manage' },
    });
    const withLast = validateDependant({ ...valid, lastName: ' Wanjiru ' }, TODAY);
    expect(withLast.ok && withLast.value.lastName).toBe('Wanjiru');
  });
  it('needs a first name of 1 to 60 characters, and a last name of at most 60', () => {
    expect(validateDependant({ ...valid, firstName: ' ' }, TODAY)).toMatchObject({ ok: false, fields: { firstName: expect.any(String) } });
    expect(validateDependant({ ...valid, firstName: 'a'.repeat(61) }, TODAY)).toMatchObject({ ok: false, fields: { firstName: expect.any(String) } });
    expect(validateDependant({ ...valid, firstName: 'a'.repeat(60) }, TODAY).ok).toBe(true);
    expect(validateDependant({ ...valid, lastName: 'a'.repeat(61) }, TODAY)).toMatchObject({ ok: false, fields: { lastName: expect.any(String) } });
  });
  it('needs a real date in the past, not more than 120 years ago', () => {
    for (const bornOn of ['', 'yesterday', '2017-13-01', '2017-02-30', '2026-11-30', '2027-01-01']) {
      expect(validateDependant({ ...valid, bornOn }, TODAY), bornOn).toMatchObject({ ok: false, fields: { bornOn: expect.any(String) } });
    }
    expect(validateDependant({ ...valid, bornOn: '2026-11-29' }, TODAY).ok).toBe(true);
    expect(validateDependant({ ...valid, bornOn: '1906-11-30' }, TODAY)).toMatchObject({ ok: true });
    expect(validateDependant({ ...valid, bornOn: '1906-11-29' }, TODAY)).toMatchObject({ ok: false, fields: { bornOn: expect.any(String) } });
  });
  it('only knows son, daughter and other; manage and invite', () => {
    expect(validateDependant({ ...valid, relation: 'cousin' }, TODAY)).toMatchObject({ ok: false, fields: { relation: expect.any(String) } });
    expect(validateDependant({ ...valid, mode: 'later' }, TODAY)).toMatchObject({ ok: false, fields: { mode: expect.any(String) } });
  });
  it('offers an invitation only from age 13', () => {
    expect(MIN_INVITE_AGE).toBe(13);
    expect(validateDependant({ ...valid, bornOn: '2013-12-01', mode: 'invite' }, TODAY)).toMatchObject({ ok: false, fields: { mode: expect.any(String) } }); // 12
    expect(validateDependant({ ...valid, bornOn: '2013-11-30', mode: 'invite' }, TODAY).ok).toBe(true); // 13 today
    expect(validateDependant({ ...valid, bornOn: '2000-01-01', mode: 'invite' }, TODAY).ok).toBe(true);
  });
  it('has a limit of 12', () => expect(MAX_DEPENDANTS).toBe(12));
});

describe('dependantLine', () => {
  it('says the applicant manages the account until they turn 18, in neutral words', () => {
    expect(relationLabel('daughter')).toBe('Daughter');
    expect(relationLabel('other')).toBe('Dependant');
    expect(dependantLine({ relation: 'daughter', age: 9, mode: 'manage' })).toBe('Daughter · age 9 · you manage this account until they turn 18');
    expect(dependantLine({ relation: 'son', age: 17, mode: 'manage' })).toBe('Son · age 17 · you manage this account until they turn 18');
  });
  it('does not promise a handover for an adult dependant, and says an invited person will be invited', () => {
    expect(dependantLine({ relation: 'other', age: 20, mode: 'manage' })).toBe('Dependant · age 20 · you manage this dependant');
    expect(dependantLine({ relation: 'son', age: 15, mode: 'invite' })).toBe('Son · age 15 · will be invited to create their own account');
  });
});

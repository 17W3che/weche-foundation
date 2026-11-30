import { describe, expect, it } from 'vitest';
import { shortName } from '@/modules/people/names';

describe('shortName', () => {
  it('shows the first name and the first letter of the last name', () => {
    expect(shortName({ firstName: 'Amina', lastName: 'Wanjiru' })).toBe('Amina W.');
  });
  it('shows only the first name when there is no last name', () => {
    expect(shortName({ firstName: 'Amina', lastName: '' })).toBe('Amina');
    expect(shortName({ firstName: 'Amina', lastName: '   ' })).toBe('Amina');
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scryptHasher } from '@/modules/identity/password';

describe('scryptHasher', () => {
  it('verifies its own hash and rejects a wrong password', async () => {
    const stored = await scryptHasher.hash('correct horse');
    expect(stored).toMatch(/^\$scrypt\$ln=15,r=8,p=1\$/);
    expect(await scryptHasher.verify('correct horse', stored)).toBe(true);
    expect(await scryptHasher.verify('wrong horse', stored)).toBe(false);
  });

  it.each([
    ['ln too high, r too high', 'ln=20,r=99,p=1'],
    ['ln too high', 'ln=21,r=8,p=1'],
    ['ln too low', 'ln=10,r=8,p=1'],
    ['r too high', 'ln=15,r=17,p=1'],
    ['p too high', 'ln=15,r=8,p=5'],
  ])('rejects a tampered hash (%s) without hashing', async (_name, params) => {
    const stored = await scryptHasher.hash('pw');
    const tampered = stored.replace('ln=15,r=8,p=1', params);
    const started = performance.now();
    expect(await scryptHasher.verify('pw', tampered)).toBe(false);
    expect(performance.now() - started).toBeLessThan(20);
  });
});

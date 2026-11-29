import { describe, expect, it } from 'vitest';

describe('smoke', () => {
  it('does basic arithmetic', () => {
    expect(1 + 1).toBe(2);
  });

  it('runs in the test environment', () => {
    expect(process.env.NODE_ENV).toBe('test');
  });
});

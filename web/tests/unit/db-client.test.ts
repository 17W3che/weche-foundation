import { afterEach, describe, expect, it, vi } from 'vitest';

describe('db client module', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('can be imported without DATABASE_URL (the database is only needed on first use)', async () => {
    vi.stubEnv('DATABASE_URL', '');
    delete process.env.DATABASE_URL;
    vi.resetModules();
    const mod = await import('@/db/client');
    expect(typeof mod.withTransaction).toBe('function');
    expect(() => mod.withTransaction(async () => 1)).toThrow('DATABASE_URL is not set');
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isCodeValid, lockStatus, recordAttempt } from '@/modules/identity/lockout';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t?.cleanup();
});

const T0 = new Date('2026-01-01T12:00:00.000Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const MIN = 60;

let n = 0;
async function newAccount(): Promise<string> {
  const [acc] = await t.client.unsafe(`INSERT INTO account (email) VALUES ('lock${n++}@example.test') RETURNING id`);
  return acc.id as string;
}

const attempt = (id: string, succeeded: boolean, now: Date, kind: 'password' | 'second_step' = 'password') =>
  t.withTransaction((tx) => recordAttempt(tx, id, kind, succeeded, now));
const status = (id: string, now: Date) => t.withTransaction((tx) => lockStatus(tx, id, now));
const lockedAudits = async (id: string) =>
  (await t.client.unsafe(`SELECT * FROM audit_log WHERE action = 'auth.locked' AND subject_id = $1`, [id])) as unknown as Array<
    Record<string, unknown>
  >;

async function fail(id: string, count: number, start = 0) {
  for (let i = 0; i < count; i++) await attempt(id, false, at(start + i));
}

describe('lockStatus', () => {
  it('is not locked with no attempts', async () => {
    expect(await status(await newAccount(), T0)).toEqual({ locked: false });
  });

  it('is not locked after 4 failures', async () => {
    const id = await newAccount();
    await fail(id, 4);
    expect(await status(id, at(10))).toEqual({ locked: false });
  });

  it('locks after 5 failures until 15 minutes after the fifth', async () => {
    const id = await newAccount();
    await fail(id, 5); // fifth at +4s
    expect(await status(id, at(5))).toEqual({ locked: true, until: at(4 + 15 * MIN) });
  });

  it('counts failures of either kind', async () => {
    const id = await newAccount();
    await attempt(id, false, at(0), 'password');
    await attempt(id, false, at(1), 'second_step');
    await attempt(id, false, at(2), 'password');
    await attempt(id, false, at(3), 'second_step');
    await attempt(id, false, at(4), 'password');
    expect((await status(id, at(5))).locked).toBe(true);
  });

  it('still reports locked when a correct attempt is recorded during the lock', async () => {
    const id = await newAccount();
    await fail(id, 5);
    await attempt(id, true, at(60));
    expect(await status(id, at(61))).toEqual({ locked: true, until: at(4 + 15 * MIN) });
  });

  it('is unlocked once the window has passed (boundary inclusive of until)', async () => {
    const id = await newAccount();
    await fail(id, 5);
    const until = at(4 + 15 * MIN);
    expect((await status(id, new Date(until.getTime() - 1))).locked).toBe(true);
    expect(await status(id, until)).toEqual({ locked: false });
    expect(await status(id, at(60 * MIN))).toEqual({ locked: false });
  });

  it('starts counting again from zero after the lock expires', async () => {
    const id = await newAccount();
    await fail(id, 5);
    const later = 4 + 16 * MIN;
    await fail(id, 4, later);
    expect(await status(id, at(later + 10))).toEqual({ locked: false });
    await attempt(id, false, at(later + 10));
    expect(await status(id, at(later + 11))).toEqual({ locked: true, until: at(later + 10 + 15 * MIN) });
  });

  it('a success resets the count', async () => {
    const id = await newAccount();
    await fail(id, 4);
    await attempt(id, true, at(10));
    await fail(id, 4, 20);
    expect(await status(id, at(30))).toEqual({ locked: false });
    await attempt(id, false, at(31));
    expect((await status(id, at(32))).locked).toBe(true);
  });

  it('failures during the lock do not extend it', async () => {
    const id = await newAccount();
    await fail(id, 5);
    await attempt(id, false, at(100));
    await attempt(id, false, at(200));
    expect(await status(id, at(300))).toEqual({ locked: true, until: at(4 + 15 * MIN) });
    expect(await status(id, at(4 + 15 * MIN))).toEqual({ locked: false });
  });

  it('is per account', async () => {
    const a = await newAccount();
    const b = await newAccount();
    await fail(a, 5);
    expect((await status(a, at(5))).locked).toBe(true);
    expect(await status(b, at(5))).toEqual({ locked: false });
  });
});

describe('recordAttempt audit', () => {
  it('writes exactly one auth.locked row at the fifth failure, none for later failures', async () => {
    const id = await newAccount();
    await fail(id, 4);
    expect(await lockedAudits(id)).toHaveLength(0);
    await attempt(id, false, at(4));
    const rows = await lockedAudits(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_account_id: id,
      subject_type: 'account',
      subject_id: id,
      detail: { kind: 'password', attempts: 5 },
    });
    await attempt(id, false, at(5));
    await attempt(id, false, at(6));
    await attempt(id, true, at(7));
    expect(await lockedAudits(id)).toHaveLength(1);
  });

  it('writes a new auth.locked row when a later lock begins', async () => {
    const id = await newAccount();
    await fail(id, 5);
    await fail(id, 5, 20 * MIN);
    expect(await lockedAudits(id)).toHaveLength(2);
  });

  it('stores the attempt row with the injected time and kind', async () => {
    const id = await newAccount();
    await attempt(id, true, at(42), 'second_step');
    const [row] = await t.client.unsafe(`SELECT kind, succeeded, at FROM auth_attempt WHERE account_id = $1`, [id]);
    expect(row.kind).toBe('second_step');
    expect(row.succeeded).toBe(true);
    expect(new Date(row.at as string).toISOString()).toBe(at(42).toISOString());
  });

  it('throws for an account that does not exist', async () => {
    await expect(attempt('00000000-0000-0000-0000-000000000000', false, T0)).rejects.toThrow();
  });

  it('rolls the attempt back with the caller transaction', async () => {
    const id = await newAccount();
    await expect(
      t.withTransaction(async (tx) => {
        await recordAttempt(tx, id, 'password', false, T0);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const [row] = await t.client.unsafe(`SELECT count(*)::int AS c FROM auth_attempt WHERE account_id = $1`, [id]);
    expect(row.c).toBe(0);
  });
});

describe('concurrency', () => {
  it('serialises simultaneous failures: one lock, one audit row', async () => {
    const id = await newAccount();
    await Promise.all(Array.from({ length: 5 }, () => attempt(id, false, T0)));
    expect(await status(id, at(1))).toEqual({ locked: true, until: at(15 * MIN) });
    expect(await lockedAudits(id)).toHaveLength(1);
  });

  it('serialises more simultaneous failures than the threshold', async () => {
    const id = await newAccount();
    await Promise.all(Array.from({ length: 8 }, () => attempt(id, false, T0)));
    expect((await status(id, at(1))).locked).toBe(true);
    expect(await lockedAudits(id)).toHaveLength(1);
  });
});

describe('isCodeValid', () => {
  const issued = new Date('2026-01-01T12:00:00.000Z');
  const after = (ms: number) => new Date(issued.getTime() + ms);
  it('is true at 9:59', () => expect(isCodeValid(issued, after((9 * 60 + 59) * 1000))).toBe(true));
  it('is true at exactly 10:00 (inclusive)', () => expect(isCodeValid(issued, after(10 * 60 * 1000))).toBe(true));
  it('is false at 10:01', () => expect(isCodeValid(issued, after((10 * 60 + 1) * 1000))).toBe(false));
  it('is true immediately', () => expect(isCodeValid(issued, issued)).toBe(true));
  it('is false when issued in the future (clock skew or tampering)', () =>
    expect(isCodeValid(after(1), issued)).toBe(false));
});

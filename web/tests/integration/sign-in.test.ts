import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_ACCOUNTS, SEED_PASSWORD, seedDevAccounts, upsertAccount } from '@/db/seed';
import { createMemoryCodeSender } from '@/modules/identity/codeSender';
import { scryptHasher, type Hasher } from '@/modules/identity/password';
import { ABSOLUTE_LIMIT_MS, REMEMBER_ABSOLUTE_LIMIT_MS } from '@/modules/identity/sessionAge';
import { createSignIn } from '@/modules/identity/signIn';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;

const SECRET = 'test-only-secret-0123456789abcdef0123456789';
const T0 = new Date('2026-03-01T09:00:00.000Z');
let clock = T0;
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const MIN = 60 * 1000;

const sender = createMemoryCodeSender();

function makeSignIn(overrides: { hasher?: Hasher } = {}) {
  return createSignIn({
    withTransaction: (fn) => t.withTransaction(fn),
    sender,
    now: () => clock,
    minDurationMs: 0,
    secret: SECRET,
    ...overrides,
  });
}

let auth: ReturnType<typeof makeSignIn>;

beforeAll(async () => {
  t = await createTestDb();
  await seedDevAccounts(t.db);
  auth = makeSignIn();
});

afterAll(async () => {
  await t?.cleanup();
});

let n = 0;
async function newAccount(opts: { roles?: ('member' | 'committee')[]; status?: string } = {}) {
  const email = `user${n++}@example.test`;
  const id = await upsertAccount(t.db, {
    email,
    password: SEED_PASSWORD,
    roles: opts.roles ?? ['member'],
    status: opts.status ?? 'active',
  });
  return { id, email };
}

type Row = Record<string, unknown>;
const audits = async (accountId: string | null, action?: string): Promise<Row[]> => {
  const rows = (await t.client.unsafe(
    `SELECT * FROM audit_log WHERE ${accountId === null ? 'actor_account_id IS NULL' : 'actor_account_id = $1'} ORDER BY id`,
    accountId === null ? [] : [accountId],
  )) as unknown as Row[];
  return action ? rows.filter((r) => r.action === action) : rows;
};

/** Password step then returns the code the fake sender received. */
async function passwordStep(email: string, password = SEED_PASSWORD) {
  const res = await auth.startSignIn({ email, password });
  if (res.status !== 'second_step') throw new Error(`expected second_step, got ${res.status}`);
  return { challengeId: res.challengeId, code: sender.lastCodeFor(email)! };
}

const wrongCodeFor = (code: string) => (code === '000000' ? '111111' : '000000');

describe('seeded users', () => {
  it.each([
    ['member@example.test', 'family'],
    ['committee@example.test', 'family'],
    ['both@example.test', 'family'],
  ] as const)('%s signs in with password and code and lands in %s', async (email, portal) => {
    const { challengeId, code } = await passwordStep(email);
    expect(code).toMatch(/^\d{6}$/);
    const res = await auth.finishSignIn({ challengeId, code });
    expect(res).toMatchObject({ status: 'ok', portal });
  });

  it('seeds exactly the three accounts and is idempotent', async () => {
    await seedDevAccounts(t.db);
    const rows = await t.client.unsafe(
      `SELECT a.email, array_agg(g.role ORDER BY g.role) AS roles FROM account a JOIN role_grant g ON g.account_id = a.id
       WHERE a.email = ANY($1) GROUP BY a.email ORDER BY a.email`,
      [SEED_ACCOUNTS.map((a) => a.email)],
    );
    expect(rows.map((r) => [r.email, r.roles])).toEqual([
      ['both@example.test', ['committee', 'member']],
      ['committee@example.test', ['committee']],
      ['member@example.test', ['member']],
    ]);
  });
});

describe('startSignIn', () => {
  it('accepts the email in any case and with surrounding spaces', async () => {
    const { email } = await newAccount();
    const res = await auth.startSignIn({ email: `  ${email.toUpperCase()} `, password: SEED_PASSWORD });
    expect(res.status).toBe('second_step');
  });

  it('unknown email and wrong password give identical results and the same audit reason', async () => {
    const { id, email } = await newAccount();
    const unknown = await auth.startSignIn({ email: 'nobody@nowhere.test', password: SEED_PASSWORD });
    const wrong = await auth.startSignIn({ email, password: 'not-the-password' });
    expect(unknown).toEqual({ status: 'failed' });
    expect(wrong).toEqual(unknown);
    expect(Object.keys(wrong)).toEqual(Object.keys(unknown));

    const [own] = await audits(id, 'auth.sign_in.failed');
    expect(own.detail).toEqual({ reason: 'bad_credentials' });
    const anon = (await audits(null, 'auth.sign_in.failed')).at(-1)!;
    expect(anon.detail).toEqual({ reason: 'bad_credentials', email_domain: 'nowhere.test' });
  });

  it('performs the password hash work for an unknown email (no shortcut)', async () => {
    const verify = vi.fn(scryptHasher.verify);
    const spied = makeSignIn({ hasher: { hash: scryptHasher.hash, verify } });
    await spied.startSignIn({ email: 'ghost@nowhere.test', password: 'whatever' });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0][0]).toBe('whatever');
  });

  it('pads every outcome to the minimum duration', async () => {
    const padded = createSignIn({
      withTransaction: (fn) => t.withTransaction(fn),
      sender,
      now: () => clock,
      minDurationMs: 250,
      secret: SECRET,
      hasher: { hash: scryptHasher.hash, verify: async () => false },
    });
    const started = performance.now();
    await padded.startSignIn({ email: 'ghost2@nowhere.test', password: 'x' });
    expect(performance.now() - started).toBeGreaterThanOrEqual(245);
  });

  it('a disabled account fails exactly like a wrong password and never locks', async () => {
    const { id, email } = await newAccount({ status: 'disabled' });
    const res = await auth.startSignIn({ email, password: SEED_PASSWORD });
    expect(res).toEqual({ status: 'failed' });
    expect((await audits(id, 'auth.sign_in.failed'))[0].detail).toEqual({ reason: 'bad_credentials' });
    for (let i = 0; i < 6; i++) await auth.startSignIn({ email, password: SEED_PASSWORD });
    expect(await auth.startSignIn({ email, password: SEED_PASSWORD })).toEqual({ status: 'failed' });
    expect(sender.lastCodeFor(email)).toBeUndefined();
  });

  it('an account with no roles cannot sign in', async () => {
    const { id, email } = await newAccount({ roles: [] });
    expect(await auth.startSignIn({ email, password: SEED_PASSWORD })).toEqual({ status: 'failed' });
    expect((await audits(id, 'auth.sign_in.failed'))[0].detail).toEqual({ reason: 'bad_credentials' });
  });

  it('five wrong passwords lock; while locked it returns locked without checking the password', async () => {
    const { id, email } = await newAccount();
    const lockStart = clock;
    for (let i = 0; i < 4; i++) expect(await auth.startSignIn({ email, password: `bad${i}` })).toEqual({ status: 'failed' });
    // The fifth wrong password is the one that locks, and it says so straight away.
    expect(await auth.startSignIn({ email, password: 'bad4' })).toEqual({ status: 'locked', until: new Date(lockStart.getTime() + 15 * MIN) });
    expect(await audits(id, 'auth.locked')).toHaveLength(1);

    const verify = vi.fn(scryptHasher.verify);
    const spied = makeSignIn({ hasher: { hash: scryptHasher.hash, verify } });
    const res = await spied.startSignIn({ email, password: SEED_PASSWORD });
    expect(res).toEqual({ status: 'locked', until: new Date(lockStart.getTime() + 15 * MIN) });
    expect(verify).not.toHaveBeenCalled();
    expect(sender.lastCodeFor(email)).toBeUndefined();
  });

  it('an over-long password is refused rather than truncated', async () => {
    const { email } = await newAccount();
    const res = await auth.startSignIn({ email, password: SEED_PASSWORD + 'x'.repeat(2000) });
    expect(res).toEqual({ status: 'failed' });
  });

  it('signs in again once the lock has expired, with a fresh challenge', async () => {
    const { email } = await newAccount();
    for (let i = 0; i < 5; i++) await auth.startSignIn({ email, password: `bad${i}` });
    const locked = await auth.startSignIn({ email, password: SEED_PASSWORD });
    if (locked.status !== 'locked') throw new Error('expected locked');
    clock = new Date(locked.until.getTime() + 1000);
    const { challengeId, code } = await passwordStep(email);
    expect(challengeId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await auth.finishSignIn({ challengeId, code })).status).toBe('ok');
  });

  it('unknown email never reports locked', async () => {
    for (let i = 0; i < 7; i++) {
      expect(await auth.startSignIn({ email: 'void@nowhere.test', password: `p${i}` })).toEqual({ status: 'failed' });
    }
  });

  it('a correct password does not reset the failure count (codes cannot be brute-forced by re-entering it)', async () => {
    const { id, email } = await newAccount();
    for (let round = 0; round < 2; round++) {
      const { challengeId, code } = await passwordStep(email);
      await auth.finishSignIn({ challengeId, code: wrongCodeFor(code) });
      await auth.finishSignIn({ challengeId, code: wrongCodeFor(code) });
      await auth.finishSignIn({ challengeId, code: wrongCodeFor(code) });
    }
    // 6 wrong codes across two password entries: locked at the fifth.
    expect(await audits(id, 'auth.locked')).toHaveLength(1);
    expect((await auth.startSignIn({ email, password: SEED_PASSWORD })).status).toBe('locked');
  });
});

describe('finishSignIn', () => {
  it('writes auth.sign_in.succeeded with the method, and the request id', async () => {
    const { id, email } = await newAccount();
    const start = await auth.startSignIn({ email, password: SEED_PASSWORD, requestId: 'req-start' });
    if (start.status !== 'second_step') throw new Error('expected second_step');
    const res = await auth.finishSignIn({ challengeId: start.challengeId, code: sender.lastCodeFor(email)!, requestId: 'req-finish' });
    expect(res.status).toBe('ok');
    const [row] = await audits(id, 'auth.sign_in.succeeded');
    expect(row).toMatchObject({ detail: { method: 'password_second_step' }, request_id: 'req-finish', subject_id: id });
  });

  it('five wrong codes lock; the correct code during the lock is refused with locked', async () => {
    const { id, email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    for (let i = 0; i < 4; i++) {
      expect(await auth.finishSignIn({ challengeId, code: wrongCodeFor(code) })).toEqual({ status: 'failed' });
    }
    // The fifth wrong code is the one that locks, and it says so straight away.
    const fifth = await auth.finishSignIn({ challengeId, code: wrongCodeFor(code) });
    expect(fifth.status).toBe('locked');
    if (fifth.status === 'locked') expect(fifth.until.getTime()).toBe(clock.getTime() + 15 * MIN);
    expect(await audits(id, 'auth.second_step.failed')).toHaveLength(5);
    const locked = await audits(id, 'auth.locked');
    expect(locked).toHaveLength(1);
    expect(locked[0].detail).toEqual({ kind: 'second_step', attempts: 5 });

    advance(MIN);
    const res = await auth.finishSignIn({ challengeId, code });
    expect(res.status).toBe('locked');
    if (res.status === 'locked') expect(res.until.getTime()).toBeGreaterThan(clock.getTime());
    expect(await audits(id, 'auth.sign_in.succeeded')).toHaveLength(0);
  });

  it('a code issued 11 minutes earlier is expired and does not count as a failed attempt', async () => {
    const { id, email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    advance(11 * MIN);
    expect(await auth.finishSignIn({ challengeId, code })).toEqual({ status: 'expired' });
    const [row] = await t.client.unsafe(`SELECT count(*)::int AS c FROM auth_attempt WHERE account_id = $1`, [id]);
    expect(row.c).toBe(0);
    expect((await audits(id, 'auth.second_step.failed')).map((r) => r.detail)).toEqual([{ reason: 'expired' }]);
  });

  it('a code at exactly 10 minutes is still accepted', async () => {
    const { email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    advance(10 * MIN);
    expect((await auth.finishSignIn({ challengeId, code })).status).toBe('ok');
  });

  it('a used code fails the second time', async () => {
    const { email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    expect((await auth.finishSignIn({ challengeId, code })).status).toBe('ok');
    expect(await auth.finishSignIn({ challengeId, code })).toEqual({ status: 'failed' });
  });

  it('concurrent submissions of the correct code yield exactly one ok', async () => {
    const { id, email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    const results = await Promise.all(Array.from({ length: 4 }, () => auth.finishSignIn({ challengeId, code })));
    expect(results.filter((r) => r.status === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'failed')).toHaveLength(3);
    expect(await audits(id, 'auth.sign_in.succeeded')).toHaveLength(1);
    const [s] = await t.client.unsafe(`SELECT count(*)::int AS c FROM auth_session WHERE account_id = $1`, [id]);
    expect(s.c).toBe(1);
  });

  it('a new challenge invalidates the earlier one', async () => {
    const { email } = await newAccount();
    const first = await passwordStep(email);
    const second = await passwordStep(email);
    expect(await auth.finishSignIn(first)).toEqual({ status: 'failed' });
    expect((await auth.finishSignIn(second)).status).toBe('ok');
  });

  it('a challenge with 5 failed attempts is refused without comparing the code', async () => {
    const { id, email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    await t.client.unsafe(`UPDATE second_step_challenge SET attempts = 5 WHERE id = $1`, [challengeId]);
    expect(await auth.finishSignIn({ challengeId, code })).toEqual({ status: 'failed' });
    expect((await audits(id, 'auth.second_step.failed')).at(-1)!.detail).toEqual({ reason: 'too_many_attempts' });
    expect(await audits(id, 'auth.sign_in.succeeded')).toHaveLength(0);
  });

  it('unknown or malformed challenge ids fail', async () => {
    expect(await auth.finishSignIn({ challengeId: 'not-a-uuid', code: '123456' })).toEqual({ status: 'failed' });
    expect(await auth.finishSignIn({ challengeId: '00000000-0000-4000-8000-000000000000', code: '123456' })).toEqual({
      status: 'failed',
    });
  });

  it('refuses at the second step if the account was disabled after the password step', async () => {
    const { id, email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    await t.client.unsafe(`UPDATE account SET status = 'disabled' WHERE id = $1`, [id]);
    expect(await auth.finishSignIn({ challengeId, code })).toEqual({ status: 'failed' });
    expect(await audits(id, 'auth.sign_in.succeeded')).toHaveLength(0);
  });

  it('stores the code hashed, never in plain text', async () => {
    const { id, email } = await newAccount();
    const { code } = await passwordStep(email);
    const rows = await t.client.unsafe(`SELECT row_to_json(c)::text AS j FROM second_step_challenge c WHERE account_id = $1`, [id]);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.j as string).not.toContain(code);
  });
});

describe('sessions', () => {
  it('creates a hashed, expiring session that can be read and revoked', async () => {
    const { id, email } = await newAccount({ roles: ['member', 'committee'] });
    const { challengeId, code } = await passwordStep(email);
    const res = await auth.finishSignIn({ challengeId, code });
    if (res.status !== 'ok') throw new Error('expected ok');
    const { token, expiresAt } = res.session;
    expect(Buffer.from(token, 'base64url').length).toBeGreaterThanOrEqual(32);
    expect(expiresAt.getTime()).toBe(clock.getTime() + ABSOLUTE_LIMIT_MS);

    const [row] = await t.client.unsafe(`SELECT row_to_json(s)::text AS j FROM auth_session s WHERE account_id = $1`, [id]);
    expect(row.j as string).not.toContain(token);

    expect(await auth.readSession(token)).toEqual({ accountId: id, email, roles: ['committee', 'member'], createdAt: clock, expiresAt });
    expect(await auth.readSession('nonsense')).toBeNull();

    advance(61 * MIN);
    expect(await auth.readSession(token)).toBeNull();
  });

  it('ends after 60 idle minutes: valid at 59, expired at 61', async () => {
    const { email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    const res = await auth.finishSignIn({ challengeId, code });
    if (res.status !== 'ok') throw new Error('expected ok');
    advance(59 * MIN);
    expect(await auth.readSession(res.session.token)).not.toBeNull(); // that read counts as activity
    advance(61 * MIN);
    expect(await auth.readSession(res.session.token)).toBeNull();
  });

  async function signedIn(opts: { roles?: ('member' | 'committee')[]; remember?: boolean } = {}) {
    const { id, email } = await newAccount(opts.roles ? { roles: opts.roles } : {});
    const { challengeId, code } = await passwordStep(email);
    const res = await auth.finishSignIn({ challengeId, code, remember: opts.remember });
    if (res.status !== 'ok') throw new Error('expected ok');
    return { id, token: res.session.token, expiresAt: res.session.expiresAt, persistent: res.session.persistent };
  }
  const seenAt = async (id: string) => {
    const [row] = await t.client.unsafe(`SELECT last_seen_at FROM auth_session WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1`, [id]);
    return new Date(row.last_seen_at as Date);
  };

  it('slides: activity every 50 minutes keeps a session alive past two hours', async () => {
    const { token } = await signedIn();
    for (let i = 0; i < 3; i++) {
      advance(50 * MIN);
      expect(await auth.readSession(token)).not.toBeNull();
    }
    advance(61 * MIN);
    expect(await auth.readSession(token)).toBeNull();
  });

  it('writes last_seen_at at most once a minute', async () => {
    const { id, token } = await signedIn();
    const start = clock;
    advance(30 * 1000);
    await auth.readSession(token);
    expect(await seenAt(id)).toEqual(start); // under a minute: no write
    advance(31 * 1000);
    await auth.readSession(token);
    expect(await seenAt(id)).toEqual(clock); // a minute or more: moved forward
    const moved = clock;
    advance(59 * 1000);
    await auth.readSession(token);
    expect(await seenAt(id)).toEqual(moved);
  });

  it('ends 12 hours after sign-in however busy the person is', async () => {
    const { token } = await signedIn();
    for (let i = 0; i < 12; i++) {
      advance(59 * MIN);
      await auth.readSession(token);
    }
    // 11h48m in: still alive
    expect(await auth.readSession(token)).not.toBeNull();
    advance(15 * MIN); // 12h03m
    expect(await auth.readSession(token)).toBeNull();
    expect(await auth.inspectSession(token)).toEqual({ status: 'none' }); // the hard cap is not reported as idle expiry
  });

  it('reports idle expiry as expired, and unknown or revoked tokens as none', async () => {
    const { token } = await signedIn();
    expect((await auth.inspectSession(token)).status).toBe('active');
    advance(61 * MIN);
    expect(await auth.inspectSession(token)).toEqual({ status: 'expired' });
    expect(await auth.inspectSession('nonsense')).toEqual({ status: 'none' });
    const other = await signedIn();
    await auth.revokeSession(other.token);
    expect(await auth.inspectSession(other.token)).toEqual({ status: 'none' });
  });

  it('remember me: a family-only account stays signed in for 7 days idle and gets a 30 day cap', async () => {
    const { id, token, expiresAt, persistent } = await signedIn({ remember: true });
    expect(expiresAt.getTime()).toBe(clock.getTime() + REMEMBER_ABSOLUTE_LIMIT_MS);
    expect(persistent).toBe(true);
    const [row] = await t.client.unsafe(`SELECT remember FROM auth_session WHERE account_id = $1`, [id]);
    expect(row.remember).toBe(true);
    advance(6 * 24 * 60 * MIN);
    expect(await auth.readSession(token)).not.toBeNull();
    advance(7 * 24 * 60 * MIN + MIN);
    expect(await auth.inspectSession(token)).toEqual({ status: 'expired' });
  });

  it('remember me is ignored for a committee account: 60 idle minutes and a 12 hour cap', async () => {
    const { id, token, expiresAt, persistent } = await signedIn({ roles: ['member', 'committee'], remember: true });
    expect(expiresAt.getTime()).toBe(clock.getTime() + ABSOLUTE_LIMIT_MS);
    expect(persistent).toBe(false);
    const [row] = await t.client.unsafe(`SELECT remember FROM auth_session WHERE account_id = $1`, [id]);
    expect(row.remember).toBe(false); // not stored when it cannot apply
    advance(59 * MIN);
    expect(await auth.readSession(token)).not.toBeNull();
    advance(61 * MIN);
    expect(await auth.inspectSession(token)).toEqual({ status: 'expired' });
  });

  it('a session ticked "remember" loses it when the account later gains a committee role', async () => {
    const { id, token } = await signedIn({ remember: true });
    await t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'committee')`, [id]);
    advance(2 * 60 * MIN);
    expect(await auth.inspectSession(token)).toEqual({ status: 'expired' });
  });

  it('an ended session stays ended when the roles change back (idle)', async () => {
    const { id, token } = await signedIn({ remember: true });
    await t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'committee')`, [id]);
    advance(2 * 60 * MIN);
    expect(await auth.inspectSession(token)).toEqual({ status: 'expired' });
    await t.client.unsafe(`DELETE FROM role_grant WHERE account_id = $1 AND role = 'committee'`, [id]);
    expect(await auth.inspectSession(token)).toEqual({ status: 'expired' }); // not resurrected, still reported as idle
    expect(await auth.readSession(token)).toBeNull();
  });

  it('an ended session stays ended when the roles change back (hard cap)', async () => {
    const { id, token } = await signedIn({ remember: true });
    await t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'committee')`, [id]);
    // keep it busy past 12 hours so only the cap ends it
    for (let i = 0; i < 13; i++) {
      advance(59 * MIN);
      await auth.readSession(token);
    }
    expect(await auth.inspectSession(token)).toEqual({ status: 'none' });
    await t.client.unsafe(`DELETE FROM role_grant WHERE account_id = $1 AND role = 'committee'`, [id]);
    expect(await auth.inspectSession(token)).toEqual({ status: 'none' });
  });

  it('keeps the Committee 30-minute rule data: createdAt stays the sign-in time', async () => {
    const { token } = await signedIn({ roles: ['committee'] });
    const signInAt = clock;
    advance(45 * MIN);
    const read = await auth.readSession(token);
    expect(read?.createdAt).toEqual(signInAt);
  });

  it('revoked sessions are not readable', async () => {
    const { email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    const res = await auth.finishSignIn({ challengeId, code });
    if (res.status !== 'ok') throw new Error('expected ok');
    await auth.revokeSession(res.session.token);
    expect(await auth.readSession(res.session.token)).toBeNull();
  });
});

describe('sign-out audit', () => {
  it('writes exactly one auth.signed_out row for the account; unknown or already-revoked tokens write none', async () => {
    const { id, email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    const res = await auth.finishSignIn({ challengeId, code });
    if (res.status !== 'ok') throw new Error('expected ok');
    await auth.revokeSession(res.session.token);
    const rows = await audits(id, 'auth.signed_out');
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toEqual({});

    await auth.revokeSession(res.session.token); // already revoked
    await expect(auth.revokeSession('not-a-real-token')).resolves.toBeUndefined();
    expect(await audits(id, 'auth.signed_out')).toHaveLength(1);
    expect(await audits(null, 'auth.signed_out')).toHaveLength(0);
  });
});

describe('audit hygiene', () => {
  it('never contains a password, a code or a full email', async () => {
    const { email } = await newAccount();
    const { challengeId, code } = await passwordStep(email);
    await auth.finishSignIn({ challengeId, code: wrongCodeFor(code) });
    await auth.finishSignIn({ challengeId, code });
    await auth.startSignIn({ email, password: 'hunter2-wrong-password' });

    const rows = await t.client.unsafe(`SELECT row_to_json(a)::text AS j FROM audit_log a`);
    const all = rows.map((r) => r.j as string).join('\n');
    expect(all).not.toContain(SEED_PASSWORD);
    expect(all).not.toContain('hunter2-wrong-password');
    expect(all).not.toContain(`"${code}"`);
    expect(all).not.toContain(`"${wrongCodeFor(code)}"`);
    expect(all).not.toContain(email);
    expect(all).not.toContain('nobody@nowhere.test');
  });
});

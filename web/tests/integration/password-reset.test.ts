import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_PASSWORD, seedDevAccounts, upsertAccount } from '@/db/seed';
import { createMemoryMailer } from '@/modules/mail/mailer';
import { lockStatus, recordAttempt } from '@/modules/identity/lockout';
import { scryptHasher } from '@/modules/identity/password';
import { requestPasswordReset, resetPassword } from '@/modules/identity/passwordReset';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
const T0 = new Date('2026-03-01T09:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => new Date(T0.getTime() + ms);
const APP_URL = 'https://app.example.test';
const NEW_PASSWORD = 'a-fresh-password-9';

beforeAll(async () => {
  t = await createTestDb();
  await seedDevAccounts(t.db);
});
afterAll(async () => {
  await t?.cleanup();
});

let n = 0;
async function newAccount(opts: { status?: string } = {}) {
  const email = `reset${n++}@example.test`;
  const id = await upsertAccount(t.db, { email, password: SEED_PASSWORD, roles: ['member'], status: opts.status ?? 'active' });
  return { id, email };
}

const request = (mailer: ReturnType<typeof createMemoryMailer>, email: string, now: Date, requestId?: string) =>
  requestPasswordReset(t.db, mailer, { email, appUrl: APP_URL, requestId }, { now: () => now, minDurationMs: 0 });
const complete = (token: string, newPassword: string, now: Date) =>
  resetPassword(t.db, { token, newPassword }, { now: () => now });

/** The token inside the last email sent to `to`. */
function tokenFrom(mailer: ReturnType<typeof createMemoryMailer>, to: string): string {
  const mail = [...mailer.sent].reverse().find((m) => m.to === to);
  const match = mail && new RegExp(`${APP_URL}/reset/new/([A-Za-z0-9_-]+)`).exec(mail.text);
  if (!match) throw new Error('no reset link sent');
  return match[1];
}

type Row = Record<string, unknown>;
const rows = async (query: string, params: unknown[] = []) => (await t.client.unsafe(query, params as never[])) as unknown as Row[];
const auditFor = (action: string, accountId: string) => rows(`SELECT * FROM audit_log WHERE action = $1 AND subject_id = $2 ORDER BY id`, [action, accountId]);

describe('requestPasswordReset', () => {
  it('sends one email with a 32-byte token link and stores only its SHA-256', async () => {
    const mailer = createMemoryMailer();
    const { id, email } = await newAccount();
    await request(mailer, email.toUpperCase(), at(0)); // email is normalised
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe(email);
    const token = tokenFrom(mailer, email);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const stored = await rows(`SELECT * FROM password_reset WHERE account_id = $1`, [id]);
    expect(stored).toHaveLength(1);
    expect(stored[0].token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(new Date(stored[0].expires_at as string).getTime()).toBe(at(30 * MIN).getTime());
  });

  it('gives the same result for unknown, disabled and known emails, and mails only the known one', async () => {
    const mailer = createMemoryMailer();
    const known = await newAccount();
    const disabled = await newAccount({ status: 'disabled' });
    const results = [
      await request(mailer, known.email, at(0)),
      await request(mailer, 'nobody@example.test', at(0)),
      await request(mailer, disabled.email, at(0)),
    ];
    expect(results).toEqual([undefined, undefined, undefined]);
    expect(mailer.sent.map((m) => m.to)).toEqual([known.email]);
    expect(await rows(`SELECT 1 FROM password_reset WHERE account_id = $1`, [disabled.id])).toHaveLength(0);
  });

  it('still looks the same when sending the email fails', async () => {
    const { email } = await newAccount();
    const broken = { send: async () => Promise.reject(new Error('smtp down')) };
    await expect(
      requestPasswordReset(t.db, broken, { email, appUrl: APP_URL }, { now: () => at(0), minDurationMs: 0 }),
    ).resolves.toBeUndefined();
  });

  it('refuses to work without a base URL, for every email alike', async () => {
    const mailer = createMemoryMailer();
    const saved = process.env.APP_URL;
    delete process.env.APP_URL;
    try {
      await expect(requestPasswordReset(t.db, mailer, { email: 'nobody@example.test' }, { minDurationMs: 0 })).rejects.toThrow(/APP_URL/);
    } finally {
      if (saved !== undefined) process.env.APP_URL = saved;
    }
  });

  it('works for an account that has no password yet', async () => {
    const mailer = createMemoryMailer();
    const email = `nopass${n++}@example.test`;
    await t.client.unsafe(`INSERT INTO account (email, status) VALUES ($1, 'active')`, [email]);
    await request(mailer, email, at(0));
    expect(mailer.sent).toHaveLength(1);
  });

  it('allows 3 emails per account per hour; the rest look the same and send nothing', async () => {
    const mailer = createMemoryMailer();
    const { email } = await newAccount();
    for (let i = 0; i < 5; i++) await request(mailer, email, at(i * MIN));
    expect(mailer.sent).toHaveLength(3);
    await request(mailer, email, at(61 * MIN)); // the first has aged out of the hour
    expect(mailer.sent).toHaveLength(4);
  });

  it('voids the earlier unused link when a second one is requested', async () => {
    const mailer = createMemoryMailer();
    const { email } = await newAccount();
    await request(mailer, email, at(0));
    const first = tokenFrom(mailer, email);
    await request(mailer, email, at(MIN));
    const second = tokenFrom(mailer, email);
    expect(second).not.toBe(first);
    expect(await complete(first, NEW_PASSWORD, at(2 * MIN))).toEqual({ status: 'invalid' });
    expect(await complete(second, NEW_PASSWORD, at(2 * MIN))).toEqual({ status: 'ok' });
  });

  it('audits every request without the token or the address', async () => {
    const mailer = createMemoryMailer();
    const { id, email } = await newAccount();
    await request(mailer, email, at(0), 'req-1');
    await request(mailer, 'nobody@example.test', at(0));
    const token = tokenFrom(mailer, email);
    const audited = await auditFor('auth.password_reset.requested', id);
    expect(audited).toHaveLength(1);
    expect(audited[0].request_id).toBe('req-1');
    const everything = JSON.stringify(await rows(`SELECT * FROM audit_log WHERE action LIKE 'auth.password_reset.%'`));
    expect(everything).not.toContain(token);
    expect(everything).not.toContain(email);
    expect(everything).not.toContain('nobody@example.test');
    expect(everything).not.toContain(createHash('sha256').update(token).digest('hex'));
  });
});

describe('response time', () => {
  it('does not wait for a slow mail server, for known or unknown addresses', async () => {
    const delivered: string[] = [];
    const slow = {
      send: async (m: { to: string }) => {
        await new Promise((r) => setTimeout(r, 2000));
        delivered.push(m.to);
      },
    };
    const { email } = await newAccount();
    const timed = async (address: string) => {
      const started = performance.now();
      await requestPasswordReset(t.db, slow, { email: address, appUrl: APP_URL }, { now: () => at(0), minDurationMs: 300 });
      return performance.now() - started;
    };
    const known = await timed(email);
    const unknown = await timed('nobody-slow@example.test');
    expect(known).toBeLessThan(900);
    expect(unknown).toBeLessThan(900);
    expect(Math.abs(known - unknown)).toBeLessThan(400);
    await expect.poll(() => delivered, { timeout: 5000 }).toEqual([email]); // still delivered, after the response
  });

  it('lets the caller take over the send (Next after())', async () => {
    const mailer = createMemoryMailer();
    const { email } = await newAccount();
    const deferred: Promise<void>[] = [];
    await requestPasswordReset(t.db, mailer, { email, appUrl: APP_URL }, { now: () => at(0), minDurationMs: 0, defer: (p) => deferred.push(p) });
    await Promise.all(deferred);
    expect(deferred).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });
});

describe('resetPassword', () => {
  async function requested() {
    const mailer = createMemoryMailer();
    const acc = await newAccount();
    await request(mailer, acc.email, at(0));
    return { ...acc, token: tokenFrom(mailer, acc.email) };
  }

  it('sets the new password, works once, and the old password stops working', async () => {
    const { id, token } = await requested();
    expect(await complete(token, NEW_PASSWORD, at(5 * MIN))).toEqual({ status: 'ok' });
    const [row] = await rows(`SELECT password_hash FROM account WHERE id = $1`, [id]);
    expect(await scryptHasher.verify(NEW_PASSWORD, row.password_hash as string)).toBe(true);
    expect(await scryptHasher.verify(SEED_PASSWORD, row.password_hash as string)).toBe(false);
    expect(await complete(token, 'another-password-77', at(6 * MIN))).toEqual({ status: 'invalid' });
  });

  it('accepts the link at 30 minutes and refuses it at 31', async () => {
    const a = await requested();
    expect(await complete(a.token, NEW_PASSWORD, at(31 * MIN))).toEqual({ status: 'invalid' });
    const b = await requested();
    expect(await complete(b.token, NEW_PASSWORD, at(30 * MIN))).toEqual({ status: 'ok' });
  });

  it('treats unknown, malformed and over-long tokens alike', async () => {
    for (const token of ['', 'nope', 'A'.repeat(43), 'x'.repeat(5000)]) {
      expect(await complete(token, NEW_PASSWORD, at(MIN))).toEqual({ status: 'invalid' });
    }
  });

  it('refuses a link whose account was disabled meanwhile', async () => {
    const { id, token } = await requested();
    await t.client.unsafe(`UPDATE account SET status = 'disabled' WHERE id = $1`, [id]);
    expect(await complete(token, NEW_PASSWORD, at(MIN))).toEqual({ status: 'invalid' });
  });

  it('signs out every session of the account and no one else', async () => {
    const { id, token } = await requested();
    const other = await newAccount();
    for (const owner of [id, id, other.id]) {
      await t.client.unsafe(`INSERT INTO auth_session (account_id, token_hash, created_at, expires_at) VALUES ($1, $2, $3, $4)`, [
        owner,
        createHash('sha256').update(`${owner}${Math.random()}`).digest('hex'),
        at(0).toISOString(),
        at(60 * MIN).toISOString(),
      ]);
    }
    await complete(token, NEW_PASSWORD, at(2 * MIN));
    const mine = await rows(`SELECT revoked_at FROM auth_session WHERE account_id = $1`, [id]);
    expect(mine).toHaveLength(2);
    expect(mine.every((r) => r.revoked_at !== null)).toBe(true);
    const theirs = await rows(`SELECT revoked_at FROM auth_session WHERE account_id = $1`, [other.id]);
    expect(theirs.every((r) => r.revoked_at === null)).toBe(true);
  });

  it('clears a lock but keeps the attempt rows and the lock audit row', async () => {
    const { id, token } = await requested();
    for (let i = 0; i < 5; i++) await t.withTransaction((tx) => recordAttempt(tx, id, 'password', false, at(i * 1000)));
    expect((await t.withTransaction((tx) => lockStatus(tx, id, at(MIN)))).locked).toBe(true);
    await complete(token, NEW_PASSWORD, at(2 * MIN));
    expect(await t.withTransaction((tx) => lockStatus(tx, id, at(3 * MIN)))).toEqual({ locked: false });
    expect(await rows(`SELECT 1 FROM auth_attempt WHERE account_id = $1 AND kind <> 'reset'`, [id])).toHaveLength(5);
    expect(await auditFor('auth.locked', id)).toHaveLength(1);
    // The count starts again from zero: four more failures do not lock, the fifth does.
    for (let i = 0; i < 4; i++) await t.withTransaction((tx) => recordAttempt(tx, id, 'password', false, at(4 * MIN + i * 1000)));
    expect((await t.withTransaction((tx) => lockStatus(tx, id, at(5 * MIN)))).locked).toBe(false);
    await t.withTransaction((tx) => recordAttempt(tx, id, 'password', false, at(5 * MIN)));
    expect((await t.withTransaction((tx) => lockStatus(tx, id, at(5 * MIN + 1)))).locked).toBe(true);
  });

  it('lets exactly one of two simultaneous completions win', async () => {
    const { id, token } = await requested();
    const results = await Promise.all([complete(token, NEW_PASSWORD, at(MIN)), complete(token, 'another-password-77', at(MIN))]);
    expect(results.map((r) => r.status).sort()).toEqual(['invalid', 'ok']);
    expect(await auditFor('auth.password_reset.completed', id)).toHaveLength(1);
  });

  it('voids sign-in codes still waiting', async () => {
    const { id, token } = await requested();
    await t.client.unsafe(`INSERT INTO second_step_challenge (id, account_id, code_hash, issued_at) VALUES (gen_random_uuid(), $1, 'x', $2)`, [id, at(0).toISOString()]);
    await complete(token, NEW_PASSWORD, at(MIN));
    expect(await rows(`SELECT 1 FROM second_step_challenge WHERE account_id = $1 AND used_at IS NULL`, [id])).toHaveLength(0);
  });

  it('voids the account\'s other unused links', async () => {
    const mailer = createMemoryMailer();
    const { id, email } = await newAccount();
    await request(mailer, email, at(0));
    const token = tokenFrom(mailer, email);
    // a second live link that did not come through requestPasswordReset's voiding
    await t.client.unsafe(`INSERT INTO password_reset (account_id, token_hash, expires_at, created_at) VALUES ($1, 'spare', $2, $3)`, [id, at(30 * MIN).toISOString(), at(0).toISOString()]);
    await complete(token, NEW_PASSWORD, at(MIN));
    const spare = await rows(`SELECT used_at FROM password_reset WHERE token_hash = 'spare'`);
    expect(spare[0].used_at).not.toBeNull();
  });

  it('rejects weak passwords with the reasons and keeps the link alive', async () => {
    const { email, token } = await requested();
    const local = email.split('@')[0];
    expect(await complete(token, 'short', at(MIN))).toEqual({ status: 'weak', reasons: ['too_short'] });
    expect(await complete(token, 'PassWord123', at(MIN))).toEqual({ status: 'weak', reasons: ['common'] });
    expect(await complete(token, local, at(MIN))).toEqual({
      status: 'weak',
      reasons: expect.arrayContaining(['same_as_email']),
    });
    expect(await complete(token, 'password', at(MIN))).toEqual({ status: 'weak', reasons: ['too_short', 'common'] });
    expect(await complete(token, NEW_PASSWORD, at(MIN))).toEqual({ status: 'ok' });
  });

  it('rejects a password equal to the email local part even when long enough', async () => {
    const mailer = createMemoryMailer();
    const email = `averylonglocalpart${n++}@example.test`;
    await t.client.unsafe(`INSERT INTO account (email) VALUES ($1)`, [email]);
    await request(mailer, email, at(0));
    const result = await complete(tokenFrom(mailer, email), email.split('@')[0].toUpperCase(), at(MIN));
    expect(result).toEqual({ status: 'weak', reasons: ['same_as_email'] });
  });

  it('audits completion and failures without the token or password', async () => {
    const { id, token } = await requested();
    await complete(token, 'short', at(MIN));
    await complete('not-a-token', NEW_PASSWORD, at(MIN));
    await complete(token, NEW_PASSWORD, at(2 * MIN));
    const done = await auditFor('auth.password_reset.completed', id);
    expect(done).toHaveLength(1);
    const everything = JSON.stringify(await rows(`SELECT * FROM audit_log WHERE action LIKE 'auth.password_reset.%'`));
    for (const secret of [token, NEW_PASSWORD, createHash('sha256').update(token).digest('hex')]) expect(everything).not.toContain(secret);
  });
});

import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertAccount, SEED_PASSWORD } from '@/db/seed';
import { createInvitation, lookupInvitation, inviteChoices, INVITE_TTL_MS, MAX_INVITES_PER_DAY } from '@/modules/invitations/invitations';
import { createMemoryMailer } from '@/modules/mail/mailer';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;
const APP_URL = 'https://app.example.test';
const T0 = new Date('2026-12-01T09:00:00.000Z');
const HOUR = 3_600_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

beforeAll(async () => {
  t = await createTestDb();
  david = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'David'`))[0].id;
});
afterAll(async () => {
  await t?.cleanup();
});

type Row = Record<string, unknown>;
const q = async <R = Row>(sql: string, params: unknown[] = []) => (await t.client.unsafe(sql, params as never[])) as unknown as R[];

let n = 0;
/** A person with an account whose roles are `roles` (member = approved under the Task 1 stub). */
async function inviter(opts: { roles?: ('member' | 'committee')[]; first?: string; household?: boolean } = {}) {
  const email = `inviter${n++}@example.test`;
  const roles = opts.roles ?? ['member'];
  const accountId = await upsertAccount(t.db, { email, password: SEED_PASSWORD, roles });
  let household: string | null = null;
  if (opts.household !== false) household = (await q<{ id: string }>(`INSERT INTO household (family_id) VALUES ($1) RETURNING id`, [david]))[0].id;
  const personId = (
    await q<{ id: string }>(
      `INSERT INTO person (family_id, household_id, first_name, last_name, account_id) VALUES ($1,$2,$3,'Wexample',$4) RETURNING id`,
      [david, household, opts.first ?? ' Daniel ', accountId],
    )
  )[0].id;
  return { personId, accountId, email };
}
async function plainPerson(first: string, extra: { managedBy?: string } = {}) {
  return (
    await q<{ id: string }>(`INSERT INTO person (family_id, first_name, last_name, managed_by_person_id) VALUES ($1,$2,'Wexample',$3) RETURNING id`, [
      david,
      first,
      extra.managedBy ?? null,
    ])
  )[0].id;
}
const tokenIn = (mailer: ReturnType<typeof createMemoryMailer>, to: string): string => {
  const mail = [...mailer.sent].reverse().find((m) => m.to === to);
  const match = mail && new RegExp(`${APP_URL}/join/([A-Za-z0-9_-]+)`).exec(mail.text);
  if (!match) throw new Error('no invitation link sent');
  return match[1];
};
const create = (mailer: ReturnType<typeof createMemoryMailer>, p: Parameters<typeof createInvitation>[2], now = at(0)) =>
  createInvitation(t.db, mailer, p, { now: () => now, appUrl: APP_URL });

describe('createInvitation', () => {
  it('stores only the SHA-256 of a 32-byte token, sends the link and expires in 14 days', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter();
    const result = await create(mailer, { inviterPersonId: inv.personId, email: ' New.Person@Example.test ', kind: 'family' });
    expect(result.status).toBe('sent');
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe('new.person@example.test');
    const token = tokenIn(mailer, 'new.person@example.test');
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const stored = await q(`SELECT * FROM invitation WHERE invited_by_person_id = $1`, [inv.personId]);
    expect(stored).toHaveLength(1);
    expect(stored[0].token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored[0].status).toBe('pending');
    expect(stored[0].family_id).toBe(david);
    expect(new Date(stored[0].expires_at as string).getTime()).toBe(at(0).getTime() + INVITE_TTL_MS);
    expect(INVITE_TTL_MS).toBe(14 * 24 * HOUR);
  });

  it('writes the mail with a trimmed inviter name and the family label', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter({ first: '  Daniel  ' });
    await create(mailer, { inviterPersonId: inv.personId, email: 'wording@example.test', kind: 'family' });
    const { subject, text } = mailer.sent[0];
    expect(subject).toBe('Daniel W. invited you to join Weche');
    expect(text).toContain('Daniel W. has invited you to join Weche as part of the David family.');
    expect(text).toContain('until 15 Dec 2026');
  });

  it('audits invitation.created with kind and family only', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter();
    await create(mailer, { inviterPersonId: inv.personId, email: 'audited@example.test', kind: 'family' }, at(5));
    const [row] = await q(`SELECT * FROM audit_log WHERE action = 'invitation.created' AND actor_account_id = $1`, [inv.accountId]);
    expect(row.detail).toEqual({ kind: 'family', family: 'David' });
    expect(JSON.stringify(row)).not.toContain('audited@example.test');
    expect(JSON.stringify(row)).not.toContain(tokenIn(mailer, 'audited@example.test'));
    expect(row.subject_type).toBe('invitation');
  });

  it('refuses a person who is not an approved member (no account, or no role)', async () => {
    const mailer = createMemoryMailer();
    const noAccount = await plainPerson('Nobody');
    expect(await create(mailer, { inviterPersonId: noAccount, email: 'a1@example.test', kind: 'family' })).toEqual({ status: 'forbidden' });
    const accountId = await upsertAccount(t.db, { email: `norole${n++}@example.test`, password: SEED_PASSWORD, roles: [] });
    const applicant = (await q<{ id: string }>(`INSERT INTO person (family_id, first_name, last_name, account_id) VALUES ($1,'Ann','Applicant',$2) RETURNING id`, [david, accountId]))[0].id;
    expect(await create(mailer, { inviterPersonId: applicant, email: 'a2@example.test', kind: 'family' })).toEqual({ status: 'forbidden' });
    expect(await create(mailer, { inviterPersonId: '00000000-0000-0000-0000-000000000000', email: 'a3@example.test', kind: 'family' })).toEqual({ status: 'forbidden' });
    expect(mailer.sent).toHaveLength(0);
  });

  it('refuses a disabled account', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter();
    await q(`UPDATE account SET status = 'disabled' WHERE id = $1`, [inv.accountId]);
    expect(await create(mailer, { inviterPersonId: inv.personId, email: 'dis@example.test', kind: 'family' })).toEqual({ status: 'forbidden' });
  });

  it('rejects malformed addresses without sending', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter();
    for (const email of ['', 'nonsense', 'a@b', 'a b@example.test', '@example.test', `${'x'.repeat(250)}@example.test`]) {
      expect(await create(mailer, { inviterPersonId: inv.personId, email, kind: 'family' })).toEqual({ status: 'invalid_email' });
    }
    expect(mailer.sent).toHaveLength(0);
  });

  describe('spouse invitations', () => {
    it('allows the inviter themself and a person they manage, and shows the spouse in the view', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      const dependant = await plainPerson('Tiana', { managedBy: inv.personId });
      expect((await create(mailer, { inviterPersonId: inv.personId, email: 'sp1@example.test', kind: 'spouse', spouseOfPersonId: inv.personId })).status).toBe('sent');
      expect((await create(mailer, { inviterPersonId: inv.personId, email: 'sp2@example.test', kind: 'spouse', spouseOfPersonId: dependant })).status).toBe('sent');
      const view = await lookupInvitation(t.db, tokenIn(mailer, 'sp2@example.test'), { now: () => at(0) });
      expect(view.view?.kind).toBe('spouse');
      expect(view.view?.joiningAs).toBe('Spouse of Tiana W. · David family');
    });

    it('refuses a spouse of someone the inviter does not manage, or no spouse person at all', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      const stranger = await plainPerson('Stranger');
      expect(await create(mailer, { inviterPersonId: inv.personId, email: 'sp3@example.test', kind: 'spouse', spouseOfPersonId: stranger })).toEqual({ status: 'forbidden' });
      expect(await create(mailer, { inviterPersonId: inv.personId, email: 'sp4@example.test', kind: 'spouse' })).toEqual({ status: 'forbidden' });
      expect(mailer.sent).toHaveLength(0);
    });

    it('a family invitation ignores any spouse person it is given', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      await create(mailer, { inviterPersonId: inv.personId, email: 'sp5@example.test', kind: 'family', spouseOfPersonId: inv.personId });
      const [row] = await q(`SELECT spouse_of_person_id FROM invitation WHERE invited_by_person_id = $1`, [inv.personId]);
      expect(row.spouse_of_person_id).toBeNull();
    });
  });

  describe('rate limit', () => {
    it('allows 5 in a rolling 24 hours, then answers limit without sending, and frees up as the window rolls', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      for (let i = 0; i < MAX_INVITES_PER_DAY; i++) {
        expect((await create(mailer, { inviterPersonId: inv.personId, email: `rl${i}@example.test`, kind: 'family' }, at(i * HOUR))).status).toBe('sent');
      }
      const sentBefore = mailer.sent.length;
      expect(await create(mailer, { inviterPersonId: inv.personId, email: 'rl-extra@example.test', kind: 'family' }, at(6 * HOUR))).toEqual({ status: 'limit' });
      expect(mailer.sent).toHaveLength(sentBefore);
      expect(await q(`SELECT 1 FROM invitation WHERE email = 'rl-extra@example.test'`)).toHaveLength(0);
      // 24 hours after the first one, one slot is free again.
      expect((await create(mailer, { inviterPersonId: inv.personId, email: 'rl-later@example.test', kind: 'family' }, at(24 * HOUR + 1))).status).toBe('sent');
    });

    it('is per inviter', async () => {
      const mailer = createMemoryMailer();
      const a = await inviter();
      const b = await inviter();
      for (let i = 0; i < MAX_INVITES_PER_DAY; i++) await create(mailer, { inviterPersonId: a.personId, email: `pa${i}@example.test`, kind: 'family' });
      expect((await create(mailer, { inviterPersonId: b.personId, email: 'pb@example.test', kind: 'family' })).status).toBe('sent');
    });

    it('holds under concurrent requests', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      const results = await Promise.all(
        Array.from({ length: 9 }, (_, i) => create(mailer, { inviterPersonId: inv.personId, email: `cc${i}@example.test`, kind: 'family' })),
      );
      expect(results.filter((r) => r.status === 'sent')).toHaveLength(MAX_INVITES_PER_DAY);
      expect(results.filter((r) => r.status === 'limit')).toHaveLength(9 - MAX_INVITES_PER_DAY);
    });
  });

  describe('no account discovery', () => {
    it('an address that already has an account gets no mail, but uses up the same allowance and looks the same to the caller', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      const existing = await inviter();
      const result = await create(mailer, { inviterPersonId: inv.personId, email: existing.email.toUpperCase(), kind: 'family' });
      expect(result).toEqual({ status: 'exists' });
      expect(mailer.sent).toHaveLength(0);
      // The caller-facing outcome (what the page shows) is the same for 'sent' and 'exists'; the rate limit counts both.
      for (let i = 0; i < MAX_INVITES_PER_DAY - 1; i++) await create(mailer, { inviterPersonId: inv.personId, email: `d${i}@example.test`, kind: 'family' });
      expect(await create(mailer, { inviterPersonId: inv.personId, email: 'd-over@example.test', kind: 'family' })).toEqual({ status: 'limit' });
    });

    it('leaves no usable invitation behind for an existing address, and audits it without the address', async () => {
      const mailer = createMemoryMailer();
      const inv = await inviter();
      const existing = await inviter();
      await create(mailer, { inviterPersonId: inv.personId, email: existing.email, kind: 'family' });
      const rows = await q<{ status: string }>(`SELECT status FROM invitation WHERE invited_by_person_id = $1`, [inv.personId]);
      expect(rows.map((r) => r.status)).toEqual(['revoked']);
      const audit = await q(`SELECT * FROM audit_log WHERE actor_account_id = $1 AND action LIKE 'invitation.%'`, [inv.accountId]);
      expect(JSON.stringify(audit)).not.toContain(existing.email);
    });
  });

  it('defers the mail so the response does not depend on sending, and survives a mail failure', async () => {
    const inv = await inviter();
    const broken = { send: async () => { throw new Error('smtp down'); } };
    const deferred: Promise<void>[] = [];
    const result = await createInvitation(t.db, broken, { inviterPersonId: inv.personId, email: 'fail@example.test', kind: 'family' }, { now: () => at(0), appUrl: APP_URL, defer: (p) => deferred.push(p) });
    expect(result.status).toBe('sent');
    await Promise.all(deferred);
    expect(await q(`SELECT 1 FROM invitation WHERE email = 'fail@example.test'`)).toHaveLength(1);
  });

  it('needs APP_URL', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter();
    const saved = process.env.APP_URL;
    delete process.env.APP_URL;
    try {
      await expect(createInvitation(t.db, mailer, { inviterPersonId: inv.personId, email: 'nourl@example.test', kind: 'family' })).rejects.toThrow(/APP_URL/);
    } finally {
      if (saved !== undefined) process.env.APP_URL = saved;
    }
  });

  it('allows two invitations to one address (only one account can be created, in Task 7)', async () => {
    const mailer = createMemoryMailer();
    const a = await inviter();
    const b = await inviter();
    expect((await create(mailer, { inviterPersonId: a.personId, email: 'twice@example.test', kind: 'family' })).status).toBe('sent');
    expect((await create(mailer, { inviterPersonId: b.personId, email: 'twice@example.test', kind: 'family' })).status).toBe('sent');
    expect(await q(`SELECT 1 FROM invitation WHERE email = 'twice@example.test'`)).toHaveLength(2);
  });
});

describe('lookupInvitation', () => {
  async function sent(overrides: { first?: string; email?: string; now?: Date } = {}) {
    const mailer = createMemoryMailer();
    const inv = await inviter({ first: overrides.first });
    const email = overrides.email ?? `look${n++}@example.test`;
    await create(mailer, { inviterPersonId: inv.personId, email, kind: 'family' }, overrides.now ?? at(0));
    return { token: tokenIn(mailer, email), inv, email };
  }

  it('valid: shows the inviter, household number, family, masked address and date', async () => {
    const { token, email } = await sent({ first: 'Daniel', email: 'amina.person@example.test' });
    const result = await lookupInvitation(t.db, token, { now: () => at(HOUR) });
    expect(result.state).toBe('valid');
    expect(result.view).toMatchObject({
      inviterName: 'Daniel W.',
      familyLabel: 'David family',
      maskedEmail: 'a•••••@example.test',
      kind: 'family',
      validUntil: '15 Dec 2026',
    });
    expect(result.view?.householdNumber).toMatch(/^[0-9]{4}$/);
    expect(result.view?.joiningAs).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(email);
  });

  it('expired after 14 days', async () => {
    const { token } = await sent();
    expect((await lookupInvitation(t.db, token, { now: () => at(INVITE_TTL_MS - 1000) })).state).toBe('valid');
    expect((await lookupInvitation(t.db, token, { now: () => at(INVITE_TTL_MS + 1000) })).state).toBe('expired');
  });

  it('used when accepted, expired when revoked, and no view for any of the failing states', async () => {
    const a = await sent();
    const b = await sent();
    await q(`UPDATE invitation SET status = 'accepted' WHERE token_hash = $1`, [createHash('sha256').update(a.token).digest('hex')]);
    await q(`UPDATE invitation SET status = 'revoked' WHERE token_hash = $1`, [createHash('sha256').update(b.token).digest('hex')]);
    const used = await lookupInvitation(t.db, a.token, { now: () => at(HOUR) });
    const revoked = await lookupInvitation(t.db, b.token, { now: () => at(HOUR) });
    expect(used).toEqual({ state: 'used' });
    expect(revoked).toEqual({ state: 'expired' });
  });

  it('unknown, malformed, over-long and reserved words are all "unknown" with no view and no query error', async () => {
    for (const token of ['nope', '', 'account', 'expired', 'x'.repeat(500), '../../etc', 'a b']) {
      expect(await lookupInvitation(t.db, token, { now: () => at(0) })).toEqual({ state: 'unknown' });
    }
  });

  it('a token for a different (existing) invitation does not work by hash prefix', async () => {
    const { token } = await sent();
    expect((await lookupInvitation(t.db, token.slice(0, -1), { now: () => at(0) })).state).toBe('unknown');
  });
});

describe('spouse target rules', () => {
  it('refuses a deceased managed person, and inviteChoices hides them and other-family dependants', async () => {
    const mailer = createMemoryMailer();
    const inv = await inviter();
    const late = await plainPerson('Late', { managedBy: inv.personId });
    await q(`UPDATE person SET died_on = '2020-01-01' WHERE id = $1`, [late]);
    const other = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'Margaret'`))[0].id;
    const elsewhere = (await q<{ id: string }>(`INSERT INTO person (family_id, first_name, last_name, managed_by_person_id) VALUES ($1,'Far','Away',$2) RETURNING id`, [other, inv.personId]))[0].id;
    expect(await create(mailer, { inviterPersonId: inv.personId, email: 'late@example.test', kind: 'spouse', spouseOfPersonId: late })).toEqual({ status: 'forbidden' });
    expect(await create(mailer, { inviterPersonId: inv.personId, email: 'far@example.test', kind: 'spouse', spouseOfPersonId: elsewhere })).toEqual({ status: 'forbidden' });
    expect(await inviteChoices(t.db, inv.personId)).toEqual({ spouseOf: [] });
    expect(mailer.sent).toHaveLength(0);
  });
});

describe('inviteChoices', () => {
  it('offers the spouse choice only when the inviter has a spouse record or manages someone', async () => {
    const lone = await inviter();
    expect(await inviteChoices(t.db, lone.personId)).toEqual({ spouseOf: [] });
    const married = await inviter();
    const spouse = await plainPerson('Esther');
    await q(`INSERT INTO relationship (person_id, related_person_id, kind) VALUES ($1,$2,'spouse'), ($2,$1,'spouse')`, [married.personId, spouse]);
    expect(await inviteChoices(t.db, married.personId)).toEqual({ spouseOf: [{ personId: married.personId, label: 'My spouse' }] });
    // CSV import stores ONE edge per couple: either side of the stored row must be offered "My spouse".
    const a = await inviter();
    const b = await inviter();
    await q(`INSERT INTO relationship (person_id, related_person_id, kind) VALUES ($1,$2,'spouse')`, [a.personId, b.personId]);
    expect(await inviteChoices(t.db, a.personId)).toEqual({ spouseOf: [{ personId: a.personId, label: 'My spouse' }] });
    expect(await inviteChoices(t.db, b.personId)).toEqual({ spouseOf: [{ personId: b.personId, label: 'My spouse' }] });
    const guardian = await inviter();
    const kid = await plainPerson('Tiana', { managedBy: guardian.personId });
    expect(await inviteChoices(t.db, guardian.personId)).toEqual({ spouseOf: [{ personId: kid, label: 'Spouse of Tiana W.' }] });
  });
});

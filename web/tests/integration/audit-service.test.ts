import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from '@/modules/audit/audit';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t?.cleanup();
});

const count = async () => (await t.client.unsafe(`SELECT count(*)::int AS n FROM audit_log`))[0].n as number;

describe('writeAudit', () => {
  it('persists one row with the given fields', async () => {
    const [acc] = await t.client.unsafe(`INSERT INTO account (email) VALUES ('w@example.test') RETURNING id`);
    const before = await count();
    await t.withTransaction((tx) =>
      writeAudit(tx, {
        actorAccountId: acc.id,
        action: 'auth.sign_in.succeeded',
        subjectType: 'account',
        subjectId: acc.id,
        detail: { method: 'password', attempt: 1 },
        requestId: 'req-1',
      }),
    );
    expect(await count()).toBe(before + 1);
    const [row] = await t.client.unsafe(`SELECT * FROM audit_log ORDER BY id DESC LIMIT 1`);
    expect(row).toMatchObject({
      actor_account_id: acc.id,
      action: 'auth.sign_in.succeeded',
      subject_type: 'account',
      subject_id: acc.id,
      detail: { method: 'password', attempt: 1 },
      request_id: 'req-1',
    });
  });

  it('accepts a null actor and defaults detail to {}', async () => {
    await t.withTransaction((tx) => writeAudit(tx, { actorAccountId: null, action: 'auth.locked' }));
    const [row] = await t.client.unsafe(`SELECT * FROM audit_log ORDER BY id DESC LIMIT 1`);
    expect(row.actor_account_id).toBeNull();
    expect(row.detail).toEqual({});
  });

  it('rolls back with the caller transaction', async () => {
    const before = await count();
    await expect(
      t.withTransaction(async (tx) => {
        await writeAudit(tx, { actorAccountId: null, action: 'auth.sign_in.failed' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await count()).toBe(before);
  });

  describe('forbidden detail keys', () => {
    const rejected: Array<[string, Record<string, unknown>]> = [
      ['password', { password: 'x' }],
      ['code', { code: '123456' }],
      ['token', { token: 'abc' }],
      ['mixed case Password', { Password: 'x' }],
      ['upper TOKEN', { TOKEN: 'x' }],
      ['snake new_password', { new_password: 'x' }],
      ['snake reset_token', { reset_token: 'x' }],
      ['camel resetToken', { resetToken: 'x' }],
      ['camel newPassword', { newPassword: 'x' }],
      ['secret', { secret: 'x' }],
      ['otp_code', { otp_code: '1' }],
      ['smsCode', { smsCode: '1' }],
      ['one_time_code', { one_time_code: '1' }],
      ['verification_code', { verification_code: '1' }],
      ['totp_code', { totp_code: '1' }],
      ['mfa_code', { mfa_code: '1' }],
      ['2fa_code', { '2fa_code': '1' }],
      ['accessToken', { accessToken: 'x' }],
      ['ACCESSTOKEN', { ACCESSTOKEN: 'x' }],
      ['apikey', { apikey: 'x' }],
      ['authorization', { authorization: 'x' }],
      ['password_hash', { password_hash: 'x' }],
      ['passwordConfirm', { passwordConfirm: 'x' }],
      ['tokenCount', { tokenCount: 2 }],
      ['passwords plural', { passwords: [] }],
      ['otp', { otp: '1' }],
      ['nested object', { nested: { code: '1' } }],
      ['deeply nested', { a: { b: { c: { token: 't' } } } }],
      ['array of objects', { items: [{ ok: 1 }, { password: 'x' }] }],
      ['array in array', { items: [[{ token: 'x' }]] }],
    ];
    it.each(rejected)('rejects %s and writes nothing', async (_name, detail) => {
      const before = await count();
      await expect(
        t.withTransaction((tx) => writeAudit(tx, { actorAccountId: null, action: 'auth.locked', detail })),
      ).rejects.toThrow(/forbidden/i);
      expect(await count()).toBe(before);
    });

    it('allows legitimate keys that merely contain those words', async () => {
      await t.withTransaction((tx) =>
        writeAudit(tx, {
          actorAccountId: null,
          action: 'auth.locked',
          detail: { account_id: 'a', postcode_area: 'N1', status_code: 401, codes_issued: 3, list: [{ ok: true }, 'password'] },
        }),
      );
      const [row] = await t.client.unsafe(`SELECT detail FROM audit_log ORDER BY id DESC LIMIT 1`);
      expect(row.detail.postcode_area).toBe('N1');
    });
  });

  it('rolls back an earlier audit row when a later DB error occurs in the same transaction', async () => {
    const before = await count();
    await expect(
      t.withTransaction(async (tx) => {
        await writeAudit(tx, { actorAccountId: null, action: 'auth.sign_in.failed' });
        await writeAudit(tx, {
          actorAccountId: '00000000-0000-0000-0000-000000000000',
          action: 'auth.locked',
        });
      }),
    ).rejects.toThrow();
    expect(await count()).toBe(before);
  });

  it('rejects non-serialisable detail with a clear error', async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const detail of [cyclic, { n: BigInt(1) }]) {
      await expect(
        t.withTransaction((tx) => writeAudit(tx, { actorAccountId: null, action: 'auth.locked', detail })),
      ).rejects.toThrow('audit detail must be JSON-serialisable and acyclic');
    }
  });

  describe('action names', () => {
    it.each(['Auth.sign_in', 'auth', 'auth..x', 'auth.Sign_in', 'auth.sign-in', '1auth.x', '', 'auth.x '])(
      'rejects %j',
      async (action) => {
        const before = await count();
        await expect(t.withTransaction((tx) => writeAudit(tx, { actorAccountId: null, action }))).rejects.toThrow(
          /action/i,
        );
        expect(await count()).toBe(before);
      },
    );
  });
});

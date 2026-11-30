// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAuthHandler, SESSION_COOKIE } from '@/modules/identity/auth';

const until = new Date(Date.now() + 14 * 60 * 1000 + 5_000);
const session = { token: 'tok_abcdefghijklmnopqrstuvwxyz0123456789ABCD', expiresAt: new Date(Date.now() + 3_600_000), persistent: false };

const longSession = { token: session.token, expiresAt: new Date(Date.now() + 30 * 24 * 3_600_000), persistent: true };

function setup() {
  const api = {
    startSignIn: vi.fn(async (input: { email: string; password: string; requestId?: string }) => {
      if (input.password === 'right') return { status: 'second_step' as const, challengeId: 'c-1' };
      if (input.password === 'locked') return { status: 'locked' as const, until };
      return { status: 'failed' as const };
    }),
    finishSignIn: vi.fn(async (input: { challengeId: string; code: string; requestId?: string }) => {
      if (input.code === '654321') return { status: 'ok' as const, portal: 'family' as const, session: longSession };
      if (input.code === '123456') return { status: 'ok' as const, portal: 'family' as const, session };
      if (input.code === '999999') return { status: 'expired' as const };
      return { status: 'failed' as const };
    }),
    revokeSession: vi.fn(async () => {}),
  };
  return { api, handle: createAuthHandler(api) };
}

const post = (path: string, body: unknown, base = 'http://localhost:3000', headers: Record<string, string> = {}) =>
  new Request(`${base}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('POST /api/auth/sign-in', () => {
  it('passes valid input through and returns the challenge', async () => {
    const { api, handle } = setup();
    const res = await handle(post('sign-in', { email: 'a@example.test', password: 'right' }), ['sign-in']);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'second_step', challengeId: 'c-1' });
    expect(api.startSignIn).toHaveBeenCalledWith(expect.objectContaining({ email: 'a@example.test', password: 'right' }));
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('uses one plain message for every failure, never saying whether the email exists', async () => {
    const { handle } = setup();
    const res = await handle(post('sign-in', { email: 'a@example.test', password: 'wrong' }), ['sign-in']);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ status: 'failed', message: expect.any(String) });
    expect(body.message).not.toMatch(/exist|unknown|not found|no account/i);
  });

  it('says when to try again while locked', async () => {
    const { handle } = setup();
    const res = await handle(post('sign-in', { email: 'a@example.test', password: 'locked' }), ['sign-in']);
    expect(res.status).toBe(423);
    const body = await res.json();
    expect(body).toMatchObject({ status: 'locked', until: until.toISOString() });
    expect(body.message).toMatch(/15 minutes/);
  });

  it.each([
    ['non-string fields', { email: 1, password: 'x' }],
    ['missing password', { email: 'a@example.test' }],
    ['over-long email', { email: `${'a'.repeat(300)}@example.test`, password: 'x' }],
    ['over-long password', { email: 'a@example.test', password: 'x'.repeat(2000) }],
    ['not an object', ['a', 'b']],
    ['invalid JSON', '{not json'],
  ])('rejects %s with 400 without calling sign-in', async (_name, body) => {
    const { api, handle } = setup();
    const res = await handle(post('sign-in', body), ['sign-in']);
    expect(res.status).toBe(400);
    expect(api.startSignIn).not.toHaveBeenCalled();
  });

  it('passes a safe x-request-id through and ignores an unsafe one', async () => {
    const { api, handle } = setup();
    await handle(post('sign-in', { email: 'a@example.test', password: 'x' }, undefined, { 'x-request-id': 'abc-123' }), ['sign-in']);
    expect(api.startSignIn.mock.calls[0][0].requestId).toBe('abc-123');
    await handle(post('sign-in', { email: 'a@example.test', password: 'x' }, undefined, { 'x-request-id': 'bad id<script>' }), [
      'sign-in',
    ]);
    expect(api.startSignIn.mock.calls[1][0].requestId).not.toBe('bad id<script>');
  });
});

describe('POST /api/auth/second-step', () => {
  it('sets an HttpOnly SameSite=Lax session cookie on ok (not Secure on localhost http)', async () => {
    const { handle } = setup();
    const res = await handle(post('second-step', { challengeId: 'c-1', code: '123 456' }), ['second-step']);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', portal: 'family' });
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toContain(`${SESSION_COOKIE}=${session.token}`);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Max-Age/); // not remembered: a browser-session cookie
    expect(cookie).not.toMatch(/Secure/);
  });

  it('marks the cookie Secure over https', async () => {
    const { handle } = setup();
    const res = await handle(post('second-step', { challengeId: 'c-1', code: '123456' }, 'https://weche.example'), [
      'second-step',
    ]);
    expect(res.headers.get('set-cookie')).toMatch(/; Secure/);
  });

  it('never returns the session token in the body', async () => {
    const { handle } = setup();
    const res = await handle(post('second-step', { challengeId: 'c-1', code: '123456' }), ['second-step']);
    expect(await res.text()).not.toContain(session.token);
  });

  it('reports a wrong and an expired code in plain words', async () => {
    const { handle } = setup();
    const wrong = await handle(post('second-step', { challengeId: 'c-1', code: '000000' }), ['second-step']);
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).status).toBe('failed');
    const expired = await handle(post('second-step', { challengeId: 'c-1', code: '999999' }), ['second-step']);
    expect(await expired.json()).toMatchObject({ status: 'expired', message: expect.stringMatching(/sign in again/i) });
  });

  it('passes "Keep me signed in" to sign-in, false when it is missing', async () => {
    const { api, handle } = setup();
    await handle(post('second-step', { challengeId: 'c-1', code: '123456', remember: true }), ['second-step']);
    expect(api.finishSignIn).toHaveBeenLastCalledWith(expect.objectContaining({ remember: true }));
    await handle(post('second-step', { challengeId: 'c-1', code: '123456' }), ['second-step']);
    expect(api.finishSignIn).toHaveBeenLastCalledWith(expect.objectContaining({ remember: false }));
  });

  it('rejects a remember value that is not true or false', async () => {
    const { api, handle } = setup();
    const res = await handle(post('second-step', { challengeId: 'c-1', code: '123456', remember: 'yes' }), ['second-step']);
    expect(res.status).toBe(400);
    expect(api.finishSignIn).not.toHaveBeenCalled();
  });

  it('without "Keep me signed in" the cookie has no Max-Age; remembered it lasts about 30 days', async () => {
    const { handle } = setup();
    const short = await handle(post('second-step', { challengeId: 'c-1', code: '123456' }), ['second-step']);
    expect(short.headers.get('set-cookie')).not.toMatch(/Max-Age/);
    const long = await handle(post('second-step', { challengeId: 'c-1', code: '654321', remember: true }), ['second-step']);
    expect(Number(/Max-Age=(\d+)/.exec(long.headers.get('set-cookie')!)![1])).toBeGreaterThan(29 * 24 * 3600);
  });

  it('rejects bad shapes', async () => {
    const { api, handle } = setup();
    const res = await handle(post('second-step', { challengeId: 'c-1', code: 123456 }), ['second-step']);
    expect(res.status).toBe(400);
    expect(api.finishSignIn).not.toHaveBeenCalled();
  });
});

describe('other routes', () => {
  it('sign-out revokes the cookie session and clears the cookie', async () => {
    const { api, handle } = setup();
    const req = new Request('http://localhost:3000/api/auth/sign-out', {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=abc`, 'content-type': 'application/json' },
    });
    const res = await handle(req, ['sign-out']);
    expect(res.status).toBe(200);
    expect(api.revokeSession).toHaveBeenCalledWith('abc');
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });

  it('unknown paths are 404', async () => {
    const { handle } = setup();
    expect((await handle(post('nope', {}), ['nope'])).status).toBe(404);
  });

  it('an unexpected error gives a plain 500 without details', async () => {
    const { api, handle } = setup();
    api.startSignIn.mockRejectedValueOnce(new Error('db exploded at secret place'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handle(post('sign-in', { email: 'a@example.test', password: 'x' }), ['sign-in']);
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('exploded');
  });
});

describe('login CSRF defences', () => {
  const okBody = { challengeId: 'c-1', code: '123456' };

  it('rejects a text/plain body that parses as JSON with 415, no cookie and no sign-in call', async () => {
    const { api, handle } = setup();
    for (const path of ['sign-in', 'second-step']) {
      const res = await handle(
        new Request(`http://localhost:3000/api/auth/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify({ email: 'a@example.test', password: 'right', ...okBody }),
        }),
        [path],
      );
      expect(res.status).toBe(415);
      expect(res.headers.get('set-cookie')).toBeNull();
      expect((await res.json()).message).toEqual(expect.any(String));
    }
    expect(api.startSignIn).not.toHaveBeenCalled();
    expect(api.finishSignIn).not.toHaveBeenCalled();
  });

  it('rejects a missing content type with 415', async () => {
    const { api, handle } = setup();
    const res = await handle(new Request('http://localhost:3000/api/auth/sign-in', { method: 'POST', body: '{}' }), ['sign-in']);
    expect(res.status).toBe(415);
    expect(api.startSignIn).not.toHaveBeenCalled();
  });

  it('accepts application/json; charset=utf-8', async () => {
    const { handle } = setup();
    const res = await handle(post('second-step', okBody, undefined, { 'content-type': 'application/json; charset=utf-8' }), ['second-step']);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain(SESSION_COOKIE);
  });

  it('rejects a foreign Origin with 403, no cookie and no sign-in call', async () => {
    const { api, handle } = setup();
    const res = await handle(post('second-step', okBody, undefined, { origin: 'https://evil.example' }), ['second-step']);
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(api.finishSignIn).not.toHaveBeenCalled();
  });

  it("accepts the request's own Origin", async () => {
    const { handle } = setup();
    const res = await handle(post('second-step', okBody, undefined, { origin: 'http://localhost:3000' }), ['second-step']);
    expect(res.status).toBe(200);
  });

  it('accepts the APP_URL origin (e.g. behind a proxy)', async () => {
    const { handle } = setup();
    const before = process.env.APP_URL;
    process.env.APP_URL = 'https://weche.example';
    try {
      const res = await handle(post('second-step', okBody, 'http://internal:3000', { origin: 'https://weche.example' }), ['second-step']);
      expect(res.status).toBe(200);
    } finally {
      if (before === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = before;
    }
  });

  it('accepts the committee origin from COMMITTEE_ORIGIN and still rejects a stranger', async () => {
    const { handle } = setup();
    const before = process.env.COMMITTEE_ORIGIN;
    process.env.COMMITTEE_ORIGIN = 'https://admin.weche.example';
    try {
      const ok = await handle(post('second-step', okBody, 'http://internal:3000', { origin: 'https://admin.weche.example' }), ['second-step']);
      expect(ok.status).toBe(200);
      const bad = await handle(post('second-step', okBody, 'http://internal:3000', { origin: 'https://evil.example' }), ['second-step']);
      expect(bad.status).toBe(403);
    } finally {
      if (before === undefined) delete process.env.COMMITTEE_ORIGIN;
      else process.env.COMMITTEE_ORIGIN = before;
    }
  });

  it('accepts a request with no Origin header', async () => {
    const { handle } = setup();
    const res = await handle(post('second-step', okBody), ['second-step']);
    expect(res.status).toBe(200);
  });
});

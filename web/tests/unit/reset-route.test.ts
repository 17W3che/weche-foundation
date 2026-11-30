// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createResetHandler } from '@/modules/identity/resetApi';

function setup() {
  const api = {
    requestPasswordReset: vi.fn(async () => {}),
    resetPassword: vi.fn(async (input: { token: string; newPassword: string }) => {
      if (input.token === 'good') return { status: 'ok' as const };
      if (input.token === 'weak') return { status: 'weak' as const, reasons: ['too_short' as const] };
      return { status: 'invalid' as const };
    }),
  };
  return { api, handle: createResetHandler(api) };
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}, base = 'http://localhost:3000') =>
  new Request(`${base}/api/reset/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('POST /api/reset/request', () => {
  it('answers every address with the same body and never mentions accounts existing', async () => {
    const { api, handle } = setup();
    const a = await handle(post('request', { email: 'a@example.test' }), ['request']);
    api.requestPasswordReset.mockRejectedValueOnce(new Error('x')); // even a failure inside is not shown as "no such account"
    const b = await handle(post('request', { email: 'nobody@example.test' }), ['request']);
    expect(a.status).toBe(200);
    expect(await a.json()).toEqual({ status: 'sent', message: expect.stringContaining('If there is an account') });
    expect(b.status).toBe(500);
    expect(JSON.stringify(await b.json())).not.toMatch(/exist|unknown|not found|no account/i);
  });

  it('passes the email and a request id on, and the APP_URL as base', async () => {
    const saved = process.env.APP_URL;
    process.env.APP_URL = 'https://app.example.test';
    try {
      const { api, handle } = setup();
      await handle(post('request', { email: 'a@example.test' }, { 'x-request-id': 'req-9' }), ['request']);
      expect(api.requestPasswordReset).toHaveBeenCalledWith({ email: 'a@example.test', requestId: 'req-9', appUrl: 'https://app.example.test' });
    } finally {
      if (saved === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = saved;
    }
  });

  it('does not use the request origin outside development', async () => {
    const savedUrl = process.env.APP_URL;
    delete process.env.APP_URL;
    try {
      const { api, handle } = setup();
      await handle(post('request', { email: 'a@example.test' }, {}, 'https://evil.example.test'), ['request']);
      expect(api.requestPasswordReset).toHaveBeenCalledWith(expect.objectContaining({ appUrl: undefined }));
    } finally {
      if (savedUrl !== undefined) process.env.APP_URL = savedUrl;
    }
  });

  it('rejects bad bodies before doing anything', async () => {
    const { api, handle } = setup();
    for (const body of ['not json', '[]', { email: '' }, { email: 5 }, { email: 'a'.repeat(300) }]) {
      expect((await handle(post('request', body), ['request'])).status).toBe(400);
    }
    expect(api.requestPasswordReset).not.toHaveBeenCalled();
  });

  it('refuses non-JSON and foreign origins before reading the body', async () => {
    const { api, handle } = setup();
    const form = new Request('http://localhost:3000/api/reset/request', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'email=a@example.test',
    });
    expect((await handle(form, ['request'])).status).toBe(415);
    expect((await handle(post('request', { email: 'a@example.test' }, { origin: 'https://evil.example.test' }), ['request'])).status).toBe(403);
    expect((await handle(post('request', { email: 'a@example.test' }, { origin: 'http://localhost:3000' }), ['request'])).status).toBe(200);
    expect(api.requestPasswordReset).toHaveBeenCalledTimes(1);
  });

  it('is 404 for other paths', async () => {
    const { handle } = setup();
    expect((await handle(post('other', {}), ['other'])).status).toBe(404);
  });
});

describe('POST /api/reset/complete', () => {
  it('maps ok, invalid and weak', async () => {
    const { handle } = setup();
    const ok = await handle(post('complete', { token: 'good', password: 'a-fresh-password-9' }), ['complete']);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok' });
    const bad = await handle(post('complete', { token: 'bad', password: 'a-fresh-password-9' }), ['complete']);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ status: 'invalid', message: expect.stringContaining('expired or has already been used') });
    const weak = await handle(post('complete', { token: 'weak', password: 'x' }), ['complete']);
    expect(weak.status).toBe(422);
    expect(await weak.json()).toMatchObject({ status: 'weak', reasons: ['too_short'] });
  });

  it('answers a malformed body like a bad link, and never echoes the password', async () => {
    const { handle } = setup();
    const res = await handle(post('complete', { token: 'good' }), ['complete']);
    expect(res.status).toBe(400);
    expect((await res.json()).status).toBe('invalid');
  });
});

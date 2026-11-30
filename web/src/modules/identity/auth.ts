import { randomUUID } from 'node:crypto';
import { MAX_EMAIL, MAX_PASSWORD } from './limits';
import type { FinishSignInResult, StartSignInResult } from './signIn';

/**
 * HTTP layer for sign-in (mounted at /api/auth/[...all]):
 *
 *   POST /api/auth/sign-in      { email, password }      -> second step, failed or locked
 *   POST /api/auth/second-step  { challengeId, code, remember? } -> sets the session cookie on ok
 *   POST /api/auth/sign-out                              -> revokes the cookie's session
 *
 * Bodies are validated (JSON object, string fields, length caps) before any
 * sign-in logic runs. Messages are plain language and never say whether an
 * email address has an account. The session token only ever travels in an
 * HttpOnly, SameSite=Lax cookie (Secure over https and in production).
 *
 * Decision: better-auth was evaluated and not used (see the task 8 report):
 * its tables and two-factor plugin duplicate our account, lockout and audit
 * design and cannot share our transaction, so this module is our own.
 */

export const SESSION_COOKIE = 'weche_session';

export interface AuthApi {
  startSignIn(input: { email: string; password: string; requestId?: string }): Promise<StartSignInResult>;
  finishSignIn(input: { challengeId: string; code: string; remember?: boolean; requestId?: string }): Promise<FinishSignInResult>;
  revokeSession(token: string): Promise<void>;
}

const MAX_BODY_BYTES = 4096;
const MAX_CHALLENGE_ID = 64;
const MAX_CODE = 16;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,100}$/;

const MESSAGES = {
  badInput: 'Please enter your email address and password.',
  badCodeInput: 'Please enter the 6-digit code we sent you.',
  failed: 'That email address and password do not match. Please check them and try again.',
  secondStep: 'We have sent you a 6-digit code. Please enter it to finish signing in.',
  badCode: 'That code is not right. Please check it and try again.',
  expired: 'That code has expired. Please sign in again to get a new code.',
  unsupported: 'Please send the form as JSON.',
  forbidden: 'This request did not come from the Weche Foundation site, so we have stopped it.',
  error: 'Something went wrong on our side. Please try again in a few minutes.',
  notFound: 'Not found.',
  signedOut: 'You have signed out.',
} as const;

function lockedMessage(until: Date, now = new Date()): string {
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  return `Too many tries. For your safety, sign-in is paused. Please try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export class BadRequest extends Error {}

export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) throw new BadRequest();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BadRequest();
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new BadRequest();
  return value as Record<string, unknown>;
}

/** An optional true/false field; anything else is a bad request. Missing means false. */
export function optionalBoolean(body: Record<string, unknown>, key: string): boolean {
  const value = body[key];
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new BadRequest();
  return value;
}

export function stringField(body: Record<string, unknown>, key: string, max: number): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw new BadRequest();
  return value;
}

function isSecure(request: Request): boolean {
  return process.env.NODE_ENV === 'production' || new URL(request.url).protocol === 'https:';
}

function sessionCookie(value: string, maxAgeSeconds: number | null, secure: boolean): string {
  // No Max-Age = a browser-session cookie (the server's idle and 12 hour limits still apply).
  return [`${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', ...(maxAgeSeconds === null ? [] : [`Max-Age=${maxAgeSeconds}`]), ...(secure ? ['Secure'] : [])].join(
    '; ',
  );
}

function cookieValue(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return undefined;
}

/** Only `application/json` (any parameters, e.g. charset). Forms and text/plain cannot be sent cross-site without a CORS preflight. */
export function isJson(request: Request): boolean {
  const type = request.headers.get('content-type');
  return type !== null && type.split(';')[0].trim().toLowerCase() === 'application/json';
}

/** A present Origin must be the app's own (APP_URL, FAMILY_ORIGIN, COMMITTEE_ORIGIN) or the request's own origin; a missing Origin is allowed. */
export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  const allowed = new Set([new URL(request.url).origin]);
  for (const value of [process.env.APP_URL, process.env.FAMILY_ORIGIN, process.env.COMMITTEE_ORIGIN]) {
    if (!value) continue;
    try {
      allowed.add(new URL(value).origin);
    } catch {
      // ignore a malformed value; the request origin still applies
    }
  }
  return allowed.has(origin);
}

export function requestIdOf(request: Request): string {
  const given = request.headers.get('x-request-id');
  return given && REQUEST_ID_RE.test(given) ? given : randomUUID();
}

export function createAuthHandler(api: AuthApi) {
  async function signIn(request: Request): Promise<Response> {
    let email: string;
    let password: string;
    try {
      const body = await readJsonObject(request);
      email = stringField(body, 'email', MAX_EMAIL);
      password = stringField(body, 'password', MAX_PASSWORD);
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { status: 'invalid', message: MESSAGES.badInput });
      throw error;
    }
    const result = await api.startSignIn({ email, password, requestId: requestIdOf(request) });
    switch (result.status) {
      case 'second_step':
        return json(200, { status: 'second_step', challengeId: result.challengeId, message: MESSAGES.secondStep });
      case 'locked':
        return json(423, { status: 'locked', until: result.until.toISOString(), message: lockedMessage(result.until) });
      default:
        return json(401, { status: 'failed', message: MESSAGES.failed });
    }
  }

  async function secondStep(request: Request): Promise<Response> {
    let challengeId: string;
    let code: string;
    let remember: boolean;
    try {
      const body = await readJsonObject(request);
      challengeId = stringField(body, 'challengeId', MAX_CHALLENGE_ID);
      code = stringField(body, 'code', MAX_CODE).replace(/[\s-]/g, '');
      remember = optionalBoolean(body, 'remember');
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { status: 'invalid', message: MESSAGES.badCodeInput });
      throw error;
    }
    const result = await api.finishSignIn({ challengeId, code, remember, requestId: requestIdOf(request) });
    switch (result.status) {
      case 'ok': {
        const maxAge = result.session.persistent ? Math.max(0, Math.floor((result.session.expiresAt.getTime() - Date.now()) / 1000)) : null;
        return json(200, { status: 'ok', portal: result.portal }, { 'set-cookie': sessionCookie(result.session.token, maxAge, isSecure(request)) });
      }
      case 'locked':
        return json(423, { status: 'locked', until: result.until.toISOString(), message: lockedMessage(result.until) });
      case 'expired':
        return json(400, { status: 'expired', message: MESSAGES.expired });
      default:
        return json(401, { status: 'failed', message: MESSAGES.badCode });
    }
  }

  async function signOut(request: Request): Promise<Response> {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await api.revokeSession(token);
    return json(200, { status: 'signed_out', message: MESSAGES.signedOut }, { 'set-cookie': sessionCookie('', 0, isSecure(request)) });
  }

  return async function handle(request: Request, path: readonly string[]): Promise<Response> {
    try {
      const route = path.join('/');
      if (!['sign-in', 'second-step', 'sign-out'].includes(route)) return json(404, { message: MESSAGES.notFound });
      // Login CSRF defences, checked before the body is read or any sign-in logic runs.
      if (!isAllowedOrigin(request)) return json(403, { status: 'forbidden', message: MESSAGES.forbidden });
      if (!isJson(request)) return json(415, { status: 'unsupported', message: MESSAGES.unsupported });
      if (route === 'sign-in') return await signIn(request);
      if (route === 'second-step') return await secondStep(request);
      if (route === 'sign-out') return await signOut(request);
      return json(404, { message: MESSAGES.notFound });
    } catch (error) {
      // No request data or error text in logs (it could carry personal data): only the error class.
      console.error('auth route error:', error instanceof Error ? error.name : 'unknown');
      return json(500, { message: MESSAGES.error });
    }
  };
}

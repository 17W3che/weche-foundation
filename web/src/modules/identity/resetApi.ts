import {
  BadRequest,
  isAllowedOrigin,
  isJson,
  json,
  readJsonObject,
  requestIdOf,
  stringField,
} from './auth';
import type { ResetResult } from './passwordReset';

/**
 * HTTP layer for password reset (mounted at /api/reset/[...all]):
 *
 *   POST /api/reset/request   { email }                -> always 200 with the same message
 *   POST /api/reset/complete  { token, password }      -> ok, invalid link, or weak password
 *
 * Same defences as /api/auth: JSON only and a present Origin must be ours, both checked before the body is read.
 * The request route never says whether an address has an account.
 */

export interface ResetApi {
  requestPasswordReset(input: { email: string; requestId?: string; appUrl?: string }): Promise<void>;
  resetPassword(input: { token: string; newPassword: string; requestId?: string }): Promise<ResetResult>;
}

const MAX_EMAIL = 254;
const MAX_PASSWORD = 1024;
const MAX_TOKEN = 128;

export const RESET_MESSAGES = {
  sent: 'If there is an account for that email address, we have sent a link to reset the password. It works for 30 minutes.',
  badEmail: 'Please enter your email address.',
  badInput: 'Please enter your new password.',
  invalid: 'This link has expired or has already been used. Please ask for a new one.',
  weak: 'Please choose a password that meets all three rules below.',
  weakEmail: 'Please choose a password that is different from your email address.',
  unsupported: 'Please send the form as JSON.',
  forbidden: 'This request did not come from the Weche Foundation site, so we have stopped it.',
  error: 'Something went wrong on our side. Please try again in a few minutes.',
  notFound: 'Not found.',
} as const;

/** APP_URL; only in development the address the request came to. Never trust the Host header elsewhere. */
function baseUrlFor(request: Request): string | undefined {
  if (process.env.APP_URL) return process.env.APP_URL;
  return process.env.NODE_ENV === 'development' ? new URL(request.url).origin : undefined;
}

export function createResetHandler(api: ResetApi) {
  async function requestReset(request: Request): Promise<Response> {
    let email: string;
    try {
      email = stringField(await readJsonObject(request), 'email', MAX_EMAIL);
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { status: 'invalid', message: RESET_MESSAGES.badEmail });
      throw error;
    }
    await api.requestPasswordReset({ email, requestId: requestIdOf(request), appUrl: baseUrlFor(request) });
    return json(200, { status: 'sent', message: RESET_MESSAGES.sent });
  }

  async function complete(request: Request): Promise<Response> {
    let token: string;
    let password: string;
    try {
      const body = await readJsonObject(request);
      token = stringField(body, 'token', MAX_TOKEN);
      password = stringField(body, 'password', MAX_PASSWORD);
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { status: 'invalid', message: RESET_MESSAGES.invalid });
      throw error;
    }
    const result = await api.resetPassword({ token, newPassword: password, requestId: requestIdOf(request) });
    switch (result.status) {
      case 'ok':
        return json(200, { status: 'ok' });
      case 'weak':
        return json(422, {
          status: 'weak',
          reasons: result.reasons,
          message: result.reasons.includes('same_as_email') ? RESET_MESSAGES.weakEmail : RESET_MESSAGES.weak,
        });
      default:
        return json(400, { status: 'invalid', message: RESET_MESSAGES.invalid });
    }
  }

  return async function handle(request: Request, path: readonly string[]): Promise<Response> {
    try {
      const route = path.join('/');
      if (route !== 'request' && route !== 'complete') return json(404, { message: RESET_MESSAGES.notFound });
      if (!isAllowedOrigin(request)) return json(403, { status: 'forbidden', message: RESET_MESSAGES.forbidden });
      if (!isJson(request)) return json(415, { status: 'unsupported', message: RESET_MESSAGES.unsupported });
      return route === 'request' ? await requestReset(request) : await complete(request);
    } catch (error) {
      console.error('reset route error:', error instanceof Error ? error.name : 'unknown');
      return json(500, { message: RESET_MESSAGES.error });
    }
  };
}

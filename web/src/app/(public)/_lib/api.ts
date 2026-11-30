import { messageForResponse, NETWORK_MESSAGE } from './messages';

export type ApiResult = { kind: 'ok'; body: Record<string, unknown> } | { kind: 'error'; message: string; httpStatus: number | null; reason: string | null };

/** POST JSON to the auth API. Network and unreadable replies become plain messages; nothing is thrown. */
export async function postAuth(path: string, payload: Record<string, unknown>): Promise<ApiResult> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { kind: 'error', message: NETWORK_MESSAGE, httpStatus: null, reason: null };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // not JSON: handled below
  }
  if (response.ok && body !== null && typeof body === 'object') return { kind: 'ok', body: body as Record<string, unknown> };
  const reason = body !== null && typeof body === 'object' && typeof (body as { status?: unknown }).status === 'string' ? (body as { status: string }).status : null;
  return { kind: 'error', message: messageForResponse(response.status, body), httpStatus: response.status, reason };
}

/**
 * The challenge id from step 1 to step 2: kept in sessionStorage (this tab only, gone when the tab closes),
 * never in the URL or localStorage. It is not a credential by itself: without the emailed/texted code it opens nothing,
 * and wrong codes are limited and counted towards the lock.
 */
const CHALLENGE_KEY = 'weche.signin.challenge';

export const challenge = {
  save(id: string) {
    try {
      sessionStorage.setItem(CHALLENGE_KEY, id);
    } catch {
      // storage blocked: the code page will send the person back to the start
    }
  },
  read(): string | null {
    try {
      return sessionStorage.getItem(CHALLENGE_KEY);
    } catch {
      return null;
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(CHALLENGE_KEY);
    } catch {
      // ignore
    }
  },
};

/**
 * The address typed on the reset form, kept for the "Check your email" page (and its resend button). Like the
 * challenge above it stays in this tab's sessionStorage only: never in the URL, where it would reach logs and history.
 */
const RESET_EMAIL_KEY = 'weche.reset.email';

export const resetEmail = {
  save(email: string) {
    try {
      sessionStorage.setItem(RESET_EMAIL_KEY, email);
    } catch {
      // storage blocked: the sent page will send the person back to the form
    }
  },
  read(): string | null {
    try {
      return sessionStorage.getItem(RESET_EMAIL_KEY);
    } catch {
      return null;
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(RESET_EMAIL_KEY);
    } catch {
      // ignore
    }
  },
};

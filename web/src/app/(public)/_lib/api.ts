import { messageForResponse, NETWORK_MESSAGE } from './messages';

export type ApiResult =
  | { kind: 'ok'; body: Record<string, unknown> }
  | { kind: 'error'; message: string; httpStatus: number | null; reason: string | null; /** When the lock ends, for a 423 reply that says so. */ lockedUntil: Date | null };

function lockEnd(httpStatus: number, body: unknown): Date | null {
  if (httpStatus !== 423 || body === null || typeof body !== 'object') return null;
  const until = (body as { until?: unknown }).until;
  const when = typeof until === 'string' ? new Date(until) : null;
  return when && !Number.isNaN(when.getTime()) ? when : null;
}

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
    return { kind: 'error', message: NETWORK_MESSAGE, httpStatus: null, reason: null, lockedUntil: null };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // not JSON: handled below
  }
  if (response.ok && body !== null && typeof body === 'object') return { kind: 'ok', body: body as Record<string, unknown> };
  const reason = body !== null && typeof body === 'object' && typeof (body as { status?: unknown }).status === 'string' ? (body as { status: string }).status : null;
  return { kind: 'error', message: messageForResponse(response.status, body), httpStatus: response.status, reason, lockedUntil: lockEnd(response.status, body) };
}

/**
 * The challenge id from step 1 to step 2: kept in sessionStorage (this tab only, gone when the tab closes),
 * never in the URL or localStorage. It is not a credential by itself: without the emailed/texted code it opens nothing,
 * and wrong codes are limited and counted towards the lock.
 */
const CHALLENGE_KEY = 'weche.signin.challenge';
/** "Keep me signed in", as ticked on step 1, travels with the challenge to step 2 (same tab, same lifetime). */
const REMEMBER_KEY = 'weche.signin.remember';

export const challenge = {
  save(id: string, remember = false) {
    try {
      sessionStorage.setItem(CHALLENGE_KEY, id);
      if (remember) sessionStorage.setItem(REMEMBER_KEY, '1');
      else sessionStorage.removeItem(REMEMBER_KEY);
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
  remember(): boolean {
    try {
      return sessionStorage.getItem(REMEMBER_KEY) === '1';
    } catch {
      return false;
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(CHALLENGE_KEY);
      sessionStorage.removeItem(REMEMBER_KEY);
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

/**
 * Plain-language messages for the sign-in screens. The API already sends plain
 * messages; this only adds the lock time and covers replies we cannot read.
 */

export const NETWORK_MESSAGE =
  'We could not reach the Weche Foundation site. Please check your internet connection and try again.';

export const GENERIC_MESSAGE = 'Something went wrong on our side. Please try again in a few minutes.';

/** 24-hour local time, e.g. 14:20. */
export function formatClock(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

interface ApiBody {
  status?: unknown;
  message?: unknown;
  until?: unknown;
}

/** The text to show for an API reply. Never shows raw codes, JSON or status numbers. */
export function messageForResponse(httpStatus: number, body: unknown): string {
  if (body === null || typeof body !== 'object') return GENERIC_MESSAGE;
  const { message, until } = body as ApiBody;
  const apiMessage = typeof message === 'string' && message.length > 0 ? message : null;

  if (httpStatus === 423) {
    const when = typeof until === 'string' ? new Date(until) : null;
    if (when && !Number.isNaN(when.getTime())) {
      return `Too many tries. For your safety, sign-in is paused. You can try again at ${formatClock(when)}.`;
    }
    return apiMessage ?? GENERIC_MESSAGE;
  }
  return apiMessage ?? GENERIC_MESSAGE;
}

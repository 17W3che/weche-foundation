import { describe, expect, it } from 'vitest';
import { formatClock, messageForResponse, NETWORK_MESSAGE } from '@/app/(public)/_lib/messages';

describe('formatClock', () => {
  it('formats a time as 24-hour HH:MM', () => {
    expect(formatClock(new Date(2026, 10, 29, 9, 5))).toBe('09:05');
    expect(formatClock(new Date(2026, 10, 29, 14, 20))).toBe('14:20');
  });
});

describe('messageForResponse', () => {
  const until = new Date(2026, 10, 29, 14, 20);

  it('uses the plain message the API sends for ordinary refusals', () => {
    expect(messageForResponse(401, { status: 'failed', message: 'That email address and password do not match.' })).toBe(
      'That email address and password do not match.',
    );
    expect(messageForResponse(400, { status: 'expired', message: 'That code has expired.' })).toBe('That code has expired.');
  });

  it('tells a locked person the time they can try again', () => {
    const text = messageForResponse(423, { status: 'locked', until: until.toISOString(), message: 'ignored' });
    expect(text).toBe('Too many tries. For your safety, sign-in is paused. You can try again at 14:20.');
  });

  it('falls back to the API lock message if the time is missing or invalid', () => {
    expect(messageForResponse(423, { status: 'locked', until: 'nonsense', message: 'Please wait 3 minutes.' })).toBe('Please wait 3 minutes.');
  });

  it('never shows raw codes or JSON for unreadable replies', () => {
    expect(messageForResponse(500, null)).toMatch(/something went wrong/i);
    expect(messageForResponse(502, 'oops')).toMatch(/something went wrong/i);
    expect(messageForResponse(500, { message: 42 })).toMatch(/something went wrong/i);
  });

  it('has a plain network message', () => {
    expect(NETWORK_MESSAGE).toMatch(/internet connection/i);
  });
});

import { describe, expect, it } from 'vitest';
import { COMMITTEE_SESSION_MAX_MS, committeeSessionTooOld } from '@/modules/identity/sessionAge';

const MIN = 60 * 1000;
const created = new Date('2026-03-01T09:00:00.000Z');
const at = (minutes: number) => new Date(created.getTime() + minutes * MIN);

describe('committee session age', () => {
  it('is 30 minutes', () => {
    expect(COMMITTEE_SESSION_MAX_MS).toBe(30 * MIN);
  });
  it('a session 29 minutes old is accepted', () => {
    expect(committeeSessionTooOld(created, at(29))).toBe(false);
  });
  it('a session exactly 30 minutes old is accepted, 31 minutes is too old', () => {
    expect(committeeSessionTooOld(created, at(30))).toBe(false);
    expect(committeeSessionTooOld(created, at(31))).toBe(true);
  });
});

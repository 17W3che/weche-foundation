import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE_LIMIT_MS,
  COMMITTEE_SESSION_MAX_MS,
  committeeSessionTooOld,
  IDLE_LIMIT_MS,
  LAST_SEEN_SLIDE_MS,
  REMEMBER_ABSOLUTE_LIMIT_MS,
  REMEMBER_IDLE_LIMIT_MS,
  sessionVerdict,
} from '@/modules/identity/sessionAge';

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

describe('session verdict (idle and absolute limits)', () => {
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const live = (over: Partial<Parameters<typeof sessionVerdict>[0]> = {}, minutesSinceSeen = 0, minutesSinceCreated = minutesSinceSeen) =>
    sessionVerdict({ createdAt: created, lastSeenAt: at(minutesSinceCreated - minutesSinceSeen), remember: false, roles: ['member'], ...over }, at(minutesSinceCreated));

  it('has the agreed limits', () => {
    expect(IDLE_LIMIT_MS).toBe(60 * MIN);
    expect(REMEMBER_IDLE_LIMIT_MS).toBe(7 * DAY);
    expect(ABSOLUTE_LIMIT_MS).toBe(12 * HOUR);
    expect(REMEMBER_ABSOLUTE_LIMIT_MS).toBe(30 * DAY);
    expect(LAST_SEEN_SLIDE_MS).toBe(MIN);
  });

  it('is idle-expired after 60 minutes without activity: live at 59 and 60, idle at 61', () => {
    expect(live({}, 59)).toBe('live');
    expect(live({}, 60)).toBe('live');
    expect(live({}, 61)).toBe('idle');
  });

  it('keeps a busy session alive past an hour, until the 12 hour cap', () => {
    // seen one minute ago, signed in 11 hours ago
    expect(live({}, 1, 11 * 60)).toBe('live');
    expect(live({}, 1, 12 * 60)).toBe('live');
    expect(live({}, 1, 12 * 60 + 1)).toBe('absolute');
  });

  it('remember me gives a family-only account 7 days idle and 30 days absolute', () => {
    expect(live({ remember: true }, 6 * 24 * 60)).toBe('live');
    expect(live({ remember: true }, 7 * 24 * 60 + 1)).toBe('idle');
    expect(live({ remember: true }, 1, 29 * 24 * 60)).toBe('live');
    expect(live({ remember: true }, 1, 30 * 24 * 60 + 1)).toBe('absolute');
  });

  it.each([['committee'], ['treasurer'], ['secretary'], ['legal'], ['admin']] as const)('remember me is ignored for the %s role', (role) => {
    expect(live({ remember: true, roles: ['member', role] }, 61)).toBe('idle');
    expect(live({ remember: true, roles: [role] }, 59)).toBe('live');
  });

  it('a family representative is not a committee role, so remember applies', () => {
    expect(live({ remember: true, roles: ['family_representative'] }, 24 * 60)).toBe('live');
  });

  it('the Committee 30-minute rule is unchanged by the new limits', () => {
    expect(committeeSessionTooOld(created, at(31))).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { ROLES as SCHEMA_ROLES } from '@/db/schema/identity';
import { ROLES, canOpen, portalsFor, type Role } from '@/modules/access/roles';
import { defaultPortal } from '@/modules/identity/portal';

const COMMITTEE_ROLES: Role[] = ['committee', 'treasurer', 'secretary', 'legal', 'admin'];
const FAMILY_ONLY_ROLES: Role[] = ['member', 'family_representative'];

describe('ROLES', () => {
  it('matches the role_grant CHECK constraint list in the schema', () => {
    expect([...ROLES]).toEqual([...SCHEMA_ROLES]);
  });

  it('is a readonly tuple, so it cannot be mutated', () => {
    // Type-only check: the closure is never called, so the array is never mutated.
    const mutate = () => {
      // @ts-expect-error ROLES is readonly
      ROLES.push('wizard');
    };
    expect(mutate).toBeTypeOf('function');
  });
});

describe('portalsFor', () => {
  it.each(FAMILY_ONLY_ROLES)('gives only family to %s', (role) => {
    expect(portalsFor([role])).toEqual(['family']);
  });

  it.each(COMMITTEE_ROLES)('gives family and committee to %s', (role) => {
    expect(portalsFor([role])).toEqual(['family', 'committee']);
  });

  it('gives an empty list when there are no roles', () => {
    expect(portalsFor([])).toEqual([]);
  });

  it('returns family then committee in a stable order', () => {
    expect(portalsFor(['admin', 'member'])).toEqual(['family', 'committee']);
  });

  it('gives no duplicate portals when roles repeat', () => {
    expect(portalsFor(['member', 'member'])).toEqual(['family']);
    expect(portalsFor(['committee', 'committee', 'treasurer'])).toEqual(['family', 'committee']);
  });

  it('gives family to a committee-only account', () => {
    expect(portalsFor(['committee'])).toEqual(['family', 'committee']);
  });

  it('rejects unknown role strings at the type level', () => {
    // Type-only check: the closure is never called, so the bad input never runs.
    const reject = () => {
      // @ts-expect-error 'wizard' is not a Role
      portalsFor(['wizard']);
    };
    expect(reject).toBeTypeOf('function');
  });
});

describe('defaultPortal', () => {
  it('is null when there are no roles', () => {
    expect(defaultPortal([])).toBeNull();
  });

  it.each(FAMILY_ONLY_ROLES)('is family for %s', (role) => {
    expect(defaultPortal([role])).toBe('family');
  });

  it.each(COMMITTEE_ROLES)('is family for %s, which is allowed for every role', (role) => {
    expect(defaultPortal([role])).toBe('family');
  });

  it('is family for a person with both member and committee roles', () => {
    expect(defaultPortal(['member', 'committee'])).toBe('family');
  });

  it('is family for a role-only committee account', () => {
    expect(defaultPortal(['committee'])).toBe('family');
  });

  it('is family when roles repeat', () => {
    expect(defaultPortal(['member', 'member'])).toBe('family');
  });

  it('rejects unknown role strings at the type level', () => {
    // Type-only check: the closure is never called, so the bad input never runs.
    const reject = () => {
      // @ts-expect-error 'nope' is not a Role
      defaultPortal(['nope']);
    };
    expect(reject).toBeTypeOf('function');
  });
});

describe('canOpen', () => {
  it('lets a member open family but not committee', () => {
    expect(canOpen(['member'], 'family')).toBe(true);
    expect(canOpen(['member'], 'committee')).toBe(false);
  });

  it('lets a family representative open family but not committee', () => {
    expect(canOpen(['family_representative'], 'family')).toBe(true);
    expect(canOpen(['family_representative'], 'committee')).toBe(false);
  });

  it.each(COMMITTEE_ROLES)('lets %s open both portals', (role) => {
    expect(canOpen([role], 'family')).toBe(true);
    expect(canOpen([role], 'committee')).toBe(true);
  });

  it('lets a person with both member and committee roles open both portals', () => {
    expect(canOpen(['member', 'committee'], 'family')).toBe(true);
    expect(canOpen(['member', 'committee'], 'committee')).toBe(true);
  });

  it('denies every portal when there are no roles', () => {
    expect(canOpen([], 'family')).toBe(false);
    expect(canOpen([], 'committee')).toBe(false);
  });

  it('rejects unknown portal names at the type level', () => {
    // Type-only check: the closure is never called, so the bad input never runs.
    const reject = () => {
      // @ts-expect-error 'admin' is not a Portal
      canOpen(['admin'], 'admin');
    };
    expect(reject).toBeTypeOf('function');
  });
});

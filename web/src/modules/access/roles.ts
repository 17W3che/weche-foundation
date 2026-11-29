/** Every role an account can hold. Must match the role_grant CHECK constraint. */
export const ROLES = [
  'member',
  'family_representative',
  'committee',
  'treasurer',
  'secretary',
  'legal',
  'admin',
] as const;

export type Role = (typeof ROLES)[number];

/** Portals in their stable display order. */
export const PORTALS = ['family', 'committee'] as const;

export type Portal = (typeof PORTALS)[number];

/** Portals each role grants. Every role grants family; committee is granted to officer roles. */
const PORTAL_ACCESS: Record<Role, readonly Portal[]> = {
  member: ['family'],
  family_representative: ['family'],
  committee: ['family', 'committee'],
  treasurer: ['family', 'committee'],
  secretary: ['family', 'committee'],
  legal: ['family', 'committee'],
  admin: ['family', 'committee'],
};

/** The portals these roles may open, in stable order with no duplicates. */
export function portalsFor(roles: readonly Role[]): Portal[] {
  return PORTALS.filter((portal) => roles.some((role) => PORTAL_ACCESS[role].includes(portal)));
}

export function canOpen(roles: readonly Role[], portal: Portal): boolean {
  return portalsFor(roles).includes(portal);
}

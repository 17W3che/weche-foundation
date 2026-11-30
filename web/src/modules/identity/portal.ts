import { canOpen, type Portal, type Role } from '@/modules/access/roles';

/** Family is the default portal whenever the account may open it, even if it also holds committee roles. */
export function defaultPortal(roles: readonly Role[]): Portal | null {
  return canOpen(roles, 'family') ? 'family' : null;
}

/** Where a person goes after signing in: their default portal, or 'join' (the /join pages) for an applicant with no role yet. */
export type Landing = Portal | 'join';

export function landingFor(roles: readonly Role[]): Landing {
  return defaultPortal(roles) ?? 'join';
}

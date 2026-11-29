import { canOpen, type Portal, type Role } from '@/modules/access/roles';

/** Family is the default portal whenever the account may open it, even if it also holds committee roles. */
export function defaultPortal(roles: readonly Role[]): Portal | null {
  return canOpen(roles, 'family') ? 'family' : null;
}

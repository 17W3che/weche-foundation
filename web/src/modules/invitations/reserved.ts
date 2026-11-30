/**
 * Words under /join that are routes of their own (the onboarding steps and the expired page), never invitation tokens.
 * A real token is 43 characters of base64url, so none of these can collide with one.
 */
export const RESERVED_JOIN_SEGMENTS = [
  'account',
  'email',
  'family',
  'household',
  'preferences',
  'waiting',
  'welcome',
  'resume',
  'expired',
] as const;

export function isReservedJoinSegment(segment: string): boolean {
  return (RESERVED_JOIN_SEGMENTS as readonly string[]).includes(segment.toLowerCase());
}

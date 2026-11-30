/** "Amina W." for lists where a full name is not needed. */
export function shortName(p: { firstName: string; lastName: string }): string {
  const first = p.firstName.trim();
  const last = p.lastName.trim();
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
}

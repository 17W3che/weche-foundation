/**
 * "a•••••@example.com": first letter, a fixed run of bullets (so the length is not shown) and the domain.
 * The invitation page never shows more of the address than this.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return '•••••';
  return `${email[0].toLowerCase()}•••••@${email.slice(at + 1).toLowerCase()}`;
}

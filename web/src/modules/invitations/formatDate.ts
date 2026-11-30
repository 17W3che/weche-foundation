const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NAIROBI_OFFSET_MS = 3 * 3_600_000; // East Africa Time, no daylight saving

/** "12 Dec 2026" in Nairobi time, the way the design shows dates. */
export function formatDate(date: Date): string {
  const local = new Date(date.getTime() + NAIROBI_OFFSET_MS);
  return `${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]} ${local.getUTCFullYear()}`;
}

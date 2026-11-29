import type { Tx } from '@/db/client';
import { auditLog } from '@/db/schema';

export interface AuditEntry {
  actorAccountId: string | null;
  action: string;
  subjectType?: string;
  subjectId?: string;
  detail?: Record<string, unknown>;
  requestId?: string;
}

/** Dotted lowercase names, e.g. `auth.sign_in.succeeded`; at least two segments. */
const ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/**
 * Forbidden detail keys (secrets must never reach the audit log). The rule:
 *  1. the whole key, case-insensitively, is `password`, `code`, `token`,
 *     `secret` or `otp`; or
 *  2. the LAST word of the key is `password`, `token`, `secret` or `otp`,
 *     where words are split on `_`, `-` and camelCase boundaries
 *     (`new_password`, `resetToken`, `Password`).
 * `code` is only forbidden as the whole key, so `status_code` and
 * `postcode_area` stay allowed; `tokenCount` and `codes_issued` also pass
 * because the secret word is not last.
 */
const FORBIDDEN_WHOLE = new Set(['password', 'code', 'token', 'secret', 'otp']);
const FORBIDDEN_LAST_WORD = new Set(['password', 'token', 'secret', 'otp']);

function isForbiddenKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (FORBIDDEN_WHOLE.has(lower)) return true;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_-]+/);
  return FORBIDDEN_LAST_WORD.has(words[words.length - 1] ?? '');
}

function findForbiddenKey(value: unknown, path: string): string | undefined {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findForbiddenKey(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const here = path ? `${path}.${key}` : key;
      if (isForbiddenKey(key)) return here;
      const hit = findForbiddenKey(child, here);
      if (hit) return hit;
    }
  }
  return undefined;
}

/**
 * Appends an audit row using the caller's transaction, so the row commits or
 * rolls back together with the audited action.
 */
export async function writeAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  if (!ACTION_PATTERN.test(entry.action)) {
    throw new Error(`Invalid audit action name: ${JSON.stringify(entry.action)}`);
  }
  const detail = entry.detail ?? {};
  const bad = findForbiddenKey(detail, '');
  if (bad) throw new Error(`Forbidden key in audit detail: "${bad}" (secrets must not be audited)`);

  await tx.insert(auditLog).values({
    actorAccountId: entry.actorAccountId,
    action: entry.action,
    subjectType: entry.subjectType ?? null,
    subjectId: entry.subjectId ?? null,
    detail,
    requestId: entry.requestId ?? null,
  });
}

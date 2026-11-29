import type { Tx } from '@/db/client';
import { auditLog } from '@/db/schema';

export interface AuditEntry {
  actorAccountId: string | null;
  action: string;
  subjectType?: string;
  subjectId?: string;
  /** Free-form context; only KEYS are scanned for secrets, values are not. */
  detail?: Record<string, unknown>;
  requestId?: string;
}

/** Dotted lowercase names, e.g. `auth.sign_in.succeeded`; at least two segments. */
const ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/**
 * Forbidden detail keys: secrets must never reach the append-only audit log.
 * Words are the key split on `_`, `-` and camelCase boundaries, lowercased,
 * digits kept attached (`2fa` is one word). A key is forbidden when:
 *  (a) it is exactly `code`;
 *  (b) its last word is `code` and an earlier word is a second-step marker
 *      (otp, sms, totp, mfa, 2fa, verification, one, time, pin, second, step);
 *  (c) any word is `otp`;
 *  (d) its last word is password/passwd/pwd/token/secret/pin or a plural
 *      (passwords, tokens, secrets, pins);
 *  (e) any word is `password` or `token` (password_hash, tokenCount);
 *  (f) its lowercased whole key is accesstoken, refreshtoken, apikey or
 *      authorization.
 * Still allowed: status_code, postcode_area, codes_issued, account_id.
 */
const CODE_MARKERS = new Set(['otp', 'sms', 'totp', 'mfa', '2fa', 'verification', 'one', 'time', 'pin', 'second', 'step']);
const SECRET_LAST_WORDS = new Set(['password', 'passwd', 'pwd', 'token', 'secret', 'pin', 'passwords', 'tokens', 'secrets', 'pins']);
const SECRET_ANY_WORDS = new Set(['password', 'token']);
const SECRET_WHOLE_KEYS = new Set(['accesstoken', 'refreshtoken', 'apikey', 'authorization']);

function isForbiddenKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower === 'code' || SECRET_WHOLE_KEYS.has(lower)) return true;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_-]+/)
    .filter(Boolean);
  const last = words[words.length - 1] ?? '';
  if (last === 'code' && words.slice(0, -1).some((w) => CODE_MARKERS.has(w))) return true;
  if (words.includes('otp')) return true;
  if (SECRET_LAST_WORDS.has(last)) return true;
  return words.some((w) => SECRET_ANY_WORDS.has(w));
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
  let detail: Record<string, unknown>;
  try {
    detail = JSON.parse(JSON.stringify(entry.detail ?? {}));
  } catch {
    throw new Error('audit detail must be JSON-serialisable and acyclic');
  }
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

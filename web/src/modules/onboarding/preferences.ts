import { eq } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { accountPreference, membershipRequest } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { householdDraft } from './draft';
import { DEFAULT_TEXT_SIZE, parseLanguage, parseReminders, parseTextSize, type Language, type Reminder, type TextSize } from './preferenceOptions';

/**
 * Onboarding step 5, "Make it comfortable". `savePreferences` stores the choices (one row per account, upserted),
 * moves the request to the last step (5, ready to submit) and audits the enum values only. The language is stored
 * only: translations come later. Reminders go by email (the only channel).
 */

export interface Preferences {
  textSize: TextSize;
  language: Language;
  reminders: Reminder[];
  channel: 'email';
  /** False when nothing was stored yet (the values are the defaults). */
  saved: boolean;
}

export async function getPreferences(db: Db | Tx, accountId: string): Promise<Preferences> {
  const [row] = await db.select().from(accountPreference).where(eq(accountPreference.accountId, accountId));
  if (!row) return { textSize: DEFAULT_TEXT_SIZE, language: 'en', reminders: [], channel: 'email', saved: false };
  return {
    textSize: parseTextSize(row.textSize) ?? DEFAULT_TEXT_SIZE,
    language: parseLanguage(row.language) ?? 'en',
    reminders: parseReminders(row.reminders) ?? [],
    channel: 'email',
    saved: true,
  };
}

export type SaveResult = { status: 'ok'; preferences: Preferences } | { status: 'invalid' } | { status: 'unavailable' };

export async function savePreferences(
  db: Db,
  input: { requestId: string; textSize: string; language: string; reminders: unknown },
  options: { requestId?: string } = {},
): Promise<SaveResult> {
  const textSize = parseTextSize(input.textSize);
  const language = parseLanguage(input.language);
  const reminders = parseReminders(input.reminders);
  return db.transaction(async (tx): Promise<SaveResult> => {
    const draft = await householdDraft(tx, input.requestId, true);
    if (!draft) return { status: 'unavailable' };
    if (!textSize || !language || !reminders) return { status: 'invalid' };
    const now = new Date();
    await tx
      .insert(accountPreference)
      .values({ accountId: draft.accountId, textSize, language, reminders, channel: 'email', updatedAt: now })
      .onConflictDoUpdate({ target: accountPreference.accountId, set: { textSize, language, reminders, channel: 'email', updatedAt: now } });
    if (draft.step < 5) await tx.update(membershipRequest).set({ currentStep: 5 }).where(eq(membershipRequest.id, draft.id));
    await writeAudit(tx, {
      actorAccountId: draft.accountId,
      action: 'onboarding.preferences_saved',
      subjectType: 'membership_request',
      subjectId: draft.id,
      detail: { text_size: textSize, language, reminders, channel: 'email' },
      requestId: options.requestId,
    });
    return { status: 'ok', preferences: { textSize, language, reminders, channel: 'email', saved: true } };
  });
}

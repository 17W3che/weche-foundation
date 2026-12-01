'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { TEXT_COOKIE, TEXT_COOKIE_MAX_AGE_SECONDS } from '@/modules/onboarding/preferenceOptions';
import { savePreferences } from '@/modules/onboarding/preferences';
import type { SaveState } from './PreferencesForm';

/**
 * Saves step 5. The request is the signed-in applicant's own open draft. The text size is also written to the
 * `weche_text` cookie (not a secret, readable by the page script, one year) so it applies before paint everywhere.
 */
export async function savePreferencesAction(input: { textSize: string; language: string; reminders: string[] }): Promise<SaveState> {
  const applicant = await requireApplicant({ allow: ['draft'] });
  if (applicant.request.currentStep < 4) redirect(joinPathFor(applicant.request));
  const result = await savePreferences(db, {
    requestId: applicant.request.id,
    textSize: String(input?.textSize ?? '').slice(0, 20),
    language: String(input?.language ?? '').slice(0, 10),
    reminders: Array.isArray(input?.reminders) ? input.reminders.slice(0, 10).map((r) => String(r).slice(0, 30)) : null,
  });
  if (result.status !== 'ok') return { status: 'error', message: 'We could not save your choices. Please try again.' };
  (await cookies()).set(TEXT_COOKIE, result.preferences.textSize, {
    httpOnly: false,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: TEXT_COOKIE_MAX_AGE_SECONDS,
  });
  return { status: 'ok' };
}

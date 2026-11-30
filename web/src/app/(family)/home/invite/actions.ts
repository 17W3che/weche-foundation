'use server';

import { after } from 'next/server';
import { headers } from 'next/headers';
import { db } from '@/db/client';
import { createInvitation } from '@/modules/invitations/invitations';
import { requireViewer } from '@/modules/identity/viewer';
import { MAX_EMAIL } from '@/modules/identity/limits';
import { getMailer } from '@/modules/mail/mailer';
import type { InviteState } from './InviteForm';

const MESSAGES = {
  invalid: 'Please enter a valid email address.',
  limit: 'You have sent 5 invitations today. Please try again tomorrow.',
  forbidden: 'You cannot send invitations yet.',
  unsupported: 'Please choose who you are inviting.',
} as const;

/** APP_URL; only in development the address the request came to. Never trust the Host header elsewhere. */
async function baseUrl(): Promise<string | undefined> {
  if (process.env.APP_URL) return process.env.APP_URL;
  if (process.env.NODE_ENV !== 'development') return undefined;
  const h = await headers();
  const host = h.get('host');
  return host ? `${h.get('x-forwarded-proto') ?? 'http'}://${host}` : undefined;
}

/**
 * Sends one invitation for the signed-in person. An address that already has an account gets the same answer as
 * a new one, so this page cannot be used to find out who has an account.
 */
export async function sendInvitation(_previous: InviteState, formData: FormData): Promise<InviteState> {
  const viewer = await requireViewer('family');
  if (!viewer.personId) return { status: 'error', message: MESSAGES.forbidden };

  const email = String(formData.get('email') ?? '').trim();
  const choice = String(formData.get('kind') ?? 'family');
  if (email.length > MAX_EMAIL) return { status: 'error', message: MESSAGES.invalid };
  const spouse = choice.startsWith('spouse:') ? choice.slice('spouse:'.length) : null;
  if ((choice !== 'family' && spouse === null) || spouse === '') return { status: 'error', message: MESSAGES.unsupported };

  const result = await createInvitation(
    db,
    getMailer(),
    { inviterPersonId: viewer.personId, email, kind: spouse ? 'spouse' : 'family', spouseOfPersonId: spouse ?? undefined },
    { appUrl: await baseUrl(), defer: (sending) => after(sending) },
  );
  switch (result.status) {
    case 'sent':
    case 'exists':
      return { status: 'done', email };
    case 'invalid_email':
      return { status: 'error', message: MESSAGES.invalid };
    case 'limit':
      return { status: 'error', message: MESSAGES.limit };
    case 'forbidden':
      return { status: 'error', message: MESSAGES.forbidden };
  }
}

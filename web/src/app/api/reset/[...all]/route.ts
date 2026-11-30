import { db } from '@/db/client';
import { requestPasswordReset, resetPassword } from '@/modules/identity/passwordReset';
import { createResetHandler } from '@/modules/identity/resetApi';
import { getMailer } from '@/modules/mail/mailer';

// Password reset endpoints: POST /api/reset/request and /api/reset/complete.
const handle = createResetHandler({
  requestPasswordReset: (input) => requestPasswordReset(db, getMailer(), input),
  resetPassword: (input) => resetPassword(db, input),
});

export async function POST(request: Request, { params }: { params: Promise<{ all: string[] }> }) {
  const { all } = await params;
  return handle(request, all);
}

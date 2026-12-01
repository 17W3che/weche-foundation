import { chooseCodeSender } from '@/modules/identity/codeSender';
import { authSecret } from '@/modules/identity/challenges';
import { getMailer } from '@/modules/mail/mailer';

type Env = Record<string, string | undefined>;

/**
 * Run once when the server starts (src/instrumentation.ts). Throws, so the server refuses to start, when production is
 * misconfigured: the e2e code or mail files switched on, AUTH_SECRET missing, short or still the placeholder, or mail
 * not configured. `next build` (NEXT_PHASE=phase-production-build), development and the e2e server are left alone.
 */
export function startupChecks(env: Env = process.env): void {
  chooseCodeSender(env); // throws for E2E_CODE_FILE in production
  if (env.NODE_ENV !== 'production' || env.NEXT_PHASE === 'phase-production-build') return;
  const secret = authSecret(env.AUTH_SECRET ?? '');
  if (secret.startsWith('dev-only')) throw new Error('AUTH_SECRET is still the development placeholder');
  getMailer(env); // throws without SMTP_HOST / MAIL_FROM, or with E2E_MAIL_FILE
}

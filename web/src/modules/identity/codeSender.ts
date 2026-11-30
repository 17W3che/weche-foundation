import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createSmtpMailer, type MailTransport, type Mailer } from '@/modules/mail/mailer';
import { emailCodeEmail } from '@/modules/mail/templates';

/**
 * Delivers a second-step code to a person. No SMS or email provider is chosen
 * yet; this is the seam where one plugs in.
 */
export interface CodeSender {
  send(to: string, code: string): Promise<void>;
}

/** Test double: remembers the last code sent to each recipient. */
export function createMemoryCodeSender(): CodeSender & {
  lastCodeFor(to: string): string | undefined;
  clear(): void;
} {
  const last = new Map<string, string>();
  return {
    async send(to: string, code: string) {
      last.set(to, code);
    },
    lastCodeFor(to: string): string | undefined {
      return last.get(to);
    },
    clear() {
      last.clear();
    },
  };
}

/** Hides most of an address for local logs: `me***@example.test`. */
function mask(to: string): string {
  const at = to.indexOf('@');
  if (at < 0) return '***';
  return `${to.slice(0, Math.min(2, at))}***${to.slice(at)}`;
}

/**
 * Development only: prints the code to the server console so a developer can
 * sign in locally. Refuses (throws) outside NODE_ENV=development, so a code is
 * never written to production logs.
 */
export const consoleCodeSender: CodeSender = {
  async send(to, code) {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('The console code sender only works in development; configure a real code sender.');
    }
    console.info(`[dev only] Second-step code for ${mask(to)}: ${code}`);
  },
};

/**
 * End-to-end tests only: keeps the latest code per recipient in a JSON file
 * (`{ "member@example.test": "123456" }`) so a browser test can read it. Never
 * returned by `chooseCodeSender` in production.
 */
export function createFileCodeSender(file: string): CodeSender {
  return {
    async send(to, code) {
      let current: Record<string, string> = {};
      try {
        current = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
      } catch {
        // missing or unreadable file: start again
      }
      current[to] = code;
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(current), { mode: 0o600 });
      renameSync(temp, file); // atomic, so a reader never sees half a file
    },
  };
}

/**
 * Picks the sender for this process. The file sender needs E2E_CODE_FILE and is
 * impossible in production: that combination throws, at startup (see
 * src/instrumentation.ts) and again when sign-in is first loaded.
 */
export type { MailTransport } from '@/modules/mail/mailer';

/**
 * Sends the code by email. The message is plain text, says the code expires in
 * 10 minutes and that Weche staff never ask for it. Failures propagate so sign-in
 * fails closed rather than pretending a code was sent.
 */
export function createEmailCodeSender(transport: MailTransport, from: string): CodeSender {
  return createMailerCodeSender(createSmtpMailer({ MAIL_FROM: from }, transport));
}

/** A code sender that delivers through any Mailer. */
export function createMailerCodeSender(mailer: Mailer): CodeSender {
  return {
    async send(to, code) {
      const { subject, text } = emailCodeEmail({ code });
      await mailer.send({ to, subject, text });
    },
  };
}

export function chooseCodeSender(env: Record<string, string | undefined> = process.env): CodeSender {
  const file = env.E2E_CODE_FILE;
  if (file && env.NODE_ENV === 'production') {
    throw new Error('E2E_CODE_FILE must never be set in production: it would write sign-in codes to disk.');
  }
  if (file) return createFileCodeSender(file);
  if (env.SMTP_HOST) {
    if (!env.MAIL_FROM) throw new Error('MAIL_FROM is required when SMTP_HOST is set.');
    return createMailerCodeSender(createSmtpMailer(env));
  }
  return consoleCodeSender;
}

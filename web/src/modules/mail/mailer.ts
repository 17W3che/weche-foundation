import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import nodemailer from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Sends one plain-text email. Failures propagate so callers fail closed. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** The part of a mail transport we use; lets tests pass a fake. */
export interface MailTransport {
  sendMail(message: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
}

type Env = Record<string, string | undefined>;

/** Test double: remembers every message. */
export function createMemoryMailer(): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push({ to: message.to, subject: message.subject, text: message.text });
    },
  };
}

/** SMTP from SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD; sender name and address from MAIL_FROM. */
export function createSmtpMailer(env: Env = process.env, transport?: MailTransport): Mailer {
  const from = env.MAIL_FROM;
  if (!from) throw new Error('MAIL_FROM is required when SMTP_HOST is set.');
  const port = Number(env.SMTP_PORT ?? '587');
  const t: MailTransport =
    transport ??
    nodemailer.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } : undefined,
    });
  return {
    async send(message) {
      await t.sendMail({ from, to: message.to, subject: message.subject, text: message.text });
    },
  };
}

/** Development only: prints the message to the server console. Refuses elsewhere. */
export function createConsoleMailer(nodeEnv: () => string | undefined = () => process.env.NODE_ENV): Mailer {
  return {
    async send(message) {
      if (nodeEnv() !== 'development') {
        throw new Error('The console mailer only works in development; configure SMTP.');
      }
      console.info(`[dev only] Email to ${message.to}: ${message.subject}\n${message.text}`);
    },
  };
}

/** End-to-end tests only: appends each message to a JSON array in a file. */
export function createFileMailer(file: string): Mailer {
  return {
    async send(message) {
      let current: MailMessage[] = [];
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (Array.isArray(parsed)) current = parsed as MailMessage[];
      } catch {
        // missing or unreadable file: start again
      }
      current.push({ to: message.to, subject: message.subject, text: message.text });
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(current), { mode: 0o600 });
      renameSync(temp, file);
    },
  };
}

/**
 * Picks the mailer for this process. E2E_MAIL_FILE is impossible in production.
 * Production without SMTP_HOST throws: mail must never be dropped or logged there.
 */
export function getMailer(env: Env = process.env): Mailer {
  const production = env.NODE_ENV === 'production';
  const file = env.E2E_MAIL_FILE;
  if (file && production) {
    throw new Error('E2E_MAIL_FILE must never be set in production: it would write emails to disk.');
  }
  if (file) return createFileMailer(file);
  if (env.SMTP_HOST) return createSmtpMailer(env);
  if (production) throw new Error('SMTP_HOST is required in production: email cannot be sent without it.');
  return createConsoleMailer(() => env.NODE_ENV);
}

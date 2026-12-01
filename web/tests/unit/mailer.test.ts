import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryMailer, createSmtpMailer, getMailer } from '@/modules/mail/mailer';
import {
  emailCodeEmail,
  inviteEmail,
  membershipDecisionEmail,
  membershipQuestionEmail,
  membershipSubmittedEmail,
  resetEmail,
  resumeEmail,
} from '@/modules/mail/templates';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'weche-mail-'));
  dirs.push(d);
  return d;
};

const link = 'https://example.test/x/abc123';

describe('templates', () => {
  const all = {
    invite: inviteEmail({ inviterName: 'Amina', familyLabel: 'Mwangi family', link, validUntil: '14 December 2026' }),
    reset: resetEmail({ link }),
    resume: resumeEmail({ link }),
    question: membershipQuestionEmail({ link }),
    approved: membershipDecisionEmail({ approved: true, link }),
    declined: membershipDecisionEmail({ approved: false, link }),
    declinedWithReason: membershipDecisionEmail({ approved: false, reason: 'We could not match you to a family member.' }),
    submitted: membershipSubmittedEmail({ link }),
    code: emailCodeEmail({ code: '482913' }),
    onboardingCode: emailCodeEmail({ code: '482913', purpose: 'onboarding' }),
  };

  it('uses the agreed subjects', () => {
    expect(all.invite.subject).toBe('Amina invited you to join Weche');
    expect(all.reset.subject).toBe('Reset your Weche password');
    expect(all.resume.subject).toBe('Carry on joining Weche');
    expect(all.question.subject).toBe('The Weche committee has a question for you');
    expect(all.approved.subject).toBe('Welcome to Weche');
    expect(all.declined.subject).toBe('About your Weche membership request');
    expect(all.declinedWithReason.subject).toBe('About your Weche membership request');
    expect(all.submitted.subject).toBe('A new Weche membership request is waiting');
    expect(all.code.subject).toBe('Your Weche sign-in code');
    expect(all.onboardingCode.subject).toBe('Confirm your email for Weche');
  });

  it('contains its link or code and its stated lifetime', () => {
    expect(all.invite.text).toContain(link);
    expect(all.invite.text).toContain('14 December 2026');
    expect(all.invite.text).toContain('Mwangi family');
    expect(all.reset.text).toContain(link);
    expect(all.reset.text).toMatch(/30 minutes/);
    expect(all.resume.text).toContain(link);
    expect(all.resume.text).toMatch(/14 days/);
    expect(all.question.text).toContain(link);
    expect(all.approved.text).toContain(link);
    expect(all.declined.text).toContain(link);
    expect(all.submitted.text).toContain(`A new membership request is waiting for the committee. Open it in the committee portal: ${link}`);
    expect(all.code.text).toContain('482913');
    expect(all.code.text).toMatch(/10 minutes/);
    expect(all.onboardingCode.text).toContain('482913');
    expect(all.onboardingCode.text).toMatch(/10 minutes/);
  });

  it('a refusal carries the committee reason and needs no link (a refused applicant cannot sign in)', () => {
    expect(all.declinedWithReason.text).toContain('We could not match you to a family member.');
    expect(all.declinedWithReason.text).not.toMatch(/https?:/);
    expect(all.declinedWithReason.text).toContain('committee secretary');
  });

  it('ends with the sign-off and never puts a password in an email', () => {
    for (const m of Object.values(all)) {
      expect(m.text.trimEnd().split('\n').pop()).toBe('Weche Foundation');
      expect(m.text).not.toMatch(/password\s*(is|:|=)/i);
    }
  });
});

describe('memory mailer', () => {
  it('records what was sent', async () => {
    const m = createMemoryMailer();
    await m.send({ to: 'a@example.test', subject: 's', text: 't' });
    expect(m.sent).toEqual([{ to: 'a@example.test', subject: 's', text: 't' }]);
  });
});

describe('createSmtpMailer', () => {
  it('sends from MAIL_FROM through the transport', async () => {
    const seen: unknown[] = [];
    const m = createSmtpMailer({ SMTP_HOST: 'h', MAIL_FROM: 'Weche <no-reply@example.test>' }, { sendMail: async (x) => void seen.push(x) });
    await m.send({ to: 'a@example.test', subject: 's', text: 't' });
    expect(seen).toEqual([{ from: 'Weche <no-reply@example.test>', to: 'a@example.test', subject: 's', text: 't' }]);
  });
  it('requires MAIL_FROM', () => {
    expect(() => createSmtpMailer({ SMTP_HOST: 'h' })).toThrow(/MAIL_FROM/);
  });
});

describe('getMailer', () => {
  it('throws in production without SMTP', () => {
    expect(() => getMailer({ NODE_ENV: 'production' })).toThrow(/SMTP/);
  });
  it('throws when E2E_MAIL_FILE is set in production', () => {
    expect(() => getMailer({ NODE_ENV: 'production', E2E_MAIL_FILE: '/tmp/m.json', SMTP_HOST: 'h', MAIL_FROM: 'a@b.test' })).toThrow(/E2E_MAIL_FILE/);
  });
  it('uses SMTP when SMTP_HOST is set', () => {
    expect(() => getMailer({ NODE_ENV: 'production', SMTP_HOST: 'h' })).toThrow(/MAIL_FROM/);
    expect(getMailer({ NODE_ENV: 'production', SMTP_HOST: 'h', MAIL_FROM: 'a@b.test' })).toBeTruthy();
  });
  it('writes a JSON array to E2E_MAIL_FILE outside production', async () => {
    const file = join(tmp(), 'nested', 'mail.json');
    const m = getMailer({ NODE_ENV: 'development', E2E_MAIL_FILE: file });
    await m.send({ to: 'a@example.test', subject: 'one', text: '1' });
    await m.send({ to: 'b@example.test', subject: 'two', text: '2' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([
      { to: 'a@example.test', subject: 'one', text: '1' },
      { to: 'b@example.test', subject: 'two', text: '2' },
    ]);
  });
  it('prints to the console in development without SMTP', async () => {
    const m = getMailer({ NODE_ENV: 'development' });
    await expect(m.send({ to: 'a@example.test', subject: 's', text: 't' })).resolves.toBeUndefined();
  });
  it('console mailer refuses outside development', async () => {
    const m = getMailer({ NODE_ENV: 'test' });
    await expect(m.send({ to: 'a@example.test', subject: 's', text: 't' })).rejects.toThrow(/development/);
  });
});

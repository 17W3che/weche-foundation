import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chooseCodeSender, consoleCodeSender, createEmailCodeSender, createFileCodeSender } from '@/modules/identity/codeSender';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'weche-codes-'));
  dirs.push(d);
  return d;
};

describe('createFileCodeSender', () => {
  it('keeps the latest code per recipient in a JSON file, creating folders as needed', async () => {
    const file = join(tmp(), 'nested', 'last-code.json');
    const sender = createFileCodeSender(file);
    await sender.send('a@example.test', '111111');
    await sender.send('b@example.test', '222222');
    await sender.send('a@example.test', '333333');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'a@example.test': '333333', 'b@example.test': '222222' });
  });
});

describe('chooseCodeSender', () => {
  it('uses the console sender when E2E_CODE_FILE is not set', () => {
    expect(chooseCodeSender({ NODE_ENV: 'development' })).toBe(consoleCodeSender);
    expect(chooseCodeSender({ NODE_ENV: 'production' })).toBe(consoleCodeSender);
    expect(chooseCodeSender({ NODE_ENV: 'development', E2E_CODE_FILE: '' })).toBe(consoleCodeSender);
  });

  it('uses the file sender when E2E_CODE_FILE is set outside production', async () => {
    const file = join(tmp(), 'codes.json');
    const sender = chooseCodeSender({ NODE_ENV: 'development', E2E_CODE_FILE: file });
    await sender.send('a@example.test', '123456');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'a@example.test': '123456' });
  });

  it('throws when E2E_CODE_FILE is set in production, so it can never be enabled there', () => {
    expect(() => chooseCodeSender({ NODE_ENV: 'production', E2E_CODE_FILE: '/tmp/x.json' })).toThrow(/production/i);
  });
});

describe('createEmailCodeSender', () => {
  it('emails the code with a 10 minute expiry notice and no marketing', async () => {
    const sent: Array<{ from: string; to: string; subject: string; text: string }> = [];
    const sender = createEmailCodeSender({ sendMail: async (m) => void sent.push(m) }, 'Weche <no-reply@example.test>');
    await sender.send('a@example.test', '654321');
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('a@example.test');
    expect(sent[0].from).toBe('Weche <no-reply@example.test>');
    expect(sent[0].text).toContain('654321');
    expect(sent[0].text).toMatch(/10 minutes/);
    expect(sent[0].subject).not.toContain('654321');
  });

  it('lets a delivery failure propagate so sign-in fails closed', async () => {
    const sender = createEmailCodeSender({ sendMail: async () => { throw new Error('smtp down'); } }, 'x@example.test');
    await expect(sender.send('a@example.test', '1')).rejects.toThrow('smtp down');
  });
});

describe('chooseCodeSender with SMTP', () => {
  it('requires MAIL_FROM when SMTP_HOST is set', () => {
    expect(() => chooseCodeSender({ NODE_ENV: 'production', SMTP_HOST: 'smtp.example.test' })).toThrow(/MAIL_FROM/);
  });
  it('returns a non-console sender in production when SMTP is configured', () => {
    const s = chooseCodeSender({ NODE_ENV: 'production', SMTP_HOST: 'smtp.example.test', MAIL_FROM: 'a@example.test' });
    expect(s).not.toBe(consoleCodeSender);
  });
});

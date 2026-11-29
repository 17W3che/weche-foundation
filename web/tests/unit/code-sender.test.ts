import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chooseCodeSender, consoleCodeSender, createFileCodeSender } from '@/modules/identity/codeSender';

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

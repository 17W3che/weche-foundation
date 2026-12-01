import { describe, expect, it } from 'vitest';
import { startupChecks } from '@/modules/startupChecks';

const good = { NODE_ENV: 'production', AUTH_SECRET: 'x'.repeat(40), SMTP_HOST: 'smtp.example.test', MAIL_FROM: 'Weche <no-reply@example.test>' };

describe('startupChecks (instrumentation register)', () => {
  it('passes a complete production configuration', () => {
    expect(() => startupChecks(good)).not.toThrow();
  });

  it('refuses to start production with a missing, short or placeholder AUTH_SECRET', () => {
    expect(() => startupChecks({ ...good, AUTH_SECRET: undefined })).toThrow(/AUTH_SECRET/);
    expect(() => startupChecks({ ...good, AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
    expect(() => startupChecks({ ...good, AUTH_SECRET: `dev-only-${'x'.repeat(40)}` })).toThrow(/placeholder/);
  });

  it('refuses to start production without mail settings or with the e2e files', () => {
    expect(() => startupChecks({ ...good, SMTP_HOST: undefined })).toThrow(/SMTP_HOST/);
    expect(() => startupChecks({ ...good, MAIL_FROM: undefined })).toThrow(/MAIL_FROM/);
    expect(() => startupChecks({ ...good, E2E_MAIL_FILE: '.e2e/mail.json' })).toThrow(/E2E_MAIL_FILE/);
    expect(() => startupChecks({ ...good, E2E_CODE_FILE: '.e2e/c.json' })).toThrow(/E2E_CODE_FILE/);
  });

  it('does not get in the way of `next build`, development or the e2e server', () => {
    expect(() => startupChecks({ NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' })).not.toThrow();
    expect(() => startupChecks({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => startupChecks({ NODE_ENV: 'development', AUTH_SECRET: 'dev-only-secret-change-me-0123456789abcdef', E2E_CODE_FILE: 'a', E2E_MAIL_FILE: 'b' })).not.toThrow();
  });
});

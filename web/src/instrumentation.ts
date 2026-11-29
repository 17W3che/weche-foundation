/** Runs once when the server starts. Refuses to start if the e2e code file is enabled in production. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { chooseCodeSender } = await import('@/modules/identity/codeSender');
    chooseCodeSender(); // throws for E2E_CODE_FILE in production
  }
}

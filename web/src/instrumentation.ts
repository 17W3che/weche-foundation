/** Runs once when the server starts. Refuses to start when production is misconfigured (see modules/startupChecks). */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startupChecks } = await import('@/modules/startupChecks');
    startupChecks();
  }
}

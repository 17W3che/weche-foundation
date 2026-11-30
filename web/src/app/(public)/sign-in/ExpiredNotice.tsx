import { Alert } from '@/ui';
import { currentSessionRead } from '@/modules/identity/currentSession';

/**
 * "You were signed out" above the sign-in form. Needs both the ?expired=1 flag (set by the guard that found the
 * idle session) and a session that really did sit idle, so typing the flag by hand shows nothing.
 * Reads cookies and the search params: render inside <Suspense>.
 */
export async function ExpiredNotice({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if ((await searchParams).expired !== '1') return null;
  if ((await currentSessionRead()).status !== 'expired') return null;
  return (
    <Alert tone="info" title="You were signed out">
      For your safety we sign you out after 60 minutes without activity. Sign in again to carry on where you left off.
    </Alert>
  );
}

import { createAuthHandler } from '@/modules/identity/auth';
import { finishSignIn, revokeSession, startSignIn } from '@/modules/identity/signIn';

// Sign-in endpoints: POST /api/auth/sign-in, /api/auth/second-step, /api/auth/sign-out.
const handle = createAuthHandler({ startSignIn, finishSignIn, revokeSession });

export async function POST(request: Request, { params }: { params: Promise<{ all: string[] }> }) {
  const { all } = await params;
  return handle(request, all);
}

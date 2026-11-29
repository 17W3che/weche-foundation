import { NextResponse, type NextRequest } from 'next/server';

/**
 * Cheap first gate only: a request for a portal page with no session cookie goes to /sign-in
 * before anything renders. It cannot tell a valid cookie from a stale one, so the real check
 * (readSession, then the person's roles) is in the route-group layouts.
 * (Next 16 calls this file `proxy`; it was `middleware` before.)
 */
const SESSION_COOKIE = 'weche_session'; // keep in step with SESSION_COOKIE in modules/identity/auth.ts

export function proxy(request: NextRequest) {
  if (!request.cookies.get(SESSION_COOKIE)?.value) {
    return NextResponse.redirect(new URL('/sign-in', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/home/:path*', '/overview/:path*'],
};

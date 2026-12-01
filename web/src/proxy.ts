import { NextResponse, type NextRequest } from "next/server";
import { hostRedirect, requestHost } from "@/modules/access/hostRouting";

/**
 * Cheap first gates only. (1) On the two-host deployment, hand the other portal's pages to the other
 * site (see modules/access/hostRouting). (2) A request for a portal page with no session cookie goes
 * to /sign-in before anything renders. It cannot tell a valid cookie from a stale one, so the real
 * check (readSession, then the person's roles) is in the route-group layouts.
 * (Next 16 calls this file `proxy`; it was `middleware` before.)
 */
const SESSION_COOKIE = "weche_session"; // keep in step with SESSION_COOKIE in modules/identity/auth.ts

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const other = hostRedirect(
    {
      FAMILY_ORIGIN: process.env.FAMILY_ORIGIN,
      COMMITTEE_ORIGIN: process.env.COMMITTEE_ORIGIN,
    },
    requestHost(request.headers),
    pathname,
    search,
  );
  if (other) return NextResponse.redirect(other);

  // Join pages are matched only for the host split above: many of them work without a session.
  const portalPage = pathname !== "/" && !pathname.startsWith("/join");
  if (portalPage && !request.cookies.get(SESSION_COOKIE)?.value) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/home/:path*", "/overview/:path*", "/join", "/join/:path*"],
};

/**
 * Two hostnames, one app: the family site and the committee ("admin") site.
 * Set FAMILY_ORIGIN and COMMITTEE_ORIGIN (e.g. https://weche.afriye.co.ke and
 * https://admin.afriye.co.ke) to turn this on; with either unset (local
 * development, tests) every path works on one host as before.
 *
 * Cookies are host-only, so signing in on one site never signs you in on the
 * other. Pages are not duplicated: each host simply hands the other portal's
 * pages to the other site.
 */
export type HostEnv = { FAMILY_ORIGIN?: string; COMMITTEE_ORIGIN?: string };

function originOf(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Returns an absolute URL to redirect to, or null when the request is already on the right site. */
export function hostRedirect(
  env: HostEnv,
  host: string | null,
  pathname: string,
  search: string,
): string | null {
  const family = originOf(env.FAMILY_ORIGIN);
  const committee = originOf(env.COMMITTEE_ORIGIN);
  if (!family || !committee || !host) return null;
  const inPortal = (base: string) =>
    pathname === base || pathname.startsWith(`${base}/`);

  if (host === committee.host) {
    if (pathname === "/") return new URL("/overview", committee).toString();
    // Family pages and every join page (applicant links in emails are built on APP_URL, the family site) belong there.
    if (inPortal("/home") || inPortal("/join"))
      return new URL(pathname + search, family).toString();
  } else if (host === family.host) {
    if (inPortal("/overview"))
      return new URL(pathname + search, committee).toString();
  }
  return null;
}

/**
 * The host the visitor asked for: the first X-Forwarded-Host value when an edge proxy sets one, else Host. A proxy
 * that rewrites Host would otherwise silently turn the two-site split off.
 */
export function requestHost(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return headers.get("host");
}

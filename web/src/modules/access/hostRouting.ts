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
    if (inPortal("/home")) return new URL(pathname + search, family).toString();
  } else if (host === family.host) {
    if (inPortal("/overview"))
      return new URL(pathname + search, committee).toString();
  }
  return null;
}

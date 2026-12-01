import { describe, expect, it } from "vitest";
import { hostRedirect, requestHost } from "@/modules/access/hostRouting";

const env = {
  FAMILY_ORIGIN: "https://weche.afriye.co.ke",
  COMMITTEE_ORIGIN: "https://admin.afriye.co.ke",
};
const FAMILY = "weche.afriye.co.ke";
const ADMIN = "admin.afriye.co.ke";

describe("hostRedirect", () => {
  it("does nothing unless both origins are configured (local development)", () => {
    expect(hostRedirect({}, "localhost:3000", "/overview", "")).toBeNull();
    expect(
      hostRedirect(
        { FAMILY_ORIGIN: env.FAMILY_ORIGIN },
        FAMILY,
        "/overview",
        "",
      ),
    ).toBeNull();
    expect(
      hostRedirect(
        { FAMILY_ORIGIN: "not a url", COMMITTEE_ORIGIN: env.COMMITTEE_ORIGIN },
        ADMIN,
        "/",
        "",
      ),
    ).toBeNull();
  });

  it("sends the admin site root to the committee overview", () => {
    expect(hostRedirect(env, ADMIN, "/", "")).toBe(
      "https://admin.afriye.co.ke/overview",
    );
  });

  it("hands family pages on the admin site to the family site, keeping path and query", () => {
    expect(hostRedirect(env, ADMIN, "/home", "")).toBe(
      "https://weche.afriye.co.ke/home",
    );
    expect(hostRedirect(env, ADMIN, "/home/tree", "?a=1")).toBe(
      "https://weche.afriye.co.ke/home/tree?a=1",
    );
  });

  it("hands committee pages on the family site to the admin site", () => {
    expect(hostRedirect(env, FAMILY, "/overview", "")).toBe(
      "https://admin.afriye.co.ke/overview",
    );
    expect(hostRedirect(env, FAMILY, "/overview/x", "?b=2")).toBe(
      "https://admin.afriye.co.ke/overview/x?b=2",
    );
  });

  it("leaves each site its own pages, sign-in and look-alike paths alone", () => {
    expect(hostRedirect(env, ADMIN, "/overview", "")).toBeNull();
    expect(hostRedirect(env, ADMIN, "/sign-in", "")).toBeNull();
    expect(hostRedirect(env, FAMILY, "/", "")).toBeNull();
    expect(hostRedirect(env, FAMILY, "/home", "")).toBeNull();
    expect(hostRedirect(env, FAMILY, "/overviewx", "")).toBeNull();
    expect(hostRedirect(env, ADMIN, "/homework", "")).toBeNull();
    expect(hostRedirect(env, "other.example", "/overview", "")).toBeNull();
  });

  it("cannot be turned into an open redirect by the request path", () => {
    const url = hostRedirect(env, ADMIN, "/home", "?next=https://evil.example");
    expect(new URL(url!).host).toBe(FAMILY);
  });
});

describe("join pages and the forwarded host", () => {
  it("hands every join page on the admin site to the family site", () => {
    expect(hostRedirect(env, ADMIN, "/join", "")).toBe("https://weche.afriye.co.ke/join");
    expect(hostRedirect(env, ADMIN, "/join/abc", "")).toBe("https://weche.afriye.co.ke/join/abc");
    expect(hostRedirect(env, ADMIN, "/join/resume/tok", "?x=1")).toBe("https://weche.afriye.co.ke/join/resume/tok?x=1");
    expect(hostRedirect(env, FAMILY, "/join/welcome", "")).toBeNull();
    expect(hostRedirect(env, ADMIN, "/joinery", "")).toBeNull();
  });

  it("reads the first X-Forwarded-Host value before Host", () => {
    expect(requestHost(new Headers({ host: "127.0.0.1:3000", "x-forwarded-host": "admin.afriye.co.ke, proxy.internal" }))).toBe(ADMIN);
    expect(requestHost(new Headers({ host: FAMILY }))).toBe(FAMILY);
    expect(requestHost(new Headers({ host: FAMILY, "x-forwarded-host": "  " }))).toBe(FAMILY);
    expect(requestHost(new Headers())).toBeNull();
  });
});

describe("proxy", () => {
  it("uses the forwarded host, so a rewritten Host does not turn the two-site split off", async () => {
    const saved = { f: process.env.FAMILY_ORIGIN, c: process.env.COMMITTEE_ORIGIN };
    process.env.FAMILY_ORIGIN = env.FAMILY_ORIGIN;
    process.env.COMMITTEE_ORIGIN = env.COMMITTEE_ORIGIN;
    try {
      const { proxy } = await import("@/proxy");
      const { NextRequest } = await import("next/server");
      const res = proxy(new NextRequest("http://127.0.0.1:3000/join/abc", { headers: { host: "127.0.0.1:3000", "x-forwarded-host": ADMIN } }));
      expect(res.headers.get("location")).toBe("https://weche.afriye.co.ke/join/abc");
      // A public join page needs no session cookie on the family site.
      const own = proxy(new NextRequest("https://weche.afriye.co.ke/join/abc", { headers: { host: FAMILY } }));
      expect(own.headers.get("location")).toBeNull();
    } finally {
      process.env.FAMILY_ORIGIN = saved.f;
      process.env.COMMITTEE_ORIGIN = saved.c;
    }
  });
});

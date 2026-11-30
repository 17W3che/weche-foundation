import { describe, expect, it } from "vitest";
import { hostRedirect } from "@/modules/access/hostRouting";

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

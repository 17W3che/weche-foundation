# Sprint 1 notes (foundations)

Status: complete. Exit check: `web/tests/e2e/exit-check.spec.ts` (a test user signs in with a second step; the sign-in is in the audit log with a request id; the database refuses to change or delete it).

## 1. Running it locally

Docker was not available while building, so a local Postgres 16 or newer was used (Postgres.app 18 here). The app lives in `web/`.

```sh
createdb weche_dev
createdb weche_test
cd web
npm install
export DATABASE_URL=postgres://localhost:5432/weche_dev
export TEST_DATABASE_URL=postgres://localhost:5432/weche_test
npm run db:migrate      # applies src/db/migrations
npm run db:seed         # three development accounts (refuses NODE_ENV=production)
npm run dev             # http://localhost:3000
npm test                # unit and component tests
npm run test:integration  # database tests, in throwaway schemas of weche_test
npm run test:e2e        # Playwright against `next dev` on port 3107 and weche_dev
```

Other settings: `AUTH_SECRET` (at least 32 characters; the e2e config uses a dev placeholder, which must never be used in production) and `APP_URL`. See `web/.env.example`. The e2e tests only touch `weche_dev` (or `weche_e2e` in CI) and read the one-time code from `.e2e/last-code.json` (`E2E_CODE_FILE`), a code sender that is refused in production. `npm run db:up` is for Docker users only.

## 2. Seeded users

| Email | Roles |
|---|---|
| `member@example.test` | member |
| `committee@example.test` | committee |
| `both@example.test` | member and committee |

All share one password, the constant `SEED_PASSWORD` in `web/src/db/seed.ts` (mirrored as `PASSWORD` in `web/tests/e2e/helpers/auth.ts`). It is for local development and tests only. Never seed it anywhere real.

## 3. Pinned versions (exact, in `web/package.json`)

Next 16.4.6, React and React DOM 19.3.0, TypeScript 5.9.3, Tailwind CSS 4.3.3 (with `@tailwindcss/turbopack` 4.3.3), Drizzle ORM 0.45.4, drizzle-kit 0.31.11, postgres (postgres.js) 4.1.1, Vitest 5.1.2, vitest-axe 0.1.0, Testing Library (react 16.3.3, dom 10.4.2, user-event 14.6.13), jsdom 31.0.1, Playwright 1.65.1, @axe-core/playwright 4.14.1, tsx 4.23.15, ESLint 9.39.5 with eslint-config-next 16.4.6. Node 22 or newer (CI uses 22; local was newer).

## 4. Decisions made during the sprint

- **better-auth was evaluated and not adopted.** Sign-in uses scrypt password hashing plus our own `second_step_challenge`, `auth_session` and `auth_attempt` tables. Reasons: its writes cannot join our database transaction (so sign-in and its audit row could not commit together); it stores one-time codes in plain text by default; it would duplicate our lockout counters; its table model clashes with ours.
- **Drizzle migrations are hand-edited** to strip `"public".` so they run inside the schema-isolated integration tests. Regenerating a migration needs the same edit.
- **Integration tests are schema-isolated**: each run creates and drops its own schema in `weche_test`.
- **Everyone lands on `/home` (Family)**. People with the committee role see an "Open committee portal" link there. (The plan had committee-only accounts landing on `/overview`.)
- **`/reset` is placeholder text** (contact the foundation secretary) because the reset backend is not built.
- **Overline text is 12px**, as MASTER.md specifies, although MASTER.md also says minimum text is 13px. This is a design-system contradiction to resolve (one token and one test).
- **`challengeId` is kept in `sessionStorage`** between the two steps (it is a single-use, short-lived handle, not a session).
- **`proxy.ts` is used instead of `middleware.ts`** (Next 16 naming). It needs a matcher entry per new route and duplicates the cookie-name constant.
- Locks: wrong passwords and wrong codes count together toward five consecutive failures; five lock the account for 15 minutes. The failure that causes the lock answers with the lock time.
- **Sessions: 60 minutes absolute; Committee portal requires sign-in within the last 30 minutes (per build-plan section 7).** Implemented as `SESSION_TTL_MS` (60 minutes from sign-in) and `COMMITTEE_SESSION_MAX_MS` (30 minutes, `modules/identity/sessionAge.ts`), checked by `PortalGate` for the committee portal; an older session is sent to `/sign-in` (which shows the form to a Committee member in that state, so they can sign in again). An absolute 60-minute limit will annoy older users: a sliding idle timeout with renewal is a follow-up and a product decision.
- Sign-out is audited as `auth.signed_out` (only when a live session was actually revoked).
- Database constraints (migration 0004): `account.status` is `active` or `disabled`; one `role_grant` per account and role; `second_step_challenge.attempts >= 0`.

## 5. Security notes for production

- The app database role must not own the tables and must not hold TRIGGER or DDL privileges. Run migrations under a separate owner role. `REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM <app role>` (and consider the same for `auth_attempt`, which has no append-only trigger). The triggers on `audit_log` are a second line, not the first.
- `APP_URL` must be set in production behind a proxy (the Origin check depends on it).
- `AUTH_SECRET` is required, at least 32 characters, and must not be the dev placeholder.
- **Production sign-in cannot complete until a real CodeSender (SMS/email provider) is wired: the app fails closed.** Today the password step ends in a 500 in production because no sender exists.
- **Product decision needed:** five wrong passwords on a real account reveal "locked" and lock the owner out for 15 minutes. That lets anyone confirm an account exists and lock its owner out. Accepted for sprint 1; decide the policy before real members use it.

## 6. Follow-ups

**Closed in Sprint 2 (Task 1)**
- Per-page guard: `requireViewer(portal)` (src/modules/identity/viewer.ts) now runs in `PortalGate` and in every portal page. It sends signed-out people to `/sign-in`, people without the portal to `/403` and people whose membership is not approved to `/join`. New pages and data loaders must call it too.

**Security and auth**
- Per-IP and per-email rate limiting (the row lock is held during scrypt, so this is the real fix).
- Trusted devices (30 days), recovery codes, authenticator app.
- Real SMS and email `CodeSender` (providers still to choose; Africa's Talking proposed for SMS). The console and file senders are stand-ins.
- Password reset flow.
- Escalating lock length (about 480 code guesses a day are possible with a known password).
- Session pruning, and a sliding idle timeout with renewal (replacing the absolute 60 minutes; a product decision).
- Cookie prefix `__Host-` in production.
- Measure scrypt plus lock-replay p99 against the 300 ms padding floor, and send codes outside the padded window (queue).
- Keep one source of lock-message wording when a second client appears.
- Case-insensitive email uniqueness.
- `forbidden()` and a real HTTP 403 (`/403` and guarded redirects answer 200 today; needs `authInterrupts`).
- CSRF tokens for later non-JSON forms (JSON-only plus Origin check covers sign-in today).

**Quality (deferred minor items from reviews)**
- Task 1: AGENTS.md and README.md are create-next-app boilerplate; `next.config.ts` has experimental `cacheComponents`/`partialPrefetching`; CI Node 22 vs local newer; CI runs twice on PR branches.
- Task 2: `@theme inline` self-referencing spacing/radius is fragile; ambiguous aliases (`bg-primary` paints text colour, `--color-danger` is the action colour); no chart aliases; `--family-*` tokens not mapped in `@theme inline`; placeholder H1 uses Fraunces though MASTER says Inter.
- Task 3: Modal has no visible close control or `aria-describedby`; `disabled:opacity-50` contrast; Modal captures opener during render (use `useLayoutEffect`), two simultaneous modals fight focus, Escape not gated on `defaultPrevented`, no `inert` on siblings, StrictMode untested.
- Task 4: hand-edited 0000 migration risk undocumented in code; some UPDATE/DELETE tests depend on an earlier test's row; `TEST_DATABASE_URL` not guarded against `weche_dev`; `afterAll` should use `t?.cleanup()`; db Proxy traps only `get`.
- Task 5: `api_key`/`apiKey` not covered by the audit denylist (only `apikey`); consecutive-capital camelCase (`OTPCode`) not split; scan is key-only by design.
- Task 6: unknown runtime role strings throw TypeError (fails closed as 500, not 403; use `Object.hasOwn`); unknown-role tests are type-level only. Callers must filter by account status and load roles only from the database.
- Task 7: `now` is taken before the row lock; O(n) attempt replay; `FOR UPDATE` could be `FOR NO KEY UPDATE`; READ COMMITTED assumption undocumented; test gaps (success during lock then expiry, tiebreak).
- Task 8: locked-then-disabled account still answers "locked"; seed only refuses `NODE_ENV=production`; audit hygiene scan covers only the quoted code form; client `x-request-id` is stored as given (shape-checked); no tests for `Origin: null`, look-alike origins, sign-out 415/403; password timing guard (<20ms) is flaky-ish.
- Task 9: sign-in flash for signed-in users; playwright.config hard-codes the dev `AUTH_SECRET`; AppShell active item passed statically.
- CI: the e2e job (database `weche_e2e`) has not been run on GitHub yet.

## 7. Plan drift that needs your acceptance

1. **The second step is hand-built**, although build-plan section 14 said not to hand-build auth. better-auth could not join our transaction, stores OTPs in plain text by default and duplicated lockout. A security review of the sign-in code is recommended before launch (build-plan section 7).
2. **Not implemented in Sprint 1** (planned in Global Constraints / section 7, now follow-ups): recovery codes, 30-day trusted devices and rate limits.
3. **Additions beyond the plan:** the `auth.second_step.issued` and `auth.signed_out` audit actions; the `auth_attempt`, `second_step_challenge` and `auth_session` tables; `PortalGate` and `PortalScope`.

## 8. What sprint 2 needs next

Families, households, people and relationships (schema and API), loading the 15 families, the whole-tree view, and invitations (an invited person reaches the account step). Also: choose the SMS and email providers by the end of sprint 2, decide the lock-out policy above, and do the "must before sprint 2 data" item first.

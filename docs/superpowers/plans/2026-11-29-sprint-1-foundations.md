# Sprint 1 Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deployable web app where a seeded test user signs in with a password and a second-step code, lands in the correct portal (Family or Committee), and every sensitive action writes an audit entry.

**Architecture:** One Next.js (App Router, TypeScript strict) app in `web/`, a modular monolith with one folder per module under `web/src/modules/` (`identity`, `audit`, `access`). PostgreSQL via Drizzle ORM; the audit log is append-only, enforced by a database trigger and written in the same transaction as the action. Design tokens are CSS custom properties with two modes (`data-portal="family"` and `data-portal="committee"`), taken from `design-system/weche-platform/MASTER.md`.

**Tech Stack:** Node 26, npm, Next.js, React, TypeScript (strict), Tailwind CSS (reads the token variables), PostgreSQL 16, Drizzle ORM, Vitest, vitest-axe, Playwright, GitHub Actions. Sign-in is built on the `better-auth` library with its two-factor plugin (do not hand-build two-step sign-in). Pin exact versions at install time and record them in the lockfile.

**Spec:** `docs/build-plan.md` (sections 13 and 14, sprint 1 row; section 7 security) and `design-system/weche-platform/MASTER.md`. Figma file `SzCUaEyUU3ZWuH9K1M3eIe`, pages 02 Components, 04 Family portal screens ("Sign in and access"), 05 Committee portal screens, 06 Handoff.

## Global Constraints

- Sprint 1 exit check: "Test user signs in with a second step; actions write audit entries."
- Two portals, one system: Family mode (green `#1D4A35`, sidebar `#0F271C`) and Committee mode (navy `#1E3A5F`, sidebar `#0F1E33`). Switch by mode, never by copied screens.
- Fonts: Fraunces (headings and numbers), Inter (UI). Minimum text size 13px; body 15px or larger.
- Targets at least 44 by 44px; visible focus ring 2px `color/border/focus`, 2px offset; colour never carries meaning alone.
- All text pairs meet 4.5:1 and borders/focus meet 3:1 in both portals.
- Sign-in rules: second-step codes valid 10 minutes; 5 failed attempts then a 15 minute lock; recovery codes; 30-day trusted devices.
- Money and audit tables are append-only. No update or delete, ever.
- Currency KES and USD (not used in sprint 1, do not hard-code a single currency in shared types).
- Plain language in every user-facing message; older users are a primary audience.
- No personal data in logs. Secrets only from environment variables, never committed.

## Review Focus

- A user with both roles signs in: lands in Family portal and sees "Open committee portal"; a user with only the Family role requesting `/committee` gets the 403 page, not a redirect loop.
- Wrong second-step code five times: account locks for 15 minutes; the sixth attempt with the correct code during the lock is still refused with a plain message that says when to try again.
- Expired code (older than 10 minutes) is refused; a used code cannot be reused.
- Audit write fails (database error): the surrounding action rolls back, no half-done change.
- Someone tries `UPDATE` or `DELETE` on `audit_log` directly in SQL: the database rejects it.
- Sign-in with an unknown email takes the same time and shows the same message as a wrong password (no account discovery).

---

## File Structure

```
web/
  package.json, tsconfig.json, next.config.ts, drizzle.config.ts, vitest.config.ts, playwright.config.ts
  .env.example
  docker-compose.yml                 # local Postgres only
  src/
    styles/tokens.css                # design tokens, two portal modes
    styles/globals.css               # fonts, base, focus ring
    ui/                              # component library (one file per component)
      Button.tsx Input.tsx Alert.tsx Badge.tsx Card.tsx Modal.tsx
      AppShell.tsx                   # sidebar + topbar, portal aware
      index.ts
    db/
      client.ts                      # drizzle client
      schema/identity.ts schema/audit.ts
      migrations/                    # generated + hand-written trigger SQL
    modules/
      audit/audit.ts                 # writeAudit
      access/roles.ts                # roles, can()
      identity/auth.ts               # better-auth config
      identity/lockout.ts            # attempt counting and lock
      identity/portal.ts             # which portal a session may open
    app/
      (public)/sign-in/page.tsx, sign-in/code/page.tsx, reset/page.tsx
      (family)/layout.tsx, (family)/home/page.tsx
      (committee)/layout.tsx, (committee)/overview/page.tsx
      403/page.tsx
      api/auth/[...all]/route.ts
  tests/unit/ tests/integration/ tests/e2e/
  scripts/seed.ts                    # test users
.github/workflows/ci.yml
```

---

### Task 1: Repository, tooling and CI

**Files:**
- Create: `web/` (Next.js app via `create-next-app` with TypeScript, Tailwind, ESLint, App Router, `src/` dir, no Turbopack flags needed), `web/vitest.config.ts`, `web/docker-compose.yml`, `web/.env.example`, `.github/workflows/ci.yml`, `.gitignore`
- Test: `web/tests/unit/smoke.test.ts`

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `lint`, `typecheck` (`tsc --noEmit`), `test` (Vitest), `test:e2e` (Playwright), `db:up` (docker compose up -d), `db:migrate`, `db:seed`. Env vars `DATABASE_URL`, `AUTH_SECRET`, `APP_URL`.

- [ ] **Step 1: `git init` at the project root; add `.gitignore` (node_modules, .next, .env, .env.local, test-results); commit the existing `docs/` and `design-system/` as the first commit**
- [ ] **Step 2: Write the failing test** `smoke.test.ts`: `expect(1 + 1).toBe(2)` and `expect(process.env.NODE_ENV).toBe('test')`
- [ ] **Step 3: Run `npm test` in `web/`**. Expected: FAIL (no runner configured)
- [ ] **Step 4: Scaffold the app, enable `"strict": true`, add Vitest with the jsdom environment, and add the scripts listed in Interfaces. `docker-compose.yml` runs `postgres:16` on port 5432 with a named volume.**
- [ ] **Step 5: Write `ci.yml`**: on push and pull request, a Postgres 16 service, steps `npm ci`, `lint`, `typecheck`, `test`, `build`. Run `npm test`, `npm run lint`, `npm run typecheck`. Expected: all PASS
- [ ] **Step 6: Commit** `chore: scaffold web app, tooling and CI`

### Task 2: Design tokens and the two portal modes

**Files:**
- Create: `web/src/styles/tokens.css`, `web/src/styles/globals.css`, `web/src/styles/contrast.ts`
- Modify: `web/src/app/layout.tsx` (load Fraunces and Inter with `next/font`, import globals, set `data-portal` from a prop defaulting to `family`), Tailwind config (map `colors`, `spacing`, `borderRadius` to the CSS variables)
- Test: `web/tests/unit/tokens.test.ts`

**Interfaces:**
- Produces: CSS variables named as `--color-<role>` with dashes (for example `--color-bg-canvas`, `--color-action-primary`, `--color-border-focus`), `--spacing-{2xs..4xl}`, `--radius-{sm..full}`, all defined under `:root[data-portal='family']` and `:root[data-portal='committee']` using the values in MASTER.md "Colour roles". `contrast.ts` exports `contrastRatio(fg: string, bg: string): number` and `readTokens(portal: 'family' | 'committee'): Record<string, string>` (parses `tokens.css`).

- [ ] **Step 1: Write failing tests** in `tokens.test.ts`:
  - `contrastRatio('#FFFFFF', '#000000')` equals 21 within 0.01
  - for each portal, `text/primary` on `bg/canvas`, `text/secondary` on `bg/surface`, `text/tertiary` on `bg/surface`, `text/on-brand` on `bg/brand`, `text/sidebar` on `bg/sidebar` are each >= 4.5
  - for each portal, `border/input` on `bg/surface` and `border/focus` on `bg/surface` are each >= 3
  - `action/primary` differs between portals (`#1D4A35` family, `#1E3A5F` committee)
- [ ] **Step 2: Run** `npm test -- tokens`. Expected: FAIL (module not found)
- [ ] **Step 3: Implement `tokens.css` with every row of MASTER.md's colour, spacing, radius and type tables, and `contrast.ts` per the signatures** (WCAG relative luminance formula)
- [ ] **Step 4: Add the focus ring rule to `globals.css`**: `:focus-visible { outline: 2px solid var(--color-border-focus); outline-offset: 2px }`; and respect `prefers-reduced-motion`
- [ ] **Step 5: Run** `npm test -- tokens`. Expected: PASS
- [ ] **Step 6: Commit** `feat: design tokens with family and committee modes`

### Task 3: Core components (sign-in set)

**Files:**
- Create: `web/src/ui/{Button,Input,Alert,Badge,Card,Modal}.tsx`, `web/src/ui/index.ts`
- Test: `web/tests/unit/ui.test.tsx` (add `vitest-axe` and `@testing-library/react`, `@testing-library/user-event`)

**Interfaces:**
- Produces:
  - `Button({ variant: 'primary'|'secondary'|'ghost'|'danger', size?: 'm'|'s', loading?: boolean, disabled?: boolean, ...buttonProps })`; min height 44px for `m`
  - `Input({ label: string, hint?: string, error?: string, type?: string, ...inputProps })` renders a visible `<label>`, links hint and error with `aria-describedby`, sets `aria-invalid` when `error` is set
  - `Alert({ tone: 'success'|'danger'|'warning'|'info', title?: string, children })` with `role="alert"` for danger and `role="status"` otherwise, and an icon plus text (not colour alone)
  - `Badge({ tone, children })`, `Card({ children })`
  - `Modal({ open, title, onClose, children })` traps focus, closes on Escape, returns focus to the opener, `aria-modal="true"`

- [ ] **Step 1: Write failing tests**:
  - `Button` with `loading` sets `aria-busy="true"` and ignores clicks; `disabled` is not focusable
  - `Input` without a label fails typing (label required); with `error` exposes the message via `aria-describedby` and `aria-invalid="true"`
  - `Alert` danger has `role="alert"`; info has `role="status"`
  - `Modal`: Tab cycles inside; Escape calls `onClose`; focus returns to the trigger
  - every component passes `axe` with no violations
- [ ] **Step 2: Run** `npm test -- ui`. Expected: FAIL
- [ ] **Step 3: Implement the components** per the signatures, styled only with token variables (no raw hex). Use a `<dialog>` or a small focus-trap helper for `Modal`
- [ ] **Step 4: Run** `npm test -- ui`. Expected: PASS
- [ ] **Step 5: Commit** `feat: core components with accessibility tests`

### Task 4: Database, identity schema and append-only audit table

**Files:**
- Create: `web/src/db/client.ts`, `web/src/db/schema/identity.ts`, `web/src/db/schema/audit.ts`, `web/drizzle.config.ts`, a hand-written migration `web/src/db/migrations/0001_audit_append_only.sql`, `web/tests/integration/setup.ts` (creates a throwaway schema per test file and runs migrations)
- Test: `web/tests/integration/audit-table.test.ts`

**Interfaces:**
- Produces tables:
  - `account(id uuid pk, email text unique not null, phone text, password_hash text, status text not null default 'active', created_at timestamptz)`
  - `role_grant(id uuid pk, account_id uuid fk, role text not null, created_at timestamptz)`; `role` is one of `member`, `family_representative`, `committee`, `treasurer`, `secretary`, `legal`, `admin`
  - `audit_log(id bigserial pk, at timestamptz default now(), actor_account_id uuid null, action text not null, subject_type text, subject_id text, detail jsonb not null default '{}', request_id text)`
  - trigger `audit_log_no_change` raising an exception on `UPDATE` or `DELETE`, plus `TRUNCATE` blocked
  - Exports `db` (Drizzle client) and `withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>` from `client.ts`

- [ ] **Step 1: Write failing tests**: inserting an `audit_log` row succeeds; raw SQL `UPDATE audit_log SET action='x'` throws a message containing `append-only`; `DELETE` throws the same; `TRUNCATE` throws
- [ ] **Step 2: Run** `npm run db:up && npm run test:integration -- audit-table`. Expected: FAIL (tables missing)
- [ ] **Step 3: Define the schemas in Drizzle, generate the migration, then add the trigger SQL migration by hand.** Add `test:integration` to the scripts (Vitest project using `tests/integration`)
- [ ] **Step 4: Run** `npm run db:migrate && npm run test:integration -- audit-table`. Expected: PASS
- [ ] **Step 5: Commit** `feat: identity and append-only audit tables`

### Task 5: Audit service

**Files:**
- Create: `web/src/modules/audit/audit.ts`
- Test: `web/tests/integration/audit-service.test.ts`

**Interfaces:**
- Consumes: `withTransaction`, `Tx`, `audit_log` (Task 4)
- Produces: `writeAudit(tx: Tx, entry: { actorAccountId: string | null; action: string; subjectType?: string; subjectId?: string; detail?: Record<string, unknown>; requestId?: string }): Promise<void>`. Action names are dotted lowercase strings, for example `auth.sign_in.succeeded`, `auth.sign_in.failed`, `auth.second_step.failed`, `auth.locked`, `auth.password_reset.requested`

- [ ] **Step 1: Write failing tests**:
  - `writeAudit` inside `withTransaction` persists one row with the given fields
  - if the callback throws after `writeAudit`, no audit row exists (rolled back with the action)
  - `detail` containing a key named `password`, `code` or `token` is rejected with an error (no secrets in audit)
- [ ] **Step 2: Run** `npm run test:integration -- audit-service`. Expected: FAIL
- [ ] **Step 3: Implement `writeAudit`**; reject forbidden detail keys case-insensitively, recursively
- [ ] **Step 4: Run again.** Expected: PASS
- [ ] **Step 5: Commit** `feat: audit service written in the action's transaction`

### Task 6: Roles and portal access

**Files:**
- Create: `web/src/modules/access/roles.ts`, `web/src/modules/identity/portal.ts`
- Test: `web/tests/unit/access.test.ts`

**Interfaces:**
- Produces:
  - `type Role = 'member' | 'family_representative' | 'committee' | 'treasurer' | 'secretary' | 'legal' | 'admin'`
  - `portalsFor(roles: Role[]): Array<'family' | 'committee'>` (committee, treasurer, secretary, legal, admin may open `committee`; every account with any role may open `family`; empty roles gives `[]`)
  - `defaultPortal(roles: Role[]): 'family' | 'committee' | null` (always `family` when allowed, per MASTER.md: a person with both roles starts in Family)
  - `canOpen(roles: Role[], portal: 'family' | 'committee'): boolean`

- [ ] **Step 1: Write failing tests** covering each row above, including `canOpen(['member'], 'committee') === false` and `defaultPortal(['member','committee']) === 'family'`
- [ ] **Step 2: Run** `npm test -- access`. Expected: FAIL
- [ ] **Step 3: Implement** with a single role-to-portal map
- [ ] **Step 4: Run.** Expected: PASS
- [ ] **Step 5: Commit** `feat: roles and portal access rules`

### Task 7: Lockout and second-step rules

**Files:**
- Create: `web/src/modules/identity/lockout.ts`, `web/src/db/schema/attempts.ts` (table `auth_attempt(id, account_id, kind 'password'|'second_step', succeeded bool, at timestamptz)`) with a migration
- Test: `web/tests/integration/lockout.test.ts`

**Interfaces:**
- Consumes: `withTransaction`, `writeAudit`
- Produces:
  - `recordAttempt(tx: Tx, accountId: string, kind: 'password' | 'second_step', succeeded: boolean, now?: Date): Promise<void>`
  - `lockStatus(tx: Tx, accountId: string, now?: Date): Promise<{ locked: false } | { locked: true; until: Date }>`; locked when 5 consecutive failures (any kind) occurred with no success after them, until 15 minutes after the fifth failure
  - `isCodeValid(issuedAt: Date, now: Date): boolean` true up to 10 minutes after issue

- [ ] **Step 1: Write failing tests** with an injected `now`: 4 failures not locked; 5 failures locked until +15 minutes; a correct attempt during the lock is still reported locked; after the lock window passes, `locked: false`; a success resets the count; `isCodeValid` true at 9:59, false at 10:01. `recordAttempt` of the fifth failure writes an `auth.locked` audit row
- [ ] **Step 2: Run** `npm run test:integration -- lockout`. Expected: FAIL
- [ ] **Step 3: Implement** per the signatures
- [ ] **Step 4: Run.** Expected: PASS
- [ ] **Step 5: Commit** `feat: lockout and code expiry rules`

### Task 8: Sign-in with a second step

**Files:**
- Create: `web/src/modules/identity/auth.ts` (better-auth config with email and password, two-factor plugin using one-time codes sent by SMS or email, trusted devices for 30 days, recovery codes, Drizzle adapter), `web/src/app/api/auth/[...all]/route.ts`, `web/src/modules/identity/signIn.ts`, `web/scripts/seed.ts`
- Test: `web/tests/integration/sign-in.test.ts`

**Interfaces:**
- Consumes: `writeAudit`, `lockStatus`, `recordAttempt`, `isCodeValid`, `portalsFor`
- Produces:
  - `startSignIn(input: { email: string; password: string }): Promise<{ status: 'second_step'; challengeId: string } | { status: 'failed' } | { status: 'locked'; until: Date }>`; unknown email and wrong password both return `failed` after the same fixed minimum delay (hash a dummy password for unknown emails)
  - `finishSignIn(input: { challengeId: string; code: string }): Promise<{ status: 'ok'; portal: 'family' | 'committee' } | { status: 'failed' } | { status: 'locked'; until: Date } | { status: 'expired' }>`
  - Seed creates: `member@example.test` (role member), `committee@example.test` (role committee), `both@example.test` (roles member and committee). Test codes are captured by a `CodeSender` interface (`send(to: string, code: string): Promise<void>`) with an in-memory fake used in tests and a console sender in development

- [ ] **Step 1: Write failing tests** covering the Review Focus items for sign-in: correct password then correct code returns `ok` with the right portal for each seeded user (both gives `family`); wrong code 5 times locks; correct code during lock is `locked`; a code issued 11 minutes earlier is `expired`; a used code fails the second time; unknown email and wrong password return identical results; every outcome writes the matching audit action (`auth.sign_in.succeeded`, `auth.sign_in.failed`, `auth.second_step.failed`, `auth.locked`); the audit rows never contain the password or code
- [ ] **Step 2: Run** `npm run test:integration -- sign-in`. Expected: FAIL
- [ ] **Step 3: Implement** `startSignIn` and `finishSignIn` over better-auth's primitives where it provides them; keep lockout and audit calls in the same transaction as the credential check. Add the `db:seed` script
- [ ] **Step 4: Run.** Expected: PASS
- [ ] **Step 5: Commit** `feat: password sign-in with second step, lockout and audit`

### Task 9: Portal shell and sign-in screens

**Files:**
- Create: `web/src/ui/AppShell.tsx`, `web/src/app/(public)/sign-in/page.tsx`, `web/src/app/(public)/sign-in/code/page.tsx`, `web/src/app/(public)/reset/page.tsx`, `web/src/app/(family)/layout.tsx`, `web/src/app/(family)/home/page.tsx`, `web/src/app/(committee)/layout.tsx`, `web/src/app/(committee)/overview/page.tsx`, `web/src/app/403/page.tsx`, `web/src/middleware.ts`
- Test: `web/tests/unit/shell.test.tsx`, `web/tests/e2e/sign-in.spec.ts`

**Interfaces:**
- Consumes: `startSignIn`, `finishSignIn`, `canOpen`, `portalsFor`, UI components
- Produces: `AppShell({ portal: 'family'|'committee'; active: string; children; canOpenOtherPortal: boolean })` rendering the sidebar (Family green or Committee navy), top bar, and an "Open committee portal" link only when `canOpenOtherPortal` and `portal === 'family'`. Middleware sends signed-out users to `/sign-in`, and users without the portal's role to `/403`. Screens follow Figma page 04 "Sign in and access" in plain language with the 5 and 15 minute messages from the designs

- [ ] **Step 1: Write failing tests**: unit: `AppShell` family with `canOpenOtherPortal` shows the link and passes `axe`; committee mode sets `data-portal="committee"`; e2e (Playwright, seeded DB): member signs in, enters the code, lands on `/home`; visiting `/overview` shows the 403 page; `both` user sees "Open committee portal"; committee user lands on `/overview`; five wrong codes show the lock message with a time; keyboard-only sign-in works (Tab order, Enter submits)
- [ ] **Step 2: Run** `npm test -- shell` then `npm run test:e2e`. Expected: FAIL
- [ ] **Step 3: Build the shell, screens and middleware.** Error and lock messages are in plain words ("Too many tries. You can try again at 14:20."), never code
- [ ] **Step 4: Run both.** Expected: PASS
- [ ] **Step 5: Commit** `feat: portal shell and sign-in screens`

### Task 10: Sprint exit check and hand-over notes

**Files:**
- Create: `web/tests/e2e/exit-check.spec.ts`, `docs/engineering/sprint-1-notes.md`
- Modify: `docs/build-plan.md` (tick sprint 1 and record the pinned versions and any decisions made)

**Interfaces:**
- Consumes: everything above

- [ ] **Step 1: Write the exit-check test**: sign in as `both@example.test` with a second step, then query `audit_log` and assert the sequence `auth.sign_in.succeeded` for that account exists with a `request_id`, and that a direct `DELETE` on `audit_log` is rejected
- [ ] **Step 2: Run** `npm run test:e2e -- exit-check`. Expected: PASS (if it fails, fix the gap in the owning task, not here)
- [ ] **Step 3: Run the whole suite and a production build**: `npm run lint && npm run typecheck && npm test && npm run test:integration && npm run test:e2e && npm run build`. Expected: all PASS
- [ ] **Step 4: Write `sprint-1-notes.md`**: how to run locally (`db:up`, `db:migrate`, `db:seed`, `dev`), seeded users, pinned versions, decisions made (better-auth, Drizzle), and what sprint 2 needs next (families, people, tree)
- [ ] **Step 5: Commit** `docs: sprint 1 exit check and notes`

---

## Self-Review

- **Spec coverage:** project, CI, environments (Task 1; hosting environments are set up by the team once the host is chosen, noted in the sprint notes); tokens and core components (2, 3); sign-in with two-step (7, 8, 9); roles (6); audit log skeleton (4, 5); exit check (10). The remaining sprint 1 line "environments" is local plus CI only until the hosting choice (Option A or B) is confirmed.
- **Not in this plan:** families, people, tree, invitations (sprint 2); SMS and email providers (a console sender and an in-memory fake stand in until the provider is chosen).
- **Type consistency:** `Tx`, `withTransaction`, `writeAudit`, `Role`, `portalsFor`, `canOpen` and `defaultPortal` are named identically wherever they are consumed.

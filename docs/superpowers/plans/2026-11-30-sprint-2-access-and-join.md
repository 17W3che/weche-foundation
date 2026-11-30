# Sprint 2: Sign-in and access, Join and onboarding. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the Figma sections "Sign in and access" and "Join and onboarding" in code: password reset, session rules, families and people, invitations, the seven onboarding steps with all their states, and the committee's membership requests, so an invited person can join the David family and be approved by two committee members.

**Architecture:** Same modular monolith (`web/`). New modules `people` (families, households, persons, relationships), `invitations`, `onboarding` (membership requests, decisions, messages, preferences), plus a `mail` module that generalises the sign-in code sender. Pages are server components behind the route-group guards plus a new per-page `requireViewer` check. Everything that changes state writes an audit entry in the same transaction (existing `writeAudit`).

**Tech Stack:** unchanged (Next 16 App Router, TypeScript strict, Drizzle + postgres.js, Tailwind tokens, Vitest, Playwright). Email through the existing SMTP transport (Resend on `mail.afriye.co.ke`).

**Spec:** `docs/design-specs/sign-in-and-access.md` and `docs/design-specs/join-and-onboarding.md` (text of every Figma screen; fetch screenshots with `get_screenshot`, file `SzCUaEyUU3ZWuH9K1M3eIe`, page "04 Family portal screens", node ids in the spec headings). Also `design-system/weche-platform/MASTER.md` and `docs/build-plan.md` (sprints 2 and 3). Where this plan and the Figma text disagree, the rulings below win.

## Global Constraints

- Existing rules stand: pinned exact versions; TypeScript strict; tokens only (no raw hex, no Tailwind `max-w-md`-style size utilities that collide with spacing tokens); 44px minimum targets; visible focus rings; WCAG 2.2 AA with axe in jsdom and real-browser axe in e2e.
- Every state change writes `writeAudit` in the same transaction; `detail` never contains passwords, tokens, codes or email bodies.
- Tokens and secrets in the database are stored hashed (SHA-256 of ≥32 random bytes) and are single use.
- Privacy (MASTER.md): the "find yourself" list shows name, relation text and household number only. Never dates of birth, phones, addresses.
- Copy: plain words, taken from the design specs. No "it's not X, it's Y" phrasing.
- Rulings (decided here, listed in the final report): 
  1. **Email only.** Figma shows SMS, phone numbers and an authenticator app. Codes and notices go by email (user decision). Onboarding step 2 becomes "Check your email" (confirm the address with a code). Authenticator app and recovery-code screens are **not built** (future).
  2. **Choose portal screen is not built**: everyone lands on Home (Sprint 1 ruling stands).
  3. **Two committee members must agree** to approve a membership (Figma text). The family representative confirmation step is **not** built; "Confirmed by: Margaret family representative" on the marriage screen shows the committee until representatives exist (Sprint 4).
  4. **Idle sign-out after 60 minutes** (sliding), absolute cap 12 hours; Committee portal needs a sign-in within the last 30 minutes as today. "Keep me signed in" ticked extends the idle limit to 7 days for the Family portal only; the Committee portal ignores it.
  5. Reset link works 30 minutes; invitation 14 days; "save and finish later" link 14 days (Figma).
  6. Dependants are people without accounts, managed by a guardian until 18.
  7. Real people are loaded by CSV import (Task 5); production starts with the 15 families only.

## Review Focus

- A reset or invitation link reused, expired, or for a different account must fail with the same neutral message and must not reveal whether an account exists.
- Someone applying twice (same email, two browsers, back button mid-onboarding) never creates two accounts or two requests, and resuming goes to the right step.
- A person who is not yet approved can see nothing of the family: every page and loader checks `requireViewer`, including the onboarding pages themselves.
- The same committee member approving twice does not count as two approvals; an applicant cannot approve their own request; a rejected or questioned request can be answered.
- The "find yourself" search returns only people of the chosen family, hides people who already have an account, and never leaks private fields.
- Changing the password signs out every other session and invalidates all unused reset links.
- Two people claiming the same person record: the second claim must fail.

## File Structure

```
web/src/db/schema/people.ts          family, household, person, relationship
web/src/db/schema/join.ts            invitation, membership_request, membership_decision, membership_message, password_reset, account_preference
web/src/db/migrations/0005_people.sql, 0006_join.sql (hand-edited: no "public". qualifiers; families seeded in 0005)
web/src/modules/mail/{mailer.ts,templates.ts}
web/src/modules/people/{families.ts,search.ts,names.ts,importCsv.ts}
web/src/modules/invitations/invitations.ts
web/src/modules/onboarding/{requests.ts,steps.ts,decisions.ts,preferences.ts}
web/src/modules/identity/{passwordReset.ts,viewer.ts}
web/src/app/(public)/reset/{page.tsx,sent/,new/[token]/,done/}
web/src/app/(public)/join/{[token]/,expired/}
web/src/app/(join)/join/{account,email,family,household,preferences,waiting,welcome}/   (signed-in applicants, own layout)
web/src/app/(family)/home/invite/
web/src/app/(committee)/overview/requests/{page.tsx,[id]/page.tsx}
web/scripts/import-people.ts
web/tests/{unit,integration,e2e}/...
```

---

### Task 1: Viewer guard, people and family tables, Home alignment

**Files:** create `src/db/schema/people.ts`, migration `0005_people.sql`, `src/modules/identity/viewer.ts`, `src/modules/people/{families.ts,names.ts}`; modify `src/db/schema/index.ts`, `src/app/(family)/home/page.tsx`, `src/db/seed.ts`; tests `tests/integration/people.test.ts`, `tests/unit/names.test.ts`, `tests/unit/viewer.test.ts`.

**Interfaces:**
- Produces: tables `family(id, name unique, sort_order)` seeded in the migration with the 15 names in this order: William, David, Mary, Salome, Tabitha, Elizabeth, Margaret, Martin, Ruth, George, Stephen, Sarah, Beth, Henry, Peter (display "David family"); `household(id, number text unique 4 digits generated from a sequence starting 0100, family_id)`; `person(id, family_id, household_id null, first_name, last_name, born_on date null, died_on date null, account_id null unique, managed_by_person_id null, created_at)`; `relationship(id, person_id, related_person_id, kind in ('parent','spouse'), married_on date null, unique(person_id, related_person_id, kind))` where kind 'parent' means person_id is a parent of related_person_id.
- `listFamilies(db): Promise<{id:string; name:string; label:string}[]>` (label "David family").
- `shortName(p: {firstName:string; lastName:string}): string` → "Amina W.".
- `getViewer(): Promise<Viewer | null>` and `requireViewer(portal: 'family'|'committee'): Promise<Viewer>` where `Viewer = {accountId; email; roles; personId: string|null; familyId: string|null; membership: 'none'|'draft'|'submitted'|'question'|'approved'|'rejected'}`. `requireViewer` redirects signed-out people to `/sign-in`, people without the portal to `/403`, and people whose membership is not `approved` (and who are not committee) to `/join`.

- [ ] **Step 1: Failing tests.** `names.test.ts`: `shortName({firstName:'Amina',lastName:'Wanjiru'})` is `Amina W.`; empty last name gives first name only. `people.test.ts` (integration): migration seeds exactly the 15 names in order; `person.account_id` unique (second link fails); relationship unique; household numbers are 4 digits, increasing. `viewer.test.ts`: `requireViewer('family')` for membership `submitted` redirects to `/join`; for a committee-role account does not.
- [ ] **Step 2: Run, expect failures.**
- [ ] **Step 3: Implement** schema, migration (hand-edit qualifiers; seed rows with `INSERT ... ON CONFLICT DO NOTHING`), `shortName`, `listFamilies`, `getViewer`/`requireViewer`. Add `requireViewer` to every existing portal page and note in `docs/engineering/sprint-1-notes.md` that the Sprint 1 "per-page guard" follow-up is closed.
- [ ] **Step 4:** Left-align the Home content like Overview (remove `mx-auto`).
- [ ] **Step 5: Run lint, typecheck, unit, integration. Commit** `feat(people): families, persons, viewer guard`.

### Task 2: Mailer and message templates

**Files:** create `src/modules/mail/{mailer.ts,templates.ts}`; modify `src/modules/identity/codeSender.ts` to build on it; tests `tests/unit/mailer.test.ts`.

**Interfaces:**
- `interface Mailer { send(message: {to:string; subject:string; text:string}): Promise<void> }`; `createSmtpMailer(env)`; `createMemoryMailer()` with `.sent` array (tests); `getMailer()` picks SMTP when `SMTP_HOST` set, console (development only) otherwise, throws in production without SMTP, e2e file mailer when `E2E_MAIL_FILE` set outside production (writes JSON array of `{to,subject,text}`).
- Templates (plain text, each ends "Weche Foundation"): `inviteEmail({inviterName, familyLabel, link, validUntil})`, `resetEmail({link})` (30 minutes), `resumeEmail({link})` (14 days), `membershipQuestionEmail({link})`, `membershipDecisionEmail({approved:boolean, link})`, `emailCodeEmail({code})`.

- [ ] **Step 1: Tests:** each template contains its link or code and its stated lifetime; no template contains the word "password" followed by a value; `getMailer({NODE_ENV:'production'})` without SMTP throws; `E2E_MAIL_FILE` in production throws.
- [ ] **Step 2-4:** implement, keep `CodeSender` working through `Mailer`; existing code-sender tests stay green.
- [ ] **Step 5: Commit** `feat(mail): mailer and templates`.

### Task 3: Password reset (Figma: Reset password, sent, choose new, changed)

**Files:** schema `password_reset(id, account_id, token_hash unique, expires_at, used_at null, created_at)` in migration `0006_join.sql` (all join tables go in this one migration, written in this task); `src/modules/identity/passwordReset.ts`; pages under `src/app/(public)/reset/`; `src/modules/identity/session` revoke-all helper; tests.

**Interfaces:**
- `requestPasswordReset(db, mailer, {email, requestId?}): Promise<void>` always resolves the same way; sends mail only when an active account exists; invalidates earlier unused links.
- `resetPassword(db, {token, newPassword, requestId?}): Promise<{status:'ok'}|{status:'invalid'}>` single use, 30 minute expiry, hashes with `scryptHasher`, enforces rules (≥10 characters, not in a common-password list of ≥200 entries in `src/modules/identity/commonPasswords.ts`, not equal to email local part), revokes all the account's sessions, clears lockout, audits `auth.password_reset.requested` and `auth.password_reset.completed`.
- Pages: `/reset` (email field, neutral note from spec), `/reset/sent` ("Check your email", shows the typed address, "Nothing arrived? Check spam, then:" plus a resend button), `/reset/new/[token]` (two fields with live checklist "At least 10 characters / Not a common password / The two passwords match"), `/reset/done`.

- [ ] **Step 1: Tests (integration):** unknown email and known email give identical results and only the known one sends mail; token works once; expired (31 min) fails; a second request voids the first token; success revokes other sessions and clears a lock; weak passwords rejected with the listed reasons; audit rows contain no token. Unit/axe tests for the four pages.
- [ ] **Step 2-4:** implement. Link in mail: `${APP_URL}/reset/new/${token}`.
- [ ] **Step 5: Commit** `feat(auth): password reset`.

### Task 4: Session rules and sign-in states (Figma: session expired, loading, validation, paused)

**Files:** modify `src/modules/identity/{auth.ts,sessionAge.ts}`, `src/db/schema/session.ts` (+ column `last_seen_at`, `remember boolean` in migration 0006), sign-in form files, add `src/app/(public)/sign-in/expired` handling; tests.

**Interfaces:** `readSession` slides `last_seen_at` at most once a minute; session ends when `now - last_seen_at > idleLimit` (60 min, or 7 days when `remember` and the account has no committee role) or `now - created_at > 12 h` (30 days when remember); `finishSignIn` accepts `remember?: boolean`. Expired idle session redirects to `/sign-in?expired=1`.
- [ ] **Step 1: Tests:** idle at 59/61 minutes; remember honoured for family-only accounts and ignored for committee accounts; the Committee 30-minute rule unchanged; empty password shows "Enter your password"; submit shows "Checking your details. This can take a few seconds." with the button disabled; `?expired=1` shows "You were signed out" with the spec text; lock screen text matches the spec ("Please wait a little…") and links to reset.
- [ ] **Step 2-4:** implement; add the "Keep me signed in" checkbox and the "New here?" note from the spec.
- [ ] **Step 5: Commit** `feat(auth): idle timeout, remember me, sign-in states`.

### Task 5: Find people: search, CSV import, dev fixtures

**Files:** `src/modules/people/{search.ts,importCsv.ts}`, `scripts/import-people.ts` (+ `npm run people:import -- file.csv`), `docs/engineering/people-import.md` with the CSV columns, fixtures in `src/db/seed.ts` (dev only: three families with people, including two "Amina W." and an "Amina O." in Margaret family to match Figma); tests.

**Interfaces:**
- `findPeople(db, {familyId, query}): Promise<{personId; displayName; relationText; householdNumber}[]>`: only persons of that family with no `account_id`, matching first or last name prefix, max 10, ordered by name. `relationText` like "Daughter of Samuel W. (late) and Grace W." built from parent relationships (spouse omitted); "(late)" when `died_on` set.
- `importPeopleCsv(db, csvText, {dryRun}): Promise<{people:number; households:number; relationships:number; errors:{line:number; message:string}[]}>`; columns `ref,family,first_name,last_name,born_on,died_on,household,father_ref,mother_ref,spouse_ref,married_on`; all-or-nothing in one transaction; unknown family name or dangling ref is an error; audit `people.imported` with counts.
- [ ] **Step 1: Tests:** search never returns `born_on`, phone, address keys (assert on exact object keys); excludes claimed people and other families; relation text cases; import dry run changes nothing; bad ref rolls back everything; re-running the same file does not duplicate (idempotent on `ref`, stored in `person.import_ref` added in 0005).
- [ ] **Step 2-4:** implement. **Step 5: Commit** `feat(people): search and CSV import`.

### Task 6: Invitations (Figma: Invitation, expired, by marriage; Invite page)

**Files:** schema `invitation(id, token_hash unique, email, invited_by_person_id, family_id, kind in ('family','spouse'), spouse_of_person_id null, status in ('pending','accepted','revoked'), expires_at, accepted_account_id null, created_at)`; `src/modules/invitations/invitations.ts`; pages `src/app/(public)/join/[token]/page.tsx`, `.../expired`, `src/app/(family)/home/invite/page.tsx`; tests.

**Interfaces:**
- `createInvitation(db, mailer, {inviterPersonId, email, kind, spouseOfPersonId?}): Promise<{invitationId}>`: inviter must be an approved member; kind 'spouse' requires `spouseOfPersonId` equal to the inviter or a person they manage; family comes from the inviter; expires in 14 days; at most 5 pending invitations per inviter per day; sends `inviteEmail`.
- `lookupInvitation(db, token): Promise<{state:'valid'|'expired'|'used'|'unknown'; view?: {inviterName; householdNumber; familyLabel; maskedEmail; validUntil; kind; joiningAs?}}>` (`maskedEmail` "a•••••@example.com").
- `/join/[token]`: valid shows "{Inviter} has invited you to join" card (or "to join his family" variant for spouse with "Joining as: Spouse of {Inviter} · {family}"), button "Create your account"; expired/used/unknown show "This invitation has expired" with the spec text (no distinction between unknown and expired). Starts onboarding by setting a short-lived signed cookie `weche_join` holding the invitation id.
- [ ] **Step 1: Tests:** states; email masked; spouse variant text; rate limit; a non-member cannot invite; token not stored in clear; two invitations to one email are allowed but only one account can be created (Task 7). Axe tests for the pages.
- [ ] **Step 2-4:** implement. **Step 5: Commit** `feat(join): invitations`.

### Task 7: Onboarding steps 1 and 2: create account, check your email

**Files:** schema `membership_request(id, account_id unique, family_id null, person_id null, invitation_id null, status in ('draft','submitted','question','approved','rejected'), current_step int, submitted_at, decided_at, created_at)` (in 0006); `account.status` check extended with `'pending'`; `src/modules/onboarding/{requests.ts,steps.ts}`; pages `src/app/(join)/join/account`, `.../email`, with its own layout (progress header with the 5 steps from Figma: Your account, Your family, Household, Preferences, Confirmation; "Save and finish later" button); tests.

**Interfaces:**
- `startOnboarding(db, mailer, {invitationId?, email, firstName, lastName, password}): Promise<{status:'ok', requestId}|{status:'invalid', fields:Record<string,string>}|{status:'exists'}>`: validates the password rules from Task 3, creates `account(status='pending')` and a `draft` request at step 2, sends the email code (reuses second-step challenge machinery with purpose `join_email`), marks nothing accepted yet. Email must equal the invitation's address when invited. An existing account with that email returns `exists` with the neutral message "You may already have an account. Try signing in or resetting your password."
- `confirmEmail(db, {requestId, code}): Promise<{status:'ok', session}|failed|locked|expired>` same attempt rules as sign-in; on success creates a session (cookie) and moves to step 3; accepts invitation (status accepted, `accepted_account_id`).
- `saveAndFinishLater(db, mailer, {requestId})`: sends `resumeEmail` with a 14-day link `/join/resume/[token]` that signs the person in to the right step after an email-code check.
- [ ] **Step 1: Tests (integration + unit):** field errors match the spec labels; two parallel starts with one email create one account; wrong code attempts and lock follow sign-in rules; resume link single use and 14 days; a `pending` account cannot sign in through the normal sign-in (it is sent to the join flow, Task 10 pins landing); step pages use `requireViewer`-style check `requireApplicant()` (session with a draft request) and redirect others.
- [ ] **Step 2-4:** implement pages with the spec copy and error states ("Create account · errors"). **Step 5: Commit** `feat(join): create account and email check`.

### Task 8: Onboarding step 3: choose your family, find yourself (Figma 3 and its 5 variants)

**Files:** pages `src/app/(join)/join/family`, component `FamilyPicker` (accessible listbox: 15 options, arrow keys + Enter, hint "15 families · use arrow keys, then Enter"), `PersonMatches` (radios), actions; `src/modules/onboarding/steps.ts` additions; tests.

**Interfaces:**
- `chooseFamily(db, {requestId, familyId})`; `claimPerson(db, {requestId, personId})`: person must be in that family and unclaimed; sets `membership_request.person_id`; a second request claiming the same person fails with `taken` ("someone already has an account for this person"); `askCommitteeToAdd(db, {requestId, note})`: creates the request with no person (committee will add) and moves to step 4.
- Invitation of kind 'spouse': skip the picker, show "You are joining {family}" screen ("Because you are married to {Name}, you join his family. There is nothing to choose.", Spouse / Married / Confirmed by rows) and create the spouse person record on approval.
- [ ] **Step 1: Tests:** listbox keyboard behaviour (unit, Testing Library); only the chosen family's people listed; claimed people hidden; double-claim race (two transactions) lets exactly one win; "Not in the list?" path; spouse variant text; axe.
- [ ] **Step 2-4:** implement. **Step 5: Commit** `feat(join): family and find yourself`.

### Task 9: Onboarding steps 4 and 5: household, preferences

**Files:** schema `account_preference(account_id pk, text_size in ('standard','large','extra_large'), language in ('en','sw'), reminders jsonb, channel in ('email'), updated_at)`; pages `src/app/(join)/join/household`, `.../preferences`; `src/modules/onboarding/preferences.ts`; apply `text_size` as `data-text-size` on `<html>` via a cookie so it takes effect across the app (tokens scale: standard 100%, large 112.5%, extra large 125% root font size); tests.

**Interfaces:**
- `addDependant(db, {requestId, firstName, born_on, relation:'son'|'daughter'|'other', mode:'manage'|'invite'})`: creates a `person` with `managed_by_person_id` once the guardian's person exists (queued on the request until approval); copy from spec including "you manage this account until she turns 18" computed from born_on; "Invite her to create her own account" only for age ≥ 13 is shown but, in this sprint, sends the invitation after approval.
- `savePreferences(db, {requestId, textSize, language, reminders})`. Reminder categories: Contributions, Events, Benevolent fund renewals, Elections. Language option Kiswahili stores the choice only (translations are later; say so in notes).
- [ ] **Step 1: Tests:** skipping household allowed; age maths; preferences stored and applied to the next page load; "Preferences saved" confirmation state; axe on both pages and with extra-large text.
- [ ] **Step 2-4:** implement. **Step 5: Commit** `feat(join): household and preferences`.

### Task 10: Submit, waiting, question and landing rules

**Files:** schema `membership_message(id, request_id, author_account_id, kind in ('question','reply'), body, created_at)` in 0006; pages `src/app/(join)/join/waiting` (Onboarding 6) and the "committee has a question" state with a reply box; `src/modules/onboarding/requests.ts` (`submitRequest`, `replyToQuestion`); modify `finishSignIn`/landing so accounts with a non-approved request land on `/join/waiting` (or the right unfinished step) and committee/member accounts on Home; tests.

**Interfaces:** `submitRequest(db, mailer, {requestId})`: needs steps 1–5 done (household and preferences optional); status `submitted`; audit; emails nobody yet. `replyToQuestion(db, {requestId, body})`: body 1–2000 chars; status returns to `submitted`. Waiting page timeline: "Request sent {date}", "Two committee members must agree. Usually within 2 days.", "You will get a welcome message".
- [ ] **Step 1: Tests:** cannot submit incomplete; cannot submit twice; reply only in `question`; a waiting applicant visiting `/home` is sent to `/join/waiting`; rejected applicants see a plain "not confirmed" page with the committee contact; resume link lands at the first unfinished step.
- [ ] **Step 2-4:** implement. **Step 5: Commit** `feat(join): submit, waiting, committee question`.

### Task 11: Committee membership requests and welcome (Committee portal + Onboarding 7)

**Files:** schema `membership_decision(id, request_id, committee_account_id, decision in ('approve','reject'), note, created_at, unique(request_id, committee_account_id))`; `src/modules/onboarding/decisions.ts`; pages `src/app/(committee)/overview/requests/page.tsx` (list with filters: Needs decision, Waiting for the applicant, Decided), `[id]/page.tsx` (applicant summary, family claim, household, history, buttons Approve, Reject, Ask a question); nav item "Membership requests" in the committee sidebar; `src/app/(join)/join/welcome` (Onboarding 7, three suggested next steps as links to Home); tests.

**Interfaces:**
- `decide(db, mailer, {requestId, committeeAccountId, decision, note?})`: only committee roles; applicant cannot decide on their own request; one decision per member; on 2nd distinct `approve`: in one transaction grant role `member`, set `account.status='active'`, link `person.account_id` (create the person for "ask committee to add me"/spouse flows when the committee has confirmed details; blocked until a person exists, error "Add the person record first"), create dependants, status `approved`, send `membershipDecisionEmail`. One `reject` with a note rejects. `askQuestion(db, mailer, {requestId, committeeAccountId, body})` sets `question` and emails the applicant.
- Add `addPersonForRequest(db, {requestId, committeeAccountId, firstName, lastName, bornOn?, householdId?})` for the "add me" case (committee-only form on the request page).
- [ ] **Step 1: Tests (integration):** one approval leaves it `submitted`; second distinct approval completes everything atomically (roles, person link, audit rows ×3); same member twice does not count; applicant self-decision refused; reject path; question then reply then approval; welcome page shown once after approval then Home; email sent on question and decision.
- [ ] **Step 2-4:** implement. **Step 5: Commit** `feat(committee): membership requests and approvals`.

### Task 12: End-to-end journeys, notes, deploy

**Files:** `tests/e2e/join.spec.ts` (full journey: committee invites nobody yet, so seed an approved David member, who invites an applicant; applicant creates account, confirms email code from `E2E_MAIL_FILE`, picks David family, claims a person, adds a dependant, saves preferences, submits, sees waiting; two committee accounts approve; applicant signs in and reaches Home; reset-password journey; expired invitation page); axe on every new page in both light and extra-large text; `docs/engineering/sprint-2-notes.md`; update `docs/build-plan.md`, `deploy/README.md` (new env: none besides existing), `.github/workflows/ci.yml` (`E2E_MAIL_FILE`).
- [ ] **Step 1:** write the e2e specs, run `npm run test:e2e` and the whole suite; fix defects found.
- [ ] **Step 2:** deploy to the server using `deploy/README.md` (build images, `docker compose run --rm tools`, restart web); smoke test `https://weche.afriye.co.ke/sign-in` and a real emailed reset to the test inbox.
- [ ] **Step 3: Commit** `docs: sprint 2 notes` and push.

---

## Self-Review

- **Spec coverage:** Sign in (built, plus states: Task 4), two-step (built; SMS/authenticator/recovery ruled out), reset ×4 (Task 3), choose portal (ruled out), session expired (Task 4), invitation ×3 (Task 6), onboarding 1-7 and all variants (Tasks 7-11), committee requests (Task 11). Figma "phone number" fields are email by ruling 1.
- **Types:** `requireViewer`, `Viewer`, `Mailer`, `findPeople`, `startOnboarding`, `decide` names are used consistently across tasks; migrations 0005 (people) and 0006 (everything join/reset/session columns) are created in Tasks 1 and 3 and only extended there.
- **Proportion:** each task names signatures, rules and tests; bodies are left to the implementer.
- **Open for the user:** "Keep me signed in" 7-day rule (ruling 4), two approvals (ruling 3), no authenticator app (ruling 1).

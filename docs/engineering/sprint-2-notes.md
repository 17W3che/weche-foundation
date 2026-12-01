# Sprint 2 notes (access and join)

Status: complete (Tasks 1 to 11). The plan: `docs/superpowers/plans/2026-11-30-sprint-2-access-and-join.md`. The work covers the build-plan goals of sprint 2 and most of sprint 3 (onboarding end to end, membership requests) and the committee approval of sprint 4.

## 1. What was built

- **People data**: families (the 15 founding families, seeded by migration 0005), households (4-digit numbers), people, parent and spouse relationships. Real people are loaded from CSV (`npm run people:import`, see [people-import.md](people-import.md)); development data is seeded by `npm run db:seed`.
- **Password reset** (`/reset`): emailed link, 30 minutes, single use, hashed; a completed reset signs out every other session and voids the other links.
- **Sessions**: sliding idle sign-out after 60 minutes, absolute cap 12 hours; "Keep me signed in" extends the idle limit to 7 days for the Family portal only; the Committee portal still needs a sign-in within the last 30 minutes. Ended sessions keep why they ended ("You were signed out").
- **Invitations** (`/home/invite`, `/join/[token]`): a member invites someone into their family, or their spouse; 14 days, single use, at most 5 per inviter per day.
- **Onboarding** (`/join/*`, Figma "Onboarding 1-7"): create the account, confirm the email with a code, choose the family and find yourself (or ask the committee to add you, or the marriage variant for a spouse invitation), household (children and dependants), preferences, review and send, waiting (with the committee's questions and the reply), and the one-time welcome.
- **Committee: membership requests** (`/overview/requests`, `/overview/requests/[id]`, Figma page "05 Committee portal screens"): a table filtered by Needs a decision, Waiting for the applicant and Decided; a request page with the applicant (masked email only), the family claim, children and dependants (name, relation, age: never a birth date), the conversation and the decisions; Approve, Reject (with a reason the applicant reads) and Ask a question; "Add the person record" for "add me" requests. The committee is emailed (no personal data, at most 20 recipients) when a request is sent.
- **Approval** (`modules/onboarding/decisions.ts`): two different committee members must approve. The second approval, in one transaction with the request row locked: role `member`, account active, the person record linked (or created for a spouse invitation), the dependants turned into people managed by the new member (identical ones made once), status approved, audit rows (`onboarding.decision_recorded`, `onboarding.approved` with counts only, `account.role_granted`), then the welcome email after the commit. One rejection with a reason rejects at once and emails the reason.

## 2. Rulings

From the plan:

1. **Email only.** Codes and notices go by email; SMS, phone numbers and the authenticator app shown in Figma are not built. Onboarding step 2 is "Check your email".
2. **No "choose portal" screen**: everyone lands on Home.
3. **Two committee members must agree** to approve. The family representative confirmation is not built; the committee stands in until representatives exist (sprint 4).
4. Idle sign-out 60 minutes (sliding), cap 12 hours; Committee portal sign-in within 30 minutes; "Keep me signed in" is Family portal only.
5. Reset link 30 minutes; invitation 14 days; "save and finish later" link 14 days.
6. Dependants are people without accounts, managed by a guardian until 18.
7. Real people are loaded by CSV import; production starts with the 15 families only.

From the task ledger (carry-forwards):

- Each task wrote its own migration (0005 to 0016), hand-edited to drop `"public".` qualifiers; committed migrations are never edited.
- The second step and the whole join flow are hand-built (no better-auth).
- Applicants have no role; they use their own guard (`requireApplicant`) and the `/join` pages, and sign-in sends them to `/join`. `requireViewer` sends an applicant to `/join`, a member without the portal to `/403`.
- A session exists only after an emailed code is entered (onboarding step 2, resume link or sign-in).
- Signing in to a step-2 account confirms its address (an unconfirmed account no longer blocks the invited address).
- **Drafts hold nobody**: only a request that is submitted, with a question, or approved holds its person (partial unique index, migration 0013); `submitRequest` re-checks the person under lock (`assertPersonStillClaimable`) and so does the second approval. A rejected request frees the person.
- Children, people under 18, deceased people and anyone with an account cannot be claimed; relations are gender-neutral ("Child of X and Y").
- Partner status on the "My spouse" invitation choice is not enforced (a widowed member may invite a new spouse).
- Rejected applicants cannot sign in (unchanged); they are emailed the reason instead.
- Fix wave after the final review: a request with an open question can be rejected (not approved); the committee is emailed when an applicant replies; dependants already in the family records (same family, names and birth date, no account) are linked instead of created again (an existing guardian is kept); approvals from people who lost the committee role do not count; a disabled applicant cannot be approved; the committee cannot add an "add me" person under 18; every `/join` page on the committee site is handed to the family site.
- Committee decisions (Task 11): the second approval of an "add me" request is refused until the committee adds the person record ("Add the person record first"); a reject after one approval wins at once; a member decides once per request; the applicant can never decide on their own request; a request with an open question must be answered before it can be decided; one open question at a time.
- Welcome page (Task 11): `/` (the post-sign-in landing) and `/join` send a member approved moments ago to `/join/welcome` once; viewing it marks it seen and from then on they go Home. `/home` never redirects there (no loops). Because one visit can render the page twice, the page itself stays open for 10 minutes after the first view.
- For a spouse invitation, the new person goes in the family and household of the person they married (`spouse_of_person_id`, the inviter or someone they manage), with a spouse relationship to that person.
- Dependants' last name, when not entered, is the applicant's last name as given on the request; son/daughter dependants also get a parent link to the new member.

## 3. Running it

As in sprint 1 (see [sprint-1-notes.md](sprint-1-notes.md)), with Postgres.app and:

```sh
cd web
export DATABASE_URL=postgres://localhost:5432/weche_dev
export TEST_DATABASE_URL=postgres://localhost:5432/weche_test
npm run db:migrate && npm run db:seed
npm run lint && npm run typecheck && npm test && npm run test:integration
npm run test:e2e
```

The seeded committee accounts (`committee@example.test`, `both@example.test`) exist only in development and test databases (seeding refuses `NODE_ENV=production`). The e2e tests read emails from `.e2e/mail.json` (`E2E_MAIL_FILE`, refused in production).

## 4. Configure in production

- **SMTP**: `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465), `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`. Without `SMTP_HOST` the app refuses to send in production (fails closed).
- **`APP_URL`**: the family site's public origin; every link in an applicant email (reset, invitation, resume, question, welcome) is built from it.
- **`FAMILY_ORIGIN` and `COMMITTEE_ORIGIN`**: turn on the two-host split (each host hands the other portal's pages over). The committee notice links to `${COMMITTEE_ORIGIN}/overview/requests` (or `APP_URL` when unset).
- **`AUTH_SECRET`**: at least 32 random characters.
- **Bootstrap order** (commands for the Docker tools image are in `deploy/README.md`):
  1. Import the people: `npm run people:import -- <file.csv> --dry-run`, then without `--dry-run` (see people-import.md). Keep the CSV outside the build context and delete it afterwards.
  2. Create at least TWO committee accounts (every approval needs two): `npm run account:create -- person@example.com member,committee` (or `secretary`, `treasurer`, `legal`, `admin` instead of `committee`). It prints a generated password once; the person should choose their own at `/reset`.
  3. Link each to their person record: `npm run account:link -- person@example.com <Family> <ref>` (the `ref` column of the CSV). Only an active account with no person yet, and an adult, living person with no account, of that family. Audited as `people.account_linked`. Without this they cannot invite anyone (an inviter needs a person record).
  4. They invite others from Home; the committee approves on the committee site.
- **Edge proxy**: both hosts need a block; Host passed through unchanged; no access logs for `/reset/new/*`, `/join/*`, `/join/resume/*` (see deploy/README.md). The app reads `X-Forwarded-Host` before `Host`.
- The server refuses to start in production with a bad `AUTH_SECRET` or missing mail settings (`src/modules/startupChecks.ts`).

## 5. Known follow-ups

- Consent ticks on "Create your account" (privacy notice, platform rules) are not built: they need the pages and a product decision.
- Gender-neutral wording: records hold no gender, so the app says "their family", "Child of"; Figma says "his family". Copy decision for the user.
- No per-recipient invitation cap across inviters (only 5 per inviter per day).
- Text size: saved in `account_preference` and a cookie; it is not re-applied from the account on a new browser.
- `people_search_attempt` rows are never pruned.
- Rejected applicants cannot sign in; they only have the email. A way to read the reason again, appeal or re-invite is not built. Manual recovery when the committee wants to give someone another chance (run in one transaction by an administrator, with the request id from the committee page URL):
  ```sql
  BEGIN;
  -- the person they chose may be held by someone else by now: start again from "find yourself"
  UPDATE membership_request SET status = 'draft', current_step = 3, person_id = NULL, rejected_reason = NULL, decided_at = NULL, submitted_at = NULL
    WHERE id = '<request id>' AND status = 'rejected';
  DELETE FROM membership_decision WHERE request_id = '<request id>';
  INSERT INTO audit_log (actor_account_id, action, subject_type, subject_id, detail)
    VALUES (NULL, 'onboarding.reopened_manually', 'membership_request', '<request id>', '{"via": "sql"}');
  COMMIT;
  ```
  They can then sign in (a draft is an open request) and carry on from step 3; tell them by email yourself. (Sending them a new invitation does not work: the address already has an account.)
- The Figma two-column public layout (brand panel "Keeping the family together.") is not implemented: sign-in, reset and join pages use a single centred card.
- Dependants marked "invite" get no invitation yet (their email is not collected); a TODO in `createDependants`.
- The committee list has no count badge on the nav item and no summary cards (Figma shows "Waiting for review", "Approved this month"); the request page is a page, not the Figma side drawer, and the Figma confirmation dialogs for approve and decline are not built (the reject form needs a reason instead).
- Committee members who decided are shown by name when they have a person record, otherwise by their email (visible to the committee only).
- Dates are formatted and ages computed in UTC.

# Weche Platform: build plan (draft)

Status: draft for your review. Everything marked **proposal** is my recommendation, not a decision. Everything marked **decided** comes from you. The designs are in the Figma file "Weche Platform"; the rules are on its page 03 (Flows & IA) and in `design-system/weche-platform/MASTER.md`.

## 1. What we are building

One system with two portals and a public front door.

- **Family portal** for every member: whole family tree (15 families), archive and biographies, contributions, events and pledges, benevolent fund, foundation portfolio and elections, last expense cover, private wealth and legacy vault, death reports, settings.
- **Committee portal** for the committee and its roles: members and the 15 families, family representatives, reconciliation and disbursements, renewals, events, valuations, elections, last expense applications and claims, death cases, legacy requests, audit log, documents, roles.
- **Web first, then phone.** Both are designed (about 260 screens). Phone is the same product, not a separate app.

## 2. Principles (decided or inherited from the designs)

1. **Track and report only.** The platform records and matches money. It never moves money and does not give investment advice yet.
2. **Manual first, automation ready.** Statements are uploaded by file, values are entered by hand, with a second person checking. Import and matching are built so automation can replace the manual step later.
3. **Two-person rule everywhere.** Nobody approves what they filed. Every committee action goes to an append-only audit log.
4. **Privacy by default.** Household wealth is visible to the household only. Sealed documents open only after a verified death. Everyone sees the whole tree, and edits only their own family.
5. **Plain language, large text, every generation.** Accessibility is a requirement, not polish (contrast is already measured in the design).
6. **One family per person.** Marriage brings a spouse and children into the member's family by default.

## 3. Recommended architecture (proposal)

Keep it simple. A family foundation has hundreds to low thousands of users, so we do not need microservices.

- **Modular monolith** with clear modules: identity, people and families, money (ledger), events, benevolent fund, investments, elections, last expense, cases and legacy, archive, notifications, audit.
- **PostgreSQL** as the single source of truth. Row-level security for the privacy rules (household wealth, sealed documents, family editing).
- **Money as an append-only ledger.** Contributions, pledges paid, disbursements and premiums are ledger lines, each matched to a statement line. Corrections are new lines, never edits.
- **Audit log** as its own append-only table, written in the same transaction as the action.
- **Object storage** for photos, documents, statements and the vault, with encryption and short-lived signed links. Vault files have their own keys.
- **Background jobs** for statement parsing, matching, reminders, PDF generation (the insurer's form) and exports.
- **Notifications:** SMS and email behind one interface. M-Pesa Paybill reconciliation stays manual (file upload) in the first release; a live feed is a later, separate integration.
- **Sign-in:** password plus a second step (SMS or authenticator), recovery codes, rate limits and pauses, 30-day trusted devices.
- **Frontend:** one responsive web app built from the design system, installable on phones. A native app is a later decision once real use shows what is needed.
- **Hosting and stack:** not chosen yet. See open decisions. A managed Postgres and a single deployable app keep running costs and effort low.

## 4. Core data model (proposal)

Grouped by module. Names are working names.

- **People and families:** Foundation, Family (15, named), Household, Person, Relationship (parent, child, spouse by marriage), Account (sign-in), Invitation, MembershipRequest, FamilyRepresentative, RepresentativeVote.
- **Access:** Role, RoleGrant, Consent (privacy notice versions), Device, Session.
- **Money:** BankAccount, Statement, StatementLine, Match, LedgerEntry, Contribution, Pledge, Disbursement.
- **Events:** Event, EventBudgetLine, Pledge, EventSpend, EventReport.
- **Benevolent fund:** BenevolentMembership, Renewal, SupportRequest, SupportDecision, Payout.
- **Investments:** InvestmentPolicy (versioned), Holding, Valuation (dated, with source, entered by and checked by), Election link.
- **Elections:** Election, Option, Eligibility, Ballot (secret, with receipt code), Result, Certification (two signatures).
- **Last expense:** Application, Dependant, Beneficiary, Document, ConsentRecord (for filing on behalf), Policy, Premium, Claim.
- **Cases and legacy:** DeathReport, DeathCase, Workstream, VaultDocument (sealed), VaultAccessGrant, InheritanceTransfer.
- **Archive:** Photo, FamilyPhoto, Biography, Achievement, Challenge, TimelineEvent, MemorialPage (dates, burial, history), Memory (moderated).
- **Personal wealth:** Asset, AssetOwner (percentages), AssetValuation, Liability, SharingSetting.
- **Cross-cutting:** AuditLog, Notification, FileObject.

## 5. Phases

Phase tags match the product map in Figma. Sizes are rough relative effort (S, M, L, XL), not calendar estimates. I need your team size and dates to turn them into a schedule.

### Phase 0: Foundations (L)
Before any feature.
- Project setup, environments, CI, error tracking, backups, secrets.
- Design tokens and component library from Figma (colours, type, spacing, radius, the two portal modes, the components on page 02).
- Identity: sign in, two-step, recovery, sessions, password reset, rate limits.
- Roles, permissions and row-level security skeleton. Audit log. File storage. Notification service.
- Accessibility checks in CI (contrast, keyboard, focus).
- **Exit:** a test user signs in with two-step, sees an empty family portal; a committee test user sees the committee portal; every action writes an audit entry.

### Phase 1: People, money and the basics (XL)
Figma sections: sign in and access, join and onboarding, home, family tree, family representatives, contributions, events, benevolent fund, settings; committee: overview, members, representatives, membership requests, reconciliation, renewals, events, audit, documents, roles.
- Families, households, people, whole-tree view (view all, edit own), invitations, onboarding, marriage, representatives (choose, remove, confirm members).
- Contributions: account numbers, reporting a payment, statement upload, matching, confirmation, receipts, month close.
- Events and pledges. Benevolent membership, renewals, reminders, lapse and reinstate.
- Notifications (SMS, email), settings, privacy and my data, leave the foundation.
- **Exit:** one real family can join, pay, report, be reconciled and renew end to end, with the committee doing every approval in the portal.

### Phase 2: Foundation investments and elections (L)
Figma sections: foundation portfolio and elections; committee: portfolio valuations, elections.
- Investment policy as data, holdings, dated valuations with a second-person check, policy checks, reports and export.
- Elections: create, publish, secret ballot with receipt, quorum, close, two-person certification, link a result to a holding or decision.
- **Exit:** the committee can run the Treasury bill election from the designs and record the holding from the bank statement.

### Phase 3: Last expense and death cases (XL)
Figma sections: last expense (family and committee), death and claims, death cases and claims.
- Application wizard (self or family), rules from the insurer's form (limits, ages, caps, waiting periods), documents, review and sign, generated PDF in the insurer's layout.
- Filing on behalf of elderly people and people with disability: consent, witness, how they confirmed, different approver.
- Policy lifecycle: send to insurer, record reply, premium, add dependants, renewal.
- Death reports and cases: verification by two members, claim processing, benevolent support decision, payout records.
- **Exit:** a full application is filed, approved and sent, and a death case is handled from report to closed.

### Phase 4: Archive, wealth and legacy (L)
Figma sections: archive and biographies, private to you, legacy requests and inheritance.
- Photos, family photos, living biographies, memorial pages, memories with committee review.
- Household wealth register, sharing control, legacy vault, vault opening, inheritance transfers with committee approval.
- **Exit:** a family completes a memorial page; a member records assets and chooses sharing; the vault opens only after a verified death.

### Phase 5: Phone and polish (M)
- Phone layouts for every flow (designed on pages 07 and 08), installable web app, offline-friendly reading.
- Performance, accessibility audit with real older users, content pass in plain language.
- Optional: M-Pesa and bank statement feeds, tablet layouts, Kiswahili.

## 6. What can start now, and what must wait

**Start now (no open questions):** Phase 0, sign in, families and the tree, invitations, contributions and reconciliation, events, benevolent renewals, audit log, notifications.

**Wait for an answer:**
- Representative's term (does not block; default to no term, removable by the family).
- Children of a woman who leaves (needed before the leave flow is final).
- Real brand and logo (tokens are placeholders, easy to swap).
- Paybill account-number format (needed for automatic matching rules).
- Insurer answers: premium for one person, typed signature, who collects the premium (blocks the end of Phase 3, not the start).
- Legal review: privacy notice, disability and health data, minors, biographies of people who have died (blocks launch of Phases 3 and 4).
- Constitution details: election thresholds, investment limits, benevolent fund rules (needed to finish Phases 1 and 2 configuration).

## 7. Security and compliance (proposal)

- Kenya Data Protection Act: register as a data controller, record consent with versions, support access, correction and closing an account, breach process, retention rules. Treat disability, health, minors' data and biographies of people who have died as sensitive.
- Encrypt data at rest and in transit. Separate keys for the vault. Least-privilege access and a clear production access policy.
- Sign-in protections: second step, rate limits, 15-minute pause after five wrong tries, session limits (60 minutes family, 30 minutes committee).
- Regular backups with restore drills. Audit log kept in a store that cannot be edited.
- Penetration test before launch of Phase 1, and again before Phase 3.

## 8. Quality

- **Automated:** unit tests for the insurer's rules, matching, ledger and permissions; end-to-end tests for each journey on the Flows page; accessibility checks on every screen.
- **People:** test each phase with a few real family members of different ages before wider release. Start with one family.
- **Content:** every message, error and email in plain words, reviewed by someone who is not a developer.

## 9. From Figma to code

- Use the tokens in `MASTER.md` and the variables in Figma (two colour modes: Family and Committee) as the single source for CSS variables.
- Build the components on page 02 first (buttons, inputs, tables, modals, sheets, nav, alerts). Every screen is made of them.
- The Figma sections map one to one to features and to phases, so each section becomes a ticket group.
- Keep Figma as the source of truth for look and flow; update it when decisions change.

## 10. Risks and how to reduce them

| Risk | Reduction |
|---|---|
| Scope is large (about 260 screens) | Ship by phase, one family first; keep Phase 1 small and solid |
| Manual reconciliation burden on the treasurer | Good import and matching early; measure the unmatched rate |
| Private data leaking across families or to the committee | Row-level security from day one, automated permission tests, audit log reviews |
| Older members cannot use it | Test with them early; keep the committee able to file on their behalf |
| Insurer rules change | Keep rules as data with versions, not hard-coded |
| One person holds all the knowledge | Document decisions in the repo; keep this plan and the Figma flow current |

## 11. Decisions I need from you to finish the plan

1. **Team and timing:** answered. Small in-house team of 3 to 5 people, first family in 3 months. See section 13.
2. **Hosting and stack:** any preference or constraint (cloud provider, language, in-country hosting)? If none, I will propose a stack.
3. **Order of phases:** are you happy with 0, 1, 2, 3, 4, 5, or does last expense need to come earlier?
4. **Pilot:** which family should be the first to use it?
5. **Notifications:** which SMS provider and email sender will you use?
6. **Open questions** listed on the Flows page (children of a woman who leaves, representative term, brand, Paybill format, insurer answers, legal review).

## 12. Suggested first two weeks

1. Confirm the stack, hosting and team. Create the repository, CI and environments.
2. Turn the tokens and the page 02 components into a small component library with accessibility checks.
3. Build sign-in with two-step, roles and the audit log.
4. Model families, households, people and relationships. Load the 15 families.
5. Build the whole-tree view and the invitation and onboarding flow.
6. Set up SMS and email sending with templates in plain language.
7. Plan Phase 1 tickets from the Figma sections, with the exit test written first.

## 13. Team and schedule (small in-house team of 3 to 5, first family in 3 months)

### The honest picture
Phase 1 in the designs is too large for 12 weeks with 3 to 5 people. A team of four can realistically deliver Phase 0 plus a **first release (R1)** that one pilot family can use end to end, if we cut scope hard. The rest of Phase 1 follows as R2.

### Suggested team (4 people, adjust to who you have)
| Role | Focus |
|---|---|
| Tech lead, full-stack | Architecture, identity, permissions, audit log, deployment, code review |
| Full-stack engineer | People, families, tree, invitations, onboarding |
| Full-stack engineer | Contributions, statements, matching, benevolent renewals |
| Front-end and design systems (can be part-time) | Component library from Figma, accessibility, committee screens |
| From the foundation (part-time) | A product owner (secretary or treasurer) who answers questions in a day, and 3 to 5 real members for testing |
Also needed part-time: someone for testing and for plain-language review of messages. With 3 people, merge the two full-stack roles' work and cut more from R2. With 5, add a second front-end person and start R2 earlier.

### R1: what the pilot family gets in 12 weeks
**In R1**
- Sign in with two-step, reset, recovery, sessions, audit log.
- Invitation, account creation, choose your family (15), find yourself, household, preferences.
- Whole family tree (everyone views all, edits own family), with simple add-person and add-spouse.
- The committee's membership approvals, with the representative role assigned by the committee for now.
- Contributions: account numbers, report a payment, upload a statement, match, confirm, receipts.
- Benevolent fund: membership, renewal reporting, reminders, lapse list.
- Committee overview, members directory, audit log.
- SMS and email notifications in plain language.
- Responsive web (works on phones). No bespoke phone sheets yet.

**Not in R1 (moves to R2 or later)**
- Representative nominate, agree and remove votes. Marriage "leave" flow.
- Events and pledges. Photos, archive and biographies.
- Support requests (claims) for the benevolent fund.
- Foundation portfolio, elections, last expense, death cases, wealth and vault.
- Bespoke phone layouts. Settings beyond password, two-step and notifications.

### 12-week plan (six two-week sprints)
| Sprint | Weeks | Goal | Exit check |
|---|---|---|---|
| 1 | 1 to 2 | Project, CI, environments, tokens and core components, sign-in with two-step, roles, audit log skeleton | Test user signs in with a second step; actions write audit entries |
| 2 | 3 to 4 | Families, households, people, relationships, load the 15 families, whole-tree view, invitations | The 15 families show; an invited person reaches the account step |
| 3 | 5 to 6 | Onboarding end to end (family dropdown, find yourself, household, preferences), notifications, membership requests | A new member joins and waits for approval |
| 4 | 7 to 8 | Committee approvals, members directory, representative role by committee, add spouse, benevolent membership and renewal reporting | Committee approves a member; a household reports a renewal |
| 5 | 9 to 10 | Contributions: account numbers, report a payment, statement upload, matching and confirmation, receipts | A statement is imported and 90% of lines match on a test file |
| 6 | 11 to 12 | Pilot with one family, fixes, accessibility and security pass, backups and restore test, go or no-go | One family completes join, pay and renew; no blocking defects |

**Sprint 1: complete.** Test user signs in with a second step and the action is in the audit log (exit check passes). Details, pinned versions and follow-ups: [docs/engineering/sprint-1-notes.md](engineering/sprint-1-notes.md).

Sprint 1 decisions:
- Library choice: better-auth was evaluated and not adopted; sign-in uses scrypt with our own challenge, session and attempt tables so each sign-in and its audit entry commit together. Drizzle ORM and Postgres for data.
- Landing rule: everyone lands on Home (Family); people with the committee role get an "Open committee portal" link.
- Sessions: 60 minutes absolute; the Committee portal requires a sign-in within the last 30 minutes (section 7). A sliding idle timeout with renewal is a follow-up and a product decision.
- Plan drift that needs your acceptance: (i) the second step is hand-built (section 14 said not to) because better-auth could not join our transaction, stores OTPs in plain text and duplicated lockout, so a security review of the sign-in code is recommended before launch; (ii) recovery codes, 30-day trusted devices and rate limits are not implemented in Sprint 1 (follow-ups); (iii) additions beyond the plan: `auth.second_step.issued` and `auth.signed_out` audit actions, `auth_attempt`/`second_step_challenge`/`auth_session` tables, PortalGate/PortalScope.
- Product decisions pending: lock-out policy (five wrong passwords reveal "locked" and lock the owner out for 15 minutes), SMS and email providers, password reset flow, and the Overline text size (12px vs the 13px minimum in the design system).

**Sprint 2: complete.** Families, households, people and relationships (CSV import for the 15 families), password reset, sliding sessions, invitations, and onboarding end to end. Details, rulings, production settings and follow-ups: [docs/engineering/sprint-2-notes.md](engineering/sprint-2-notes.md). The whole-tree view is not built yet (moves to sprint 3).

**Sprint 3: largely done ahead of time** by sprint 2: onboarding end to end (family dropdown, find yourself, household, preferences), membership requests and email notifications to the applicant and the committee (exit check "a new member joins and waits for approval" passes). Also from sprint 4: committee approvals (two members must agree, reject with a reason, ask a question, add the person for "add me" requests) and the one-time welcome. Remaining for sprint 3: the whole-tree view, consent ticks, and testing with older members.

Pilot starts at the end of week 10, with one friendly family, and runs while sprint 6 hardens.

### After R1 (estimates, low confidence until the stack and team are fixed)
| Release | Contents | Roughly |
|---|---|---|
| R2 | Rest of Phase 1: events and pledges, representative votes, leaving, support requests, bespoke phone layouts, more settings | Months 4 to 5 |
| Phase 2 | Investments and elections | Months 5 to 7 |
| Phase 3 | Last expense and death cases | Months 7 to 10 |
| Phase 4 | Archive, wealth and legacy vault | Months 10 to 12 |
| Phase 5 | Polish, audit with older users, optional live M-Pesa feed | Ongoing from month 10 |

### What has to be true for 3 months to hold
1. The stack and hosting are decided in week 1, and the team already knows them. Use managed services (database, storage, email, SMS) and a proven sign-in library. No custom infrastructure.
2. A product owner from the foundation answers questions within a day.
3. Scope is frozen to the R1 list. New ideas go to R2.
4. The Paybill and statement formats are available by the start of sprint 5 (a sample statement file from the bank and from M-Pesa).
5. The 15 families, their representatives and the pilot family are named by the start of sprint 3.
6. SMS and email providers are chosen by the end of sprint 2.

### Risks specific to this schedule
| Risk | Reduction |
|---|---|
| 3 months is tight for a team that has not worked together | Keep R1 to the list above; cut from the bottom (benevolent renewals first) if sprint 4 slips |
| Statement formats differ from the sample | Get real files in week 1; build the importer around them |
| Pilot family finds it hard to use | Test with older members in sprint 3, not at the end |
| The tech lead is a single point of failure | Pair on identity and permissions; write decisions down in the repository |

### Decisions still needed to lock this
- Stack and hosting (week 1).
- Which family is the pilot, and who is the representative.
- SMS and email providers.
- The date you want the pilot to start (the plan assumes the end of week 10).

## 14. Stack and hosting proposal (to confirm in week 1)

The R1 scope in section 13 is agreed. This is the proposal for the one decision that gates week 1. It is a recommendation; the team's existing skills outweigh it.

### Recommendation
| Layer | Proposal | Why |
|---|---|---|
| Language | TypeScript everywhere | One language for the web app, server and tests; easy to hire for; strong typing helps the insurer's rules and permissions |
| Web app | React with Next.js (server-rendered, installable as a web app) | Fast to build both portals from one component library; works well on slow phones |
| Database | PostgreSQL (managed) with row-level security | The privacy rules (household wealth, sealed documents, family editing) live in the database, not only in code |
| Sign-in | A proven library or managed service with SMS and authenticator codes | Do not hand-build two-step sign-in. Keep the 15-minute pause and recovery codes from the designs |
| Files | Managed object storage with signed links | Photos, statements and the vault; separate keys for the vault |
| Jobs | A simple queue inside the app | Statement parsing, matching, reminders, PDF generation |
| SMS and email | Africa's Talking (SMS) and a transactional email service | Africa's Talking is widely used in Kenya; confirm price and delivery with your team |
| Hosting | A managed platform in the nearest region, with managed Postgres | No servers to run. Nearest large regions to Kenya are in South Africa; check data residency advice with your lawyer |
| Monitoring | Error tracking, uptime checks, daily backups with a restore test | Required before the pilot |

### Two ways to run it
- **Option A: backend-as-a-service** (for example a managed Postgres with built-in sign-in, storage and row-level security). Fastest start for a small team. Trade-off: more dependence on one vendor.
- **Option B: your own app on a managed Postgres.** A little slower to start, easier to move later. This is my default if the team is comfortable with it.

### What I need to confirm
1. The languages and frameworks your team already knows well.
2. Any rule about where data must be hosted.
3. Whether you already pay for any cloud or SMS provider.

### Confirmed
- **Stack:** TypeScript and React, as proposed. Option B (own app on a managed Postgres) is the default unless the team prefers Option A.
- **Hosting:** no residency rule. Use the nearest managed region, and have a lawyer confirm cross-border handling of personal data under the Data Protection Act before the pilot.
- **R1 scope:** the cut in section 13 is agreed.

### Still open before sprint 1
1. Which family is the pilot, and who is their representative.
2. SMS and email providers (Africa's Talking and a transactional email service are the proposal).
3. The date you want the pilot to start (the plan assumes the end of week 10).
4. Whether the team picks Option A or Option B.

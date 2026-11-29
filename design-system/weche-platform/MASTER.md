# Weche Platform: design system (source of truth for development)

Mirrors the Figma file "Weche Platform". If this file and Figma disagree, Figma wins; update this file.

Note: the first auto-generated version of this file (category "Grant / Funding Portal", Fira fonts, a "Marketplace" page pattern) did not fit a family-foundation portal and was replaced. From the skill's search we kept: restrained Swiss-style layout, institutional navy for the committee portal, and the UX rules listed at the bottom.

## Two portals, one system

| | Family portal | Committee portal |
|---|---|---|
| Audience | All family members, including older users and guardians of minors | Committee, treasurer, secretary, legal |
| Colour mode | `Family` | `Committee` |
| Sidebar | Deep green `#0F271C` | Deep navy `#0F1E33` |
| Brand / primary action | Green `#1D4A35` | Navy `#1E3A5F` |
| Neutrals | Warm stone | Cool slate |
| Density | Roomier, plain language | Denser tables |
| Never shows | Other households' wealth | Individual wealth unless the member opted in |

Switch with the Color collection mode, never by copying screens. A member with both roles sees "Open committee portal" at the bottom of the family sidebar.

## Tokens

Naming follows Figma: `color/...`, `spacing/...`, `radius/...`. CSS custom properties use dashes, e.g. `--color-text-primary`.

### Spacing (px)
2xs 2, xs 4, sm 8, md 12, lg 16, xl 24, 2xl 32, 3xl 48, 4xl 64

### Radius (px)
sm 4, md 8, lg 12, xl 16, full 999

### Type
| Style | Font | Size / line | Use |
|---|---|---|---|
| Display/L | Fraunces SemiBold | 48 / 56 | Cover and marketing only |
| Heading/H1 | Inter SemiBold | 28 / 36 | Page title |
| Heading/H2 | Inter SemiBold | 22 / 30 | Section |
| Heading/H3 | Inter SemiBold | 18 / 26 | Card and dialog titles |
| Numeric/XL, Numeric/M | Fraunces SemiBold | 40 / 48, 24 / 32 | Money and key figures |
| Title | Inter SemiBold | 16 / 24 | Card headings |
| Body/L, Body/M, Body/S | Inter Regular | 16 / 24, 15 / 22, 13 / 18 | Text |
| Label | Inter Medium | 15 / 20 | Controls, table cells, nav |
| Caption | Inter Medium | 13 / 18 | Helper text |
| Overline | Inter SemiBold | 12 / 16, +0.8 tracking | Group labels |

Minimum text size 13px; body is 15px or larger.

### Colour roles (Family value, Committee value)
| Token | Family | Committee |
|---|---|---|
| color/bg/canvas | #F8F6F2 | #F6F8FA |
| color/bg/surface | #FFFFFF | #FFFFFF |
| color/bg/subtle | #EFEBE4 | #EDF1F5 |
| color/bg/brand | #1D4A35 | #1E3A5F |
| color/bg/brand-subtle | #EEF5F1 | #EEF2F7 |
| color/bg/accent-subtle | #FBF5E6 | #FBF5E6 |
| color/text/primary | #1A1814 | #0F172A |
| color/text/secondary | #5C5549 | #475569 |
| color/text/tertiary | #6B6357 | #586579 |
| color/text/on-brand | #FFFFFF | #FFFFFF |
| color/text/brand | #1D4A35 | #1E3A5F |
| color/text/accent | #85601F | #85601F |
| color/border/default | #E0DAD0 | #DDE3EA |
| color/border/strong | #C9C1B3 | #C3CCD7 |
| color/border/input | #8C8374 | #7B8BA1 |
| color/border/focus | #357A52 | #3A5F8F |
| color/action/primary | #1D4A35 | #1E3A5F |
| color/action/primary-hover | #163829 | #162C49 |
| color/action/accent | #C8963E | #C8963E |
| color/action/danger / danger-hover | #8F2C1C / #5E1A10 | same |
| color/bg/sidebar | #0F271C | #0F1E33 |
| color/bg/sidebar-active | #163829 | #1E3A5F |
| color/text/sidebar | #EFEBE4 | #EDF1F5 |
| color/text/sidebar-muted | #B0D1BE | #B3C4DB |
| color/border/sidebar | #163829 | #162C49 |
| color/status/{success,danger,warning,info}-{bg,text} | same in both portals | |
| color/chart/1..5 | green-700, gold-500, blue-500, stone-400, red-500 | navy-700 for series 1, slate-400 for series 4 |
| color/bg/overlay | 50% near-black | 50% near-navy |

Status colours: success #EEF5F1/#1D4A35, danger #FCEDEA/#8F2C1C, warning #FFF4DC/#9A5F00, info #E8F0FA/#1F4B80.

All text and non-text pairs were measured and meet 4.5:1 (text) and 3:1 (borders, focus) in both portals. See Figma, page 05 Handoff.

### Elevation
Cards: 1px border plus a very light shadow (0 1 3, 5%). Overlays (menus, toasts, dialogs): 0 12 32 at 14%.

## Components in Figma (page 02 Components)
Button (Primary, Secondary, Ghost, Danger; M and S; Default, Hover, Pressed, Focus, Loading, Disabled), Badge, Avatar, Input (Default, Focus, Error, Disabled, Read-only), Select, Textarea, Checkbox, Radio, Toggle, Tab, Search field, Pagination, Alert, Toast, Modal (Confirm, Destructive), Tooltip, Menu and Menu item, Empty state, Skeleton card, Progress, Step, Table row, Stat card, Card, Sidebar (per portal and active page), Topbar, and 33 icons (24px, 1.75 stroke).

## Page states (page 06 States & Patterns)
Empty list, loading skeleton, upload error, no access (403), not found (404), destructive confirm dialog.

## UX rules adopted (from the skill's UX guidance)
- Every interactive control has a visible focus ring: 2px `color/border/focus`, 2px offset.
- Targets at least 44 by 44px with 8px between them.
- Modal dialogs move focus in, trap Tab, close with Escape and return focus to the opener.
- Destructive actions confirm first; safe choice on the left and focused.
- Toasts dismiss after 4 to 6 seconds; errors stay until closed.
- Skeletons only after about 300 ms and keep the layout; set aria-busy.
- Empty states say what belongs there and offer the next step.
- The current page is highlighted in the sidebar; URLs reflect state so pages can be linked and shared.
- Tables scroll sideways in their card on small screens or turn into cards; support row selection and bulk actions.
- Respect prefers-reduced-motion. Motion is subtle: 150 to 250 ms, no animation of width or height.
- Colour never carries meaning alone.

## Sign-in and onboarding (page 07)
Sign in, two-step code, reset password (and sent), choose portal, invitation, onboarding steps 1 to 5 (account, two-step setup, find your place, household, preferences), waiting for approval, welcome, and the committee's membership requests. Flow and security rules are on page 03 (working assumptions: 10 minute codes, 5 attempts then 15 minute lock, 14 day invitations, two committee approvals).

## Last expense cover and the 15 families
The insurer's "Application for Funeral Expense Insurance" is an online application: overview, 6-step form (who, your details, cover, dependants, beneficiary and documents, review and sign), submitted page with payment details, and a generated PDF in the insurer's own layout. Members file for themselves or their family. The committee secretariat files on behalf of elderly people and people with disability (person and consent step with a witness, a record of how they confirmed, and a different committee member approving). Sidebar item "Last expense" exists in both portals.
Registration: everyone chooses 1 of 15 families (the 15 children of the grandparents) from a dropdown before finding themselves. The families are William, David, Mary, Salome, Tabitha, Elizabeth, Margaret, Martin, Ruth, George, Stephen, Sarah, Beth, Henry and Peter. Every member can see the whole family tree (all 15 families) and can edit only their own family. Contact details, wealth and sealed documents stay private.
Insurer rules to enforce in code are listed on page 03 of the Figma file.

## Photos, biographies and the archive
Every person can have a photo (optional). A family can have one optional family photo. People who have passed get a memorial page: photo, date of death, date and place of burial, history, achievements and tributes. Living people write their own story (achievements, challenges, timeline) and choose who sees it. Memories added to memorial pages are reviewed by the committee. The archive lives under Family tree (Tree, Archive, Family photos tabs).

## Death claims
Families report a death and choose what to start (last expense claim, benevolent support, memorial page, vault). The committee takes over as one case per death: verify, then process each claim, approve transfers and review memories.

## Mobile (pages 07 and 08)
375 px wide. Bottom navigation (5 items, More opens a sheet), a compact top bar, tables become card lists, modals and drawers become bottom sheets, forms are one column. Components: Mobile topbar and Bottom nav (page 02).


## Marriage and family representatives (decided)
A person belongs to one family. When a member marries, the default is that they bring their spouse and children into their own family (men and women alike; the spouse is shown "by marriage"). A woman can instead choose to leave the foundation; her records are kept and she can ask to rejoin. The family's representative confirms new members, then the committee approves.
Each of the 15 families chooses its own representative: any adult nominates and half plus one of the adults, spouses included, agree within 14 days. The committee only records it. The family can remove a representative with the same kind of vote. Representatives are the first contact for the committee, confirm new members of their family and message the whole family. They cannot see private wealth or sealed documents and cannot approve memberships on their own.
Still open: what happens to the children of a woman who chooses to leave.

## Not yet designed
Mobile screens, dark mode, notification centre, profile and household settings, receipts and printable reports.

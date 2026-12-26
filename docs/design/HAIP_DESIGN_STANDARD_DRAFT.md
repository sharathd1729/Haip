# HAIP design standard (DRAFT for the owner's review)

**Status:** draft, 16 Dec 2026. Not applied. Nothing in the app follows from this file until the owner approves it.
**Builds on:** Resort evergreen (owner, 13 Dec 2026), `PRODUCT.md`, the UI rules in `CLAUDE.md`, the decisions log. It does not replace the look. It writes down what already exists, closes the gaps found in `docs/design/standard-audit/AUDIT.md`, and says how the design skills may be used.
**Lines marked PROPOSED are new** and need a yes. Everything else restates a rule that is already in force.

If approved: this becomes the one design file (suggested home: `DESIGN.md` at the project root, which is where Impeccable looks), `docs/DESIGN.md` becomes history with a pointer, and `CLAUDE.md` gets one line pointing here.

---

## 0. Who wins

1. The owner's decisions (`CLAUDE.md`, `docs/design/decisions.md`).
2. This standard.
3. `PRODUCT.md`.
4. Any skill or outside guide. Skills advise. They never change the look, the tokens or a rule here.

A disagreement between a skill and this file is logged in the decisions log, not settled silently.

---

## 1. What HAIP is to look at

HAIP is a work tool for hospitality teams: owners, management companies, sales, front desk, housekeeping, accountants, property managers, admins. Three pillars: **Growth** (leads, inbox, marketing), **Operations** (bookings, ops, calendar), **Finance** (payments, Accounts).

Principles (from `PRODUCT.md`, unchanged):
1. **Calm over loud.** One thing on a screen may ask for attention.
2. **The answer first.** Every screen opens on the question its user came with ("who is waiting on me?", "am I on pace?", "what is owed?").
3. **Words carry the meaning.** Colour supports a state; it never is the state.
4. **Dense where the work is dense.** Tables, filters and figures are the product. No landing-page habits on app screens: no hero, no one-section-per-screen, no decorative illustration, no entrance animation.
5. **Familiar controls.** A table looks like a table, a tab like a tab, the same everywhere.
6. **Honest numbers.** Every figure says its period and unit. Nothing is shown against an empty baseline.
7. **Same product in every workspace.** A client's colour, logo, radius, words and business type come from data. No screen is designed for one client.

---

## 2. Colour

All colour comes from tokens in `frontend/src/app/globals.css`. No hex, no raw Tailwind colour class, no inline `style` colour in a component.

| Role | Token | House value (light) |
|---|---|---|
| Brand, links, focus, selected, primary buttons | `--primary` (tenant: `--brand-primary`) | evergreen #145441 |
| Page | `--haip-app-bg` | cream #F7F3EC |
| Card | `--card` | #FFFEFB, border `--border` #E4DCCD |
| Text | `--haip-fg`, `--haip-fg-muted`, `--haip-fg-subtle` | #17231D / #3F4C44 / #5E6A62 |
| Rail | `--sidebar` | deep green #0F3A2D |
| **Attention only** | `--haip-accent-light` with `--haip-accent-ink` | #F9DDD2 with #A42E17 |
| States | `--haip-status-{success,warning,danger,info,neutral}-{bg,fg,border}` | |
| Area colour on dashboards | `--haip-dom-{lead,call,book}-*` | |
| Charts | `--viz-*`, `--chart-1..5` | |
| Row heat | `--haip-heat-*` | |
| Calendar | `--haip-cal-*` (taught meanings, do not restyle) | |

Rules:
- **The accent means "needs attention": late, not assigned, money due, counts.** Never for a hint, a setup tip, decoration or a primary button.
- Green pills mean a real good state. A zero, a dash or "not set" gets no pill.
- A tenant's stage colour shows as a dot only.
- Platform logos keep their own colours (`--haip-brand-*`).
- Text contrast at least 4.5:1, large text and control borders at least 3:1, in every tenant theme. **Never dim readable data with opacity**; use `--haip-fg-subtle`.
- PROPOSED: no new token family per module. A screen that needs a colour uses a `--haip-*` token or asks for one. The existing `--ibx-`, `--clx-`, `--lx-`, `--home-` families stay as aliases and get no new members.
- OPEN: dark mode. `PRODUCT.md` says both themes ship; evergreen was defined for light only. Until the owner decides, a changed screen must at least stay readable in dark.

---

## 3. Type

- **Inter** (`--font-ui`) for everything people read or press. **Fraunces** (`--font-display`) for page titles, card titles and empty-state titles only. Never Fraunces in buttons, labels, tabs, table cells, form fields or figures inside tables.
- Sentence case everywhere. **No capitals for labels**, no letter-spaced small caps, no eyebrow line above a heading.
- Numbers that line up use tabular figures (`tabular-nums`), right-aligned.

PROPOSED scale (today there are 16 one-off sizes; these six are the ones the kit already uses):

| Step | Size | Use |
|---|---|---|
| Meta | 12px | pills, column heads, captions, helper text |
| Dense | 13px | table cells, list rows, card descriptions |
| Body | 14px | paragraphs, form labels, page subtitle, buttons |
| Lead | 16px | card titles (Fraunces), inputs on touch |
| Figure | 20px | the key number in a tile (Inter, semibold) |
| Title | 28px | page title (Fraunces); 17px on phones |

Nothing below 12px, except inside a fixed small box (count bubble, initials, calendar day cell). The scale is applied when a screen is touched; no mass rewrite.

---

## 4. Space, shape, depth

- Spacing on Tailwind's 4px steps. No arbitrary pixel gaps.
- Card: 16px side padding on phones, 20px from `sm`; 12 to 16px between cards; 24px between sections; more space above a heading than below it.
- Corners follow the tenant's `--radius`: **controls `rounded-lg`, cards the `.haip-card` radius, pills and chips `rounded-full`.** No `rounded-[Npx]`: it ignores the tenant's setting.
- Depth from the `--shadow-*` ramp only. Cards sit on the page with a border and the lightest shadow. **No card inside a card.** No glass, glow or gradient text.

---

## 5. Components: reuse first

Order of choice: (1) a kit component, (2) another screen's component that already does this, (3) a Base UI primitive styled with tokens, (4) a new shared component, only when two screens need it. Never a one-screen copy of a kit part.

| Need | Use |
|---|---|
| Page top | `PageHeader` (icon tile from `PageIcon.tsx`) |
| Surface | `Card`, `CardHeader`, `CardBody` |
| A figure | `Stat` or `KpiTile` (+ `Sparkline`, `MiniBars`) |
| Views of one page | `Tabs` (real tabs: role, selected state, arrow keys) |
| Narrowing a list | `FilterBar`, `FilterSearch`, `FilterChip` |
| Rows and columns | `DataTable` |
| Detail beside a list | `Drawer`; on phones `BottomSheet` |
| History | `Timeline` |
| A state | `StatusPill` |
| Nothing to show | `EmptyState` |
| Loading | `Skeleton` in the shape of the content |
| Buttons | `.haip-btn-primary`, `.haip-btn-secondary` |
| Icons | `lib/icons.tsx` only. No sparkles, wands, robots, chips, brains, or emoji (guard: `noAiIcons.test.ts`) |
| People | `crm/UserAvatar`, `crm/GuestAvatar` |
| Call and WhatsApp | `useContactChoice`. Never a `tel:` or `wa.me` link |
| Business-type words | `useSegment()`. Never "villa", "caravan" or "room" typed into a screen |

PROPOSED, to build once and then use everywhere (each is a gap measured in the audit): a shared **Button**, **Field** (label, hint, error), **Input / Select**, and **Dialog** (on Base UI). Until they exist, new code uses the closest existing one and does not add another variant.

Every control has all its states: default, hover, keyboard focus, pressed, disabled, loading, error.

---

## 6. Navigation

- `components/layout/nav.ts` is the only navigation model. Who sees what is decided there and nowhere else.
- Desktop: the deep-green rail with the area's pages beside it, and the command bar. Phone: header, bottom bar with the raised Now button, menu sheet.
- A page reachable on desktop is reachable on the phone. Every route has an icon and a phone label.
- A screen never draws its own second sidebar. Sub-views are `Tabs` or `SectionNav`.
- Role and permission only hide or show. A restricted figure reads "restricted", never 0.

---

## 7. Dashboards

- One question per dashboard, answered in the first row. At most one row of tiles above the fold; a second row needs a reason.
- A tile: label in sentence case, the figure, its unit and period, and at most one comparison. No comparison against an empty period. No `-100%`. No bare dash as a second line: say why ("no target set") or leave it out.
- One colour per area (leads, calls, bookings and money). The accent only on what is late or owed.
- A chart only when the shape answers the question faster than a number. Otherwise a number.
- Home Overview must fit one screen at 1280×800 and 390×844 (existing rule; measure before changing spacing).

## 8. Tables and charts

**Tables**
- `DataTable`, not a hand-written `<table>`. If it lacks something (a total row, a marked row), extend `DataTable`.
- Text left, numbers right with tabular figures. Money as ₹ with lakh / crore grouping. Dates day-month-year, times IST (the workspace's zone).
- Column heads: 12px, sentence case, sticky. Units in the head, not repeated in every cell.
- An empty cell is blank or a short word, never a decorated zero. A column that is empty for every row is hidden.
- Long lists: mark today or the current row, fold what is empty or in the future, keep totals visible.
- A row that opens something is a real button or link with a visible focus state.
- Density: comfortable by default, compact where people scan many rows (Accounts, reports).
- The table scrolls inside its own box. The page never scrolls sideways.

**Charts**
- Follow the `dataviz` method for the chart type; colours from `--viz-*` and `--haip-dom-*` only.
- Axis and legend labels in words, with the period. Every chart has a text equivalent (the table or a one-line summary).
- Colour is never the only way to tell two series apart.

## 9. Forms, dialogs, sheets

- Label above the field, always visible. Placeholder is an example, never the label.
- Errors next to the field, saying what is wrong and how to fix it. The form keeps what was typed.
- One primary button per form, named for what it does ("Save target", not "Submit").
- Inline edit beats a dialog; a `Drawer` or `BottomSheet` beats a dialog; a dialog only for a decision that must interrupt (delete, send, pay).
- Destructive and money actions confirm, in plain words, with the amount and who is affected.
- Personal data stays masked until the logged reveal.
- Dialogs and sheets trap focus, close on Escape, return focus to what opened them.

## 10. Five states on every screen

Loading (skeleton, no spinner in the middle of content, no layout jump when data lands) · Empty (says what belongs here and offers the one next step) · Error (what failed, a retry; 404, 403, 401 and "could not load" are different messages) · Partial (some data, some restricted or missing) · Worst case (a 300-character name, 500 rows, a ₹ crore figure, no network).

## 11. Responsive

- Checked at 375, 768, 1280 and 1440 wide. Nothing scrolls sideways at 375.
- Below 768px the main work screens render their own phone component (`components/*/phone/`), built from `CompactRow`, `ChipRow`, `BottomSheet`. Rows, not cards. One top row and one thin line; filters in a sheet.
- Tap targets at least 44px on touch. Inputs at least 16px. No hover-only control.
- Accounts is desktop-first: no phone layouts are designed for it (owner's rule).
- Layout changes by breakpoint and container query, not by fluid type.

## 12. Accessibility

WCAG 2.1 AA is the floor: contrast as in section 2; every control reachable and operable by keyboard with the global focus ring; real roles (tab, dialog, table head scope); every icon-only button has a name; a status is announced in words; motion respects reduced-motion; text can be zoomed to 200% without loss.

## 13. Motion

- Motion explains a state change or it is removed. Purpose must be one of: feedback, state change, where something came from, avoiding a jump.
- **How often decides.** Used all day (keyboard actions, command palette, list navigation, tab switches, hover): no animation. Occasional (drawer, sheet, dialog, toast): yes, short.
- One curve and one default duration, from the tokens: `cubic-bezier(0.23, 1, 0.32, 1)`, 160ms. Press feedback 100 to 160ms; menus 150 to 250ms; drawers, sheets and dialogs up to 300ms. Exit faster than enter.
- Transform and opacity only. Name the properties; never `transition-all`. Never from `scale(0)`. Hover changes colour only.
- No entrance animation when a page loads, no staggered lists, no scroll effects, no confetti on data screens.
- Anything that opens can be closed mid-way without a jump.

---

## 14. Rules for the four resources

| Resource | Allowed for | Not allowed for | How |
|---|---|---|---|
| **Impeccable** | Leads on app screens, in its Operate mode: `critique` before, `layout` / `typeset` / `clarify` / `adapt` / `harden` during, `audit` after | `bolder`, `delight`, `overdrive`, a new "visual world", replacing the look. Its automatic hook stays off | Run `impeccable context` once per session; read `craft-floor.md` before an edit; its "brief wins" rule means this standard wins |
| **Emil Kowalski skills** | Motion decisions and control feel (`emil-design-eng`, `animate`, `gestures`, `interrupt-ui`), worst-case data (`break-ui`, local stack only), `fix-layout-shift`, `mobile-native`, `remove-animations` | Adding motion to all-day surfaces; new curves or durations outside the tokens; a "worst case" switch in shipped code | `/review-animations` and `/prototype` are started by the owner, not by a session |
| **Taste Skill** | The public marketing site and client websites | **Any app screen** | Only with its gate runnable (needs a Chromium browser); the no-AI-icons rule and the `.site` styles still win |
| **Canvas UI** (github.com/DavidHDev/canvas-ui: WebGL / WebGPU effects; a component library, not a skill; not installed) | HAIP's own marketing site only: at most one effect per page, owner-approved each time, from its Universal group or with a tested fallback, switched off under reduced-motion, never over text people must read | **Every app screen** (`PRODUCT.md`: no WebGPU or heavy effects on data screens). Client websites. Its glitch, ASCII, glyph-rain and decrypt effects anywhere (they read as "AI") | A component is copied in with the shadcn command only after the owner's yes; `three` is a new dependency and needs its one-line reason; check on an Android phone and in Safari before shipping. The owner's mock-up canvases are a different thing and keep their role |

Also: `frontend-design` never on existing app screens. One critique tool per review (Impeccable), one place for the rules (this file). No skill is installed, updated or given hooks during design work.

**Honest reporting.** A skill is "used" only if it was invoked or its `SKILL.md` was read in that session, and the report says which. A browser check is claimed only with a capture or a measured value. No invented data on any screen or capture.

---

## 15. The protocol for any design work

1. **Name the screen type** (dashboard, table, form, all-day work screen, phone layout, marketing).
2. **Pick the skills** from section 14 and the hierarchy in the audit. Say which.
3. **Read** this file, `PRODUCT.md`, the skill's own instructions, and the relevant Next.js guide in `frontend/node_modules/next/dist/docs/` before writing code.
4. **State the direction in two lines**: the user's question on this screen, and what changes.
5. **Reuse**: list the kit parts to be used. A new shared part needs a reason.
6. **Build in the existing structure**: tokens, kit, `nav.ts`, `useSegment()`, the phone component pattern. No change to data, API, permissions, database or sign-in in a visual pass.
7. **Motion** only where section 13 allows.
8. **Run the app** and look at it in a real browser, at 1440 and 375, with real demo data, logged in as the role that uses it.
9. **Review**: Impeccable `critique` and `audit`; worst-case data on the local stack.
10. **Fix** what the review found.
11. **Check nothing else moved**: type check, the tests for the changed files, and a look at every other place the changed component is used.
12. **Report**: before and after captures, skills actually invoked, components changed, what was checked in the browser, what was not.

Broad changes (more than one screen, a kit component, a token) wait for the owner's yes.

---

## 16. Acceptance: a screen is done when

- [ ] It answers its user's question in the first row.
- [ ] Colours, radius and shadows come only from tokens; no new inline style, hex, or raw colour class.
- [ ] Type uses the scale; no capitals for labels; Fraunces only in headings.
- [ ] Built from the kit; no hand-written table, tab strip, or overlay.
- [ ] The accent appears only on what needs attention.
- [ ] Every number has a unit and a period; nothing is compared with nothing.
- [ ] Loading, empty, error, partial and worst-case all look right.
- [ ] 375px: nothing scrolls sideways, targets 44px, inputs 16px. 1440px: no stretched or orphaned blocks.
- [ ] Keyboard: every control reachable, focus visible, roles correct. Contrast AA.
- [ ] Motion follows section 13 and stops under reduced-motion.
- [ ] It looks right in a second workspace: another brand colour and radius, another business type (words from `useSegment()`), a role with fewer permissions.
- [ ] No hydration warning in the console.
- [ ] Before and after captures are attached, with what was not checked.

PROPOSED enforcement (the project has no lint): small guard tests in the style of `noAiIcons.test.ts`, each with a list of today's offenders that may only shrink: no new inline style, no hex in components, no `uppercase` on labels, no `transition-all`, no hand-written `<table>` outside `DataTable`, no `rounded-[Npx]`.

---

## 17. Decisions the owner needs to make

1. Canvas UI: confirm it stays off app screens and client websites, and say whether you want one effect tried on the marketing site.
2. Approve the type scale (section 3) and the shared Button / Field / Input / Dialog (section 5).
3. Where this file lives (root `DESIGN.md` recommended) and retiring the old `docs/DESIGN.md` text.
4. Dark mode: ship evergreen in dark, or state that dark is not supported for now.
5. Approve the guard tests (section 16).
6. Go-ahead for the one-screen experiment on Targets.

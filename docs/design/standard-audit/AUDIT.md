# HAIP design skills audit and frontend assessment

**Date:** 16 Dec 2026 · **Status:** first deliverable, for the owner's review. Nothing in the app was changed.
**Draft standard:** `docs/design/HAIP_DESIGN_STANDARD_DRAFT.md` · **Captures:** this folder.

How to read the evidence words: **read** = I opened the file this session. **ran** = I ran the command and saw its output. **not run** = named only, nothing claimed from it.

---

## 1. Skill installation and invocation audit

| Resource | Installed | Exact name / how to start it | Loaded this session | What it is for | Missing pieces | Fit for HAIP |
|---|---|---|---|---|---|---|
| **Canvas UI** (github.com/DavidHDev/canvas-ui, link from the owner 16 Dec) | **No.** It is a component library, not a Claude skill. No `components/canvasui/` folder in `frontend/` or `sites/`, no `@canvas-ui` registry in `frontend/components.json`, no `three` or `vgpu` package, no shadcn MCP set up | Not invoked like a skill. A component is copied into the repo with `npx shadcn@latest add @canvas-ui/<name>-react` (source lands in `components/canvasui/`). Optional: `npx shadcn@latest mcp init --client claude` lets a session browse and add components | **read**: the repository README in the browser. Nothing installed, nothing run | 38 visual effects drawn with WebGL or WebGPU: fluid, fire, glass, glitch, particles over a live page ("Live HTML"), and stand-alone scenes such as a chrome or glass logo and paper / linen surfaces ("Universal") | to use it: the copy step above; `three` for the object effects (a new dependency); the full Live HTML effect needs Chrome 157+, other browsers and **all Android phones get a fallback** | **Never on app screens. Possible for one moment on HAIP's own marketing site.** See section 3, rows 11-12 |
| **Emil Kowalski skills** | Yes, 22 skills in `~/.claude/skills` (13 Dec) | `emil-design-eng` is the core one. Others: `animate`, `choreograph`, `gestures`, `animation-performance`, `animation-vocabulary`, `apple-design`, `break-ui`, `fix-layout-shift`, `interrupt-ui`, `mobile-native`, `improve-animations`, `find-animation-opportunities`, `remove-animations`, `ask-sonner`, `animate-expo`, `write-swift`. **Only you can start** (typed as `/name`): `ask-emil`, `prototype`, `pick-ui-library`, `review-animations`, `learn-taste` | **read**: `ask-emil` in full; `emil-design-eng` motion decision rules and review checklist (not the whole file). The rest: descriptions only. None invoked | motion decisions, component feel (press, hover, popover origin), worst-case data, layout shift, phone feel | none for the guidance. `ask-sonner` does not apply (HAIP has its own toast), `animate-expo` and `write-swift` do not apply (Android apps are Kotlin) | **Good, in a supporting role.** Its motion numbers already match HAIP's token (160ms, the same ease-out curve) |
| **Impeccable** | Yes, v4.13.8, `~/.claude/skills/impeccable`; its engine is at `~/.impeccable/bin` (13 Dec) | `impeccable` · `/impeccable <command> <target>`; commands include `critique`, `audit`, `layout`, `typeset`, `clarify`, `adapt`, `harden`, `polish`, `document`, `shape` | **read**: `SKILL.md` in full, `operate.md`, `craft-floor.md`, the opening of `critique.md`, `audit.md`, `document.md`. **ran**: `impeccable context`. **not run**: `critique`, `audit`, `detect` (they belong to the experiment step) | design direction, critique with a score, accessibility / performance / responsive audit, a mode for app screens ("Operate") | (a) it looks for `DESIGN.md` at the project root and finds none, so it reports the look as "undocumented"; HAIP's is at `docs/DESIGN.md`. (b) its automatic check after each edit is off (matches the project's 11 Oct decision). (c) no git in this folder, so its "changed files" check needs the file names passed by hand | **Best fit to lead on app screens**, in Operate mode only |
| **Taste Skill** | Yes, v2.5.1, folder `taste-skill` | skill name `design-taste-frontend`, listed as `taste-skill` · `/taste-skill` | **read**: front matter, the nine house rules, section 1, start of section 4, section 6. Not its 22 reference files. Not invoked | company websites and landing pages only | needs Node 22+ (present, but only inside `~/.haip-tools`) and Chrome, Edge or Chromium for its checker and finish gate: **no such browser found in `/Applications`**, so its gate cannot run here | **Marketing site and client websites only. Never app screens** (see section 3) |

Impeccable init: **done**. `PRODUCT.md` exists at the project root (11 Dec) and `impeccable context` loaded it. What is missing is a root `DESIGN.md`.

A newer Impeccable (v4.13.16) is available. Update now? It runs `npx impeccable update`. (Not run. It only takes effect in a later session.)

Other design skills on this machine that overlap with the four: `frontend-design`, `design-critique`, `design-system`, `accessibility-review`, `ux-copy`, `design-handoff`, `dataviz`. The decisions log (12 and 17 Oct) also names `ui-ux-pro-max`, `shaders` and Replica: **those are not on this machine.**

Config files checked: `~/.claude/CLAUDE.md` (only the ponytail rule), `~/.claude/settings.json` (one plugin, claude-mem), project `.claude/` (only `launch.json`), project `CLAUDE.md` (UI rules, no skill rules), `frontend/AGENTS.md` (read the Next.js docs in `node_modules/next/dist/docs/` before writing code). **No file tells a session which design skill to use when.** That is the gap the standard closes.

### Open questions
1. ~~What is "Canvas UI"?~~ Answered 16 Dec: the library at github.com/DavidHDev/canvas-ui. It is separate from the claude.ai design canvases used for owner mock-ups; those keep their role. I installed nothing. Licence: MIT + Commons Clause (free in your own projects; it may not itself be sold). If an effect were ever offered inside the paid website builder, check that clause first.
2. Should the Taste Skill gate be made runnable (needs a Chromium browser installed)? Only worth it if marketing-site work is planned.

---

## 2. Frontend architecture assessment

Stack (**read** `package.json`): Next.js 16.2.6 App Router, React 19, Tailwind 4, Base UI, lucide + heroicons through `lib/icons.tsx`, recharts, framer-motion, vitest. 709 `.tsx` files, 126 pages (93 under `/dashboard`).

### What is already strong
- **One colour source with a tenant override.** `globals.css` holds the Resort evergreen tokens; `brandTheme.ts` writes `--brand-primary` / `--brand-radius` per workspace. 215 `--haip-*` tokens. **Zero** raw Tailwind grey classes in the app.
- **A real kit**, used by 255 files: `Card`, `Stat`, `KpiTile`, `Tabs`, `FilterBar`, `DataTable` (sticky header, density, loading / empty / error built in), `Drawer`, `BottomSheet`, `Timeline`, `PageHeader`, `EmptyState` (101 files), `StatusPill`, phone rows.
- **One navigation model** (`nav.ts`), **one place for business-type words** (`segments.ts`), phone layouts for five areas, a global keyboard focus ring, reduced-motion handling, one motion token (160ms, strong ease-out).
- Owner rules have a guard test (`noAiIcons.test.ts`).

### Gaps (measured, `grep` over `frontend/src`)
| # | Finding | Evidence |
|---|---|---|
| 1 | **The written standard is out of date and split.** `docs/DESIGN.md` still describes sea green + coral, Onest and a top bar. The live app is evergreen, Inter + Fraunces, a left rail. The decisions log stops at 29 Nov; the 13 Dec evergreen decision is only in `CLAUDE.md` and a CSS comment. `PRODUCT.md` says Jade calls go through Acefone (now Mcube) | files read |
| 2 | **No type scale.** 16 one-off pixel sizes | 13px ×792, 14px ×525, 12.5px ×445, 11.5px ×428, 11px ×360, 12px ×321, 13.5px ×292, 15px ×223, plus `text-xs` ×1,334 and `text-sm` ×1,326 |
| 3 | **No shared button, input, select, field or dialog.** Each screen builds its own | 2,116 raw `<button>`; 290 uses of `.haip-btn-*`; 38 own Modal / Sheet / Dialog files; 36 files build their own full-screen overlay; two separate `Field` components |
| 4 | **Most tables bypass the kit** | 39 files hand-write `<table>`; 12 use `DataTable` (Accounts, Reports, Messaging analytics are the hand-written ones) |
| 5 | **Inline styles**, which the project rule forbids for new code | 1,096 in 98 files. Worst app files: `inbox/channel-manager` 67, `reports/TargetsPanel` 57, `properties` 50 |
| 6 | Leftover fixed colours | 47 raw Tailwind colour classes; about 480 hex values outside tokens, mostly the old `(marketing)` pages |
| 7 | **Extra token vocabularies per module** | `--ibx-`, `--clx-`, `--lx-`, `--home-`, `--viz-`, `--chart-`, `--y-`, `--mkt-`; 118 `!important` |
| 8 | Corner radius drift | `rounded-xl` ×960, `rounded-lg` ×633, `rounded-2xl` ×265, plus one-offs `[10px]` `[14px]` `[20px]` that ignore the tenant's radius |
| 9 | Motion drift | 49 `transition-all`; several `120ms ease` literals beside the token |
| 10 | **Dark mode status is unclear.** `PRODUCT.md`: "nothing ships without both". The evergreen CSS comment: "light mode only" | needs an owner decision |
| 11 | **Nothing enforces the rules.** ESLint cannot run (no config); the only guard is the icon test | project `CLAUDE.md` |

### Found in passing (not fixed; outside this task)
- **Hydration mismatch on every page**: the theme button renders "Theme: System" on the server and "Theme: Light" in the browser (console error seen on `/dashboard/targets`, component `ThemeToggle` in the command bar and phone header).
- Five empty stray files in `frontend/src`: `'`, `,`, `20`, `a`, `dvh`.

---

## 3. Skill conflicts and overlaps

| # | Conflict | Resolution |
|---|---|---|
| 1 | **Taste Skill vs app screens.** Its house rules (one section per screen, a hero entrance on every page, cards lift on hover, photos zoom, big scenes) are the opposite of a dense work tool, and of `PRODUCT.md` ("not a marketing page") | Taste Skill is allowed only on the marketing site and client websites |
| 2 | **`frontend-design` vs the owner's chosen look.** It asks for a new, distinctive identity with aesthetic risk | Never on existing app screens. The look is Resort evergreen |
| 3 | **Impeccable craft floor vs Emil on motion.** Craft floor: "one authored moment", use blur and clip-path. Emil: transform and opacity only, no animation on things used many times a day. Impeccable's own Operate guide: 150-250ms, state changes only, no page-load sequences | On app screens Emil's frequency rule and Impeccable Operate win. "Authored moments" are for marketing pages |
| 4 | **Emil "stagger items that appear together" vs Operate "no orchestrated loads"** | No stagger on data screens |
| 5 | **Impeccable bans a bar down one side of a rounded box.** HAIP's calendar uses a terracotta left edge for money due (owner-approved, taught to owners) | Impeccable's own rule is "the brief wins": HAIP keeps it. No new uses |
| 6 | **Impeccable "one font family is often right" vs Inter + Fraunces** | Keep both (owner's pick). Fraunces only for page and section headings; never buttons, labels, table cells or numbers in tables |
| 7 | **Impeccable warns against the "big number + small label" tile row.** HAIP's Home and reports use stat tiles | Allowed where the number is the answer to the owner's question, says its period, and is real data. Not as decoration |
| 8 | **Impeccable's automatic hook vs the 11 Oct project decision** (no third-party program running after every edit) | Hook stays off. Run its check by hand at review time |
| 9 | **`break-ui` adds a "Demo data / Worst case" switch to the screen** vs the "no fake data" rule | Use it only on the local stack; the switch never ships |
| 10 | **Ponytail (smallest change) vs Impeccable "finish the job, commit"** | They agree on app screens: reuse the kit first. A new shared component only when two screens need it |
| 11 | **Canvas UI vs `PRODUCT.md`** ("no WebGPU or heavy effects inside data screens", "fast beats pretty") and vs the motion rules (state changes only). Its Live HTML effects wrap a whole page in a canvas; Android, where agents work and the Calls app runs, only gets the fallback | **Banned on every app screen**, including login, empty states and Home |
| 12 | **Canvas UI vs Taste Skill and the owner's no-AI-look rule.** Taste Skill allows shader scenes only on software pages, never on a guesthouse or villa site. The glitch, ASCII, glyph-rain and decrypt effects read as "AI / tech" | Allowed only on HAIP's own marketing site, at most one effect per page, from the Universal group (works in every browser) or with a tested fallback, off under reduced-motion, never over text people must read. **Not on client websites.** Each use is an owner decision |

**Overlaps: one tool per job**
- Critique of a screen: Impeccable `critique` (not also `design-critique`).
- Accessibility, performance, responsive: Impeccable `audit`; `accessibility-review` only when a dedicated WCAG report is asked for.
- Motion review: `review-animations` (you start it) for a change that touches motion; otherwise none.
- Writing the system down: **one file**. Impeccable `document` would write a second `DESIGN.md`; `learn-taste` also writes there; `design-system` documents components. All must write into the one HAIP standard.
- Chart choices: `dataviz` method with HAIP's own `--viz-*` and `--haip-dom-*` colours.

---

## 4. Recommended hierarchy

**Who wins when sources disagree:** owner decisions (`CLAUDE.md`, decisions log) > the HAIP design standard > `PRODUCT.md` > any skill. Skills advise; they never change the look.

| Kind of screen | Leads | Supports | Never |
|---|---|---|---|
| Dashboards, reports, Accounts, tables, settings, forms | **Impeccable, Operate mode** | `emil-design-eng` (control states), `break-ui`, `fix-layout-shift`, `dataviz` | Taste Skill, `frontend-design`, Impeccable `bolder` / `delight` / `overdrive` |
| All-day work screens: Inbox, Leads, My day, Calls | **Impeccable, Operate mode** | Emil's frequency rule (no animation on what is used all day), `remove-animations`, `interrupt-ui` | same |
| Phone layouts (below 768px) | Impeccable `adapt` | `mobile-native`, `gestures` (sheets), `interrupt-ui` | same |
| Any motion in the app | **Emil** (`animate`, then `review-animations`) | HAIP motion tokens set the limits | new easing curves or durations outside the tokens |
| A new screen with an open design question | **Owner mock-ups on a design canvas; the owner picks; build the whole module from it** | `/prototype` only when the owner asks for in-app versions | building before the owner picks |
| Marketing site, `/assess`, case studies | **Taste Skill** (if its gate can run), else Impeccable Persuade mode | `ux-copy`; **Canvas UI** for at most one effect per page, owner-approved (section 3, row 12) | AI-looking icons; anything that breaks the `.site` styles |
| Client websites (`sites/` app, site blocks) | Taste Skill principles for starters and blocks | server-side AA palette check always wins | one client's words or style in code; Canvas UI effects |
| Yaad | Same rules, its own Mango tokens (`--y-*`) | | |
| PDFs and emails | Not covered by these skills | the standard's money, date and wording rules | |

---

## 5. The proposed standard

Written as a draft, not applied: `docs/design/HAIP_DESIGN_STANDARD_DRAFT.md`. It also holds the step-by-step protocol for design work and the acceptance checks.

---

## 6. Screen chosen for the controlled experiment: Targets

`/dashboard/targets` (Reports > Targets; owner and manager; `components/reports/TargetsPanel.tsx`, 506 lines, also embedded in Reports > Calls & team).

**Why this one:** one file, one route, read-only use of the API stays as is, no other session is working on it, and it holds every piece the standard covers: stat tiles, tabs, a dense table, an inline form, empty and loading states, and a phone view. It is also a screen where the look is clearly behind the kit.

**Captures as it is now** (local stack, demo workspace `demo-caravans`, owner login, 16 Dec 2026; taken in the built-in browser):
- `targets-before-desktop-1440.png` (1440×900 viewport) · `targets-before-desktop-rows.png` · `targets-before-desktop-agents.jpg` · `targets-before-desktop-portfolio.png`
- `targets-before-phone-375.jpg` · `targets-before-phone-375-table.jpg` (375×812)

Limit: the desktop captures are 800 pixels wide, because the browser pane scales a 1440 viewport down. Layout is true to 1440; fine detail is soft.

### Weaknesses (each seen in the browser or measured there)
1. **The one job of the page is hidden.** The banner says "Enter a monthly figure below", but there is no field. The control is the word "Set" with a small pencil inside a tile: 50×28px on desktop, no label for screen readers beyond "Set".
2. **Numbers shown against nothing.** With no target set: "Target till date" is `0` on all 31 rows, days 1-11 carry a green `+0` pill, days 13-16 show a surplus of `+45,95,940`, while the Variance tile says `+0 · no target`. The page disagrees with itself and breaks HAIP's own honest-numbers rule.
3. **The attention colour is spent on a setup hint.** Terracotta is reserved for late and money due; here it frames "no target set". Green "good" pills mark zeros.
4. **Money has no ₹ sign and no period note** on tiles or columns; the "Picked up" tile's second line is a bare dash; the Agents total shows target `0`.
5. **12 labels in capitals** (4 tiles, 8 column heads) against the sentence-case rule.
6. **The table does the work a small chart should.** "Am I on pace?" needs reading 31 rows: 11 empty, 15 future rows greyed to 45% opacity (below readable contrast), today not marked, header not sticky, no row or column scope for screen readers.
7. **Tabs are plain buttons** (no tab role or selected state), a different control from the Reports tabs one click away. "Portfolio" with a house icon is shown in a caravan workspace (segment words not used).
8. **Phone (375px):** the 8-column table is 720px wide inside a 325px card, so 2.5 columns show and the rest scrolls sideways inside the card; about 2,400px of rows; the Ask HAIP button sits on top of the fourth column.
9. **Code:** 57 inline styles (210 styled elements on screen), no kit imports, a hand-written table, and the month name uses the browser's locale instead of the workspace's.

What passed: no text below 4.5:1 contrast among normally rendered text, numbers are tabular, tap targets are 44px on the phone, the page itself does not scroll sideways, heading uses Fraunces once.

### Proposed scope of the experiment (waits for approval)
Looks only, inside `TargetsPanel.tsx`: rebuild from `Stat`, `Tabs`, `DataTable`, `EmptyState`; make "set a target" a visible field with a button; show variance only when a target exists; sentence-case labels with ₹ and the period; mark today, fold empty and future days; a phone layout that shows day, pick-up and running total. No API, permission, database or auth change. Skills that would actually be invoked: Impeccable `critique` before and `audit` after, `emil-design-eng` for the edit control's states, `break-ui` on the local stack only. Before and after captures at 1440 and 375.

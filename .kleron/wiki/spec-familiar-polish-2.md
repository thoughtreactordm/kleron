---
title: 'Spec: Familiar Polish — Voice, Avatars, Rail, Library & Playbook Memory'
created: '2026-12-11T00:35:00.000Z'
updated: '2026-12-11T16:55:00.000Z'
---
# Spec: Familiar Polish — Voice, Avatars, Rail, Library & Playbook Memory

**Status:** Draft — Design Locked, 2026-12-11.  
**Source:** [[0-29-0-bug-fixes-tweaks-and-qol]] (Enhancements → More Familiar Polish).  
**Related:** [[spec-familiar-conversational-feed]], [[spec-familiar-avatar]], [[spec-familiar-squad]], [[spec-settings-squad]], [[spec-artifacts]], [[spec-hub]].

---

## 1. Why

Even after WS54 ([[spec-familiar-conversational-feed]]), five concrete rough edges remain:
1. **Still feels like sharing info cards, not chatting:** Job completion lines and Squad prompts still produce report-style headers and prominent metadata badge strips rather than natural teammate messages with quiet receipts.
2. **Small avatars look blurry/pixelated:** Across the 31 `<FamiliarAvatar>` tags (24 files), two compounding issues make small avatars read poorly: (a) **14 call sites explicitly pass `:badge="false"`** — including `FamiliarTile.vue:46` (`30px`), `HubSquadRow.vue:29` (`20px`), `ParkedJobsPopover.vue:35` (`20px`), `SquadResumeModal.vue:21` (`24px`), `FamiliarPeek.vue:12` (`28px`), and `FamiliarThreadPopover.vue:68` (`30px`) — bypassing the `size <= 32` circular crop and shrinking the full 108×108 silhouette down; and (b) `avatar.css:12–21` applies a 3D `perspective()` + `rotateX`/`rotateY` transform to **every** `svg.fam` unconditionally (`260px`, and `220px` for badges), causing Chromium to rasterize the SVG as a 3D layer and soften thin strokes at small sizes.
3. **Spaces side rail is cramped:** `SpacesStrip.vue` (`w-13` / 52px) renders `FamiliarTile` at `30px` with `:badge="false"` (`FamiliarTile.vue:45–46`) and `:gaze="160"`, so the uncropped head shrinks inside the 30px box and blurs under the 3D transform, reading smaller and fuzzier than `SpaceTile` icons.
4. **Familiars can't curate a persistent Library:** Familiars can call `kleron_wiki_create` / `kleron_create_artifact`, but they have no concept of "my managed docs & artifacts" — so they create duplicates, can't track living briefs/playbooks across sessions, and users have nowhere to browse a Familiar's body of work.
5. **Autonomous `SquadMemory` notes overlap Playbooks, `AGENTS.md`, and Library while introducing drift:** The 50-entry markdown note store (`~/.kleron/familiars/memory/`) has structural failure modes — repo-path keys are never passed by `SquadHost.jobMemory()`, non-card jobs drop all keyed notes, `usedAt` only increments on `kleron_squad_recall` (causing concise one-line rules to be flagged for retirement after 20 jobs), and autonomous end-of-job reflection creates stale clutter outside git. With FP4's Familiar Library covering living docs, `AGENTS.md`/wiki covering repo conventions, and `<id>.md` Playbooks covering per-Familiar behavior, replacing `SquadMemory` with a single shared `you.md` plus approval-gated playbook/doc edit proposals removes an entire redundant persistence layer and eliminates the planned Hub Memory UI redesign ([[spec-settings-squad]] SQ5).

---

## 2. Locked Design Decisions

| # | Area | Decision |
|---|---|---|
| **FP1** | **Conversational voice & softer visual feed** | Rewrite Squad job & thread prompts (`jobBrief.ts`, `squadThreads.ts`) so Familiars reply in natural, concise first-person prose (no status-report templates or robotic headers). Visually soften `SquadJobLine.vue` so the Familiar's message leads cleanly and job metadata (`branch`, `PR`, `N steps`, `Open job chat`) tucks into a quiet, collapsible/muted receipt line underneath. |
| **FP2** | **Crisp small avatars + two-tier rule** | Ship both root fixes together: (1) disable the `perspective()` / `rotateX` / `rotateY` transform (and cursor gaze) whenever `badge` is active or `size < 44`, and add a crisp ring to badges; (2) audit all 31 `<FamiliarAvatar>` tags (especially the 14 sites explicitly overriding `:badge="false"`) under one rule: **large surfaces (`≥ 44px`)** render the full portrait (`badge: false`), **compact surfaces (`≤ 36px`)** render the zoomed circular badge (`badge: true`). Raise `renderAvatar.ts` badge threshold from `≤ 32` to `≤ 36`. |
| **FP3** | **Spaces rail — fix badge & crispness before widening** | Ship FP2's transform + circular badge fix on `FamiliarTile` first and re-judge the 52px rail. Only if it still reads cramped, build the interactive mock (`scripts/mocks/spaces-rail/`) comparing the current `w-13` (52px) with crisp circular badge vs `w-16` (64px) vs `w-18` (72px), and `SpaceTile` visual balance, before changing the production strip width. Widening takes horizontal space from every user. |
| **FP4** | **Hybrid Bot Library** | Each Familiar owns a **Library** covering **both**: (a) **Managed Space Docs** — space Wikis (`.kleron/wiki/`) and Artifacts (`.kleron/artifacts/`) created or claimed by that Familiar (recorded in `squad.db` + lightweight `managedBy` metadata), and (b) **Personal Cross-Space Library** — docs/artifacts owned by the Familiar across spaces under `<userData>/squad/library/<familiarId>/` (or `.kleron/squad-library/`). Surfaced in a **Library** tab on the Familiar's popover/Hub view + MCP tools so Familiars update existing docs in place instead of duplicating. |
| **FP5** | **Shared `you.md` & Playbook Edit Proposals (Retire `SquadMemory`)** | Retire the 50-entry `SquadMemory` store, `kleron_squad_remember` / `kleron_squad_recall`, autonomous end-of-job reflection nudges, and `SquadMemoryList.vue`. Replace with: (a) a single shared **`~/.kleron/familiars/you.md`** ("About you") file always loaded into job briefs and thread steers, (b) **`kleron_squad_propose_edit`** letting a Familiar propose diff-previewed edits to its own Playbook body (`<id>.md`, never frontmatter) or `you.md` — always gated by user approval via a `doc-edit` ask (one-click **Apply** in *Needs you* or inline after **Teach**), and (c) **Library (FP4)** + **`AGENTS.md`/wiki** for living docs and repo conventions. **Jev routing memory** (`squad_routes` / `squadRouteJev.ts`) stays untouched. |

---

## 3. Part A — Conversational Voice & Softer Feed

### 3.1 Prompt & Output Rewrites (`src/main/familiar/squad/jobBrief.ts`, `squadThreads.ts`, `squadThreadsMain.ts`)
- Update `HUB_JOB_RULES`, `READ_ONLY_RULES`, `codeRules`, and `threadSteer`:
  - Instruct Familiars to write their final update (`checkpoint.summary` / Hub brief / reply) as a **short conversational message to a teammate** (2–4 plain sentences or brief prose, leading with what happened / what they found / what needs a call — no `# Summary` banners, no boilerplate `Status: Done` headers, no repeating the card title verbatim).
  - When a job starts or hits a milestone, keep the `started` line understated (only show a quiet live activity pulse when working; fold `started` smoothly into the final conversational reply once done so the thread reads as one message, not "Started X" + "Finished X").
- Update `SquadJobLine.vue`:
  - Lead with the Familiar's conversational prose at full message rhythm (matching `AgentMessage.vue` typography & alignment).
  - Demote the status badge, space chip, branch, PR link, and step timeline into a single **muted inline receipt line** (`text-xs text-dimmed`, borderless, low visual weight — PR link stays primary/clickable, steps stay collapsed behind a subtle `3 steps ▾` link).
  - Remove redundant card-like framing whenever `resultHtml` is present.

---

## 4. Part B — Two-Tier Avatar Rule & Crisp Rendering

### 4.1 `renderAvatar.ts` & `avatar.css` Fixes
- **Fix Chromium 3D-layer blur (the main fix):** `avatar.css:12–21` applies `perspective()` + `rotateX` / `rotateY` (driven by `--lx` / `--ly`) to every `svg.fam`, badges included. Disable the transform and the cursor gaze that sets `--lx` / `--ly` whenever `badge` is active OR `size < 44`, so Chromium paints the SVG as a flat vector layer. Verify by screenshot at 16–30px before and after; if it doesn't visibly sharpen, stop and re-diagnose before touching sizes.
- Add a clean circular ring option (`stroke="var(--line)"` or subtle theme border + soft circular fill backdrop) for `badge` mode so circular icons read with crisp contrast on both light and dark themes (matching the circular mock icons in `avatar-prototype-familiars-v2.html`).
- Raise the `badge` threshold in `src/renderer/src/components/panels/familiar/avatar/renderAvatar.ts:63` from `o.size <= 32` to `o.size <= 36`. The size-based default already exists (`badge` defaults to `true` and is gated by size), so no new prop logic is needed.

### 4.2 Call-Site Audit Matrix

Current sizes verified in code are marked; the rest were not checked. Where the **target** differs from the current size, the change is a layout change for that surface, not a crispness fix — review each one in a screenshot rather than applying it blind.

| Tier | Target Size | `badge` | Surfaces (current → target) |
|---|---|---|---|
| **Hero / Picker** | `52–96px` | `false` | `FamiliarAvatarPicker` (96px), `SquadMeet` (52px, verified — keep), `Chat.vue` empty Familiar state (64px) |
| **Stream & Headers** | `40–48px` | `false` | `AgentMessage` (48px), `SquadJobLine` (48px), `SquadThreadHeader` (44px), `SquadNewFamiliarModal` preview (40px, verified — keep). **Proposed resizes:** `FamiliarThreadPopover` header 30 → 44px, `FamiliarPeek` header 28 → 48px (both verified current sizes; decide per surface). |
| **Compact / Badge** | `16–36px` | `true` | `HubSquadRow` (20px, verified), `HubNeedsYou` (20px, verified), `ParkedJobsPopover` (20px, verified), `HubSquadAsk` (16px, verified), `SquadResumeModal` (24px, verified), `SquadList` (28px, verified), `SquadJobHeader` / `SquadJobStuck` (28px), `SquadRouteCard` (24px), `AgentRunIcon` (24px), `SettingsSquad` (24px), `KanbanCard` / `KanbanListRow` (18–20px), `KleronHandoffWidget` (20px), `@mention` autocomplete (20px) |
| **Spaces Rail** | 30px today (verified) | `false` today (`FamiliarTile.vue:46`) → `true` | `FamiliarTile.vue` inside `SpacesStrip.vue` (see Part C) |

---

## 5. Part C — Spaces Side Rail Mock-First Iteration

- **Gate:** run this only after Part B's transform + circular-badge fix ships on `FamiliarTile`. Removing `:badge="false"` and disabling the 3D transform may make `FamiliarTile` read crisply at the current 52px rail; if so, skip the rest of Part C.
- **Mock deliverable (`scripts/mocks/spaces-rail/`):**
  - Uses existing mock runner (`scripts/mocks/build.mjs`) and real `FamiliarAvatar` + `SpaceMark` components in both light and dark themes.
  - Compares side by side:
    0. Current `w-13` (52px) rail + 30px badge with the transform fix (the baseline)
    1. `w-16` (64px) rail + `44px` full portraits vs `40px` circular badges
    2. `w-18` (72px) rail + `48px` full portraits + scaled `SpaceTile` (`size-12` button / `size-7` `SpaceMark`)
    3. Tooltip, `UChip` badge placement (`working` dot & `needs-you` count), and hover-peek trigger geometry so the rail never feels chunky next to Dockview's edge rails.
- Once the user signs off on the mock, apply the chosen width & tile sizing to `SpacesStrip.vue`, `SpaceTile.vue`, `FamiliarTile.vue`, and `SpacesStripShell.vue`.

---

## 6. Part D — Hybrid Familiar Library (Managed Wikis & Artifacts)

### 6.1 Storage & SQLite Migration (`squad.db` `017`)
- **Migration (`src/main/familiar/squad/sql/017_familiar_library.sql`):**
```sql
CREATE TABLE IF NOT EXISTS familiar_library_items (
  id TEXT PRIMARY KEY,
  familiar_id TEXT NOT NULL,
  scope TEXT NOT NULL,             -- 'space' | 'personal'
  space_id TEXT,                   -- non-null when scope = 'space'
  kind TEXT NOT NULL,              -- 'wiki' | 'artifact'
  ref_key TEXT NOT NULL,           -- wiki slug (space/personal) or artifact id
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Not a table-level UNIQUE(..., space_id, ...): SQLite treats NULLs as distinct
-- in UNIQUE, so personal items (space_id NULL) would never dedupe, and table
-- constraints can't hold expressions. Use an expression index instead.
CREATE UNIQUE INDEX IF NOT EXISTS idx_familiar_library_unique
  ON familiar_library_items(familiar_id, scope, IFNULL(space_id, ''), kind, ref_key);
CREATE INDEX IF NOT EXISTS idx_familiar_library_fam ON familiar_library_items(familiar_id, updated_at DESC);
```
- **Personal cross-space storage:**
  - Personal wikis: `<userData>/squad/library/<familiarId>/wiki/<slug>.md` (same YAML frontmatter format as `WikiService`).
  - Personal artifacts: `<userData>/squad/library/<familiarId>/artifacts/<ulid>-<slug>/` (reusing `ArtifactStoreService` layout & `kleron-artifact://` rendering!).
- **Space-managed docs:**
  - Actual files stay in the space's `.kleron/wiki/<slug>.md` (optional frontmatter `extra.managedBy: familiarId`) and `.kleron/artifacts/<id>/meta.json` (optional `managedBy?: string`).
  - Reconciled lazily on list/open (if a user deletes/renames a space wiki or artifact on disk, the library item updates title or flags `missing` with a one-click cleanup).

### 6.2 Shared Types (`src/shared/familiar/library.ts`)
```ts
export type FamiliarLibraryScope = 'space' | 'personal'
export type FamiliarLibraryKind = 'wiki' | 'artifact'

export interface FamiliarLibraryItem {
  id: string
  familiarId: string
  scope: FamiliarLibraryScope
  spaceId: string | null
  kind: FamiliarLibraryKind
  refKey: string
  title: string
  summary: string
  tags: string[]
  pinned: boolean
  missing?: boolean
  createdAt: number
  updatedAt: number
}
```

### 6.3 MCP Tools & Context Injection (`src/main/kleron-tools/familiarLibrary.ts`)
Exposed to Familiar chats/jobs (auto-allowed for reads; writes inherit existing wiki/artifact gates for space docs, auto-allowed for the Familiar's own personal library):
1. `kleron_familiar_library_list({ scope?, kind?, query? })` — lists items managed by this Familiar.
2. `kleron_familiar_library_save({ scope: 'space' | 'personal', kind: 'wiki' | 'artifact', refKey?, title, body, artifactType?, summary?, tags? })` — creates or **updates in place** if `refKey` matches an existing library item, returning the canonical `id` and `refKey`.
3. `kleron_familiar_library_claim({ scope: 'space', kind: 'wiki' | 'artifact', refKey, summary?, tags? })` — registers an already-created space wiki/artifact into the Familiar's managed library.
4. `kleron_familiar_library_remove({ id, deleteFile?: boolean })` — unregisters from library (optionally deleting personal files; never deletes repo files without explicit approval).
- **Automatic context awareness:** `jobBrief.ts` and `squadThreads.ts` include a compact `## Your Library (N items)` title+key index (capped at top 15 pinned/recent items) so the Familiar always knows what docs it manages and updates them instead of creating duplicates.

### 6.4 Library UI
- **FamiliarThreadPopover.vue & Hub Familiar view:** Add a clean `Chat | Library` segmented toggle (`UTabs`) in the Familiar header.
- **Library view (`FamiliarLibraryView.vue`):**
  - Search + filter pills (`All`, `Wikis`, `Artifacts`, `This Space`, `Personal`).
  - Clicking a **Space Wiki/Artifact** opens it directly in the space's Wiki or Artifact panel (switching/revealing the panel via `resolvePosition`); clicking a **Personal Wiki/Artifact** opens it in an inline reader/Artifact preview or promotes/copies it to the active space's `.kleron/`.
  - Context menu per item: **Open**, **Pin**, **Ask <Familiar> to update**, **Copy to space**, **Remove from library**.
- **FamiliarPeek.vue:** Show a compact `"Library · N docs"` pill when non-empty.

---

## 7. Part E — Shared `you.md`, Playbook Edit Proposals & Memory Retirement (FP5)

### 7.1 Shared `you.md` ("About you") (`src/main/familiar/squad/aboutYou.ts`)
- **Storage:** One plain markdown file at `~/.kleron/familiars/you.md` (no required YAML frontmatter). Created lazily with a short `# About you` starter header the first time the user clicks **Edit file** or accepts a `target: 'you'` proposal.
- **Read & budget:** Async `read()` + synchronous `readCached()` snapshot (same non-blocking event-loop pattern `SquadMemory` used for `threadSteer`). Prompt injection caps at `ABOUT_YOU_MAX_CHARS = 4_000` (~1k tokens) with a clean truncation note if exceeded.
- **Non-destructive one-time migration:** On first load, if `~/.kleron/familiars/you.md` does not exist and `~/.kleron/familiars/memory/you/*.md` contains legacy entries, fold them into `you.md` as markdown bullets (`- <summary>` + indented body when present). Leave `~/.kleron/familiars/memory/` untouched on disk as a backup — never delete legacy user files automatically.
- **Injection:**
  - **Job briefs (`jobBrief.ts`):** Replace `## Memory` with `## About you` (omitted when `you.md` is empty/starter-only). Remove the autonomous `## Before you finish` memory-writing nudge and the 20-job unused-entry retirement list completely.
  - **Hub threads (`squadThreads.ts`):** Replace `Your memory:` with `About the owner:` (from `you.md`). Tell the Familiar concisely: when the owner teaches a lasting preference or workflow rule, call `kleron_squad_propose_edit` (`target: 'playbook'` for this Familiar's behavior, `target: 'you'` for cross-squad owner preferences); for living docs use `kleron_familiar_library_save`; for repo conventions propose an edit to `AGENTS.md`/`CLAUDE.md`.

### 7.2 Playbook & `you.md` Edit Proposals (`kleron_squad_propose_edit`)
- **Tool (`src/main/kleron-tools/squad.ts`, `gate.ts`, `curatedKleronToolNames.ts`):** Replace `kleron_squad_remember` and `kleron_squad_recall` with a single tool `kleron_squad_propose_edit` (gated to squad jobs & Familiar threads):
  - `target: 'playbook' | 'you'` — `'playbook'` targets the calling Familiar's own playbook body (`~/.kleron/familiars/<id>.md`), never its YAML frontmatter (`on`, `triggers`, `agent`, `code`, etc.); `'you'` targets `~/.kleron/familiars/you.md`.
  - `op: 'append' | 'replace'`
    - `append`: appends `content` under `section` (`## <section>`, creating the section at the end of the playbook if absent, or appending to the end of `you.md`).
    - `replace`: replaces an exact existing `find` substring with `content` (empty `content` deletes the matched snippet). Validated at proposal time — if `find` is missing or matches multiple locations, returns a clear tool error so the Familiar can re-read and refine.
  - `summary: string` — required one-line description shown in *Needs you*, thread lines, and chat-app mirrors.
- **Always approval-gated (`SquadAsk` `kind: 'doc-edit'`):**
  ```ts
  | {
      kind: 'doc-edit'
      target: 'playbook' | 'you'
      op: 'append' | 'replace'
      summary: string
      section?: string
      find?: string
      content: string
      before?: string   // concise snippet shown in diff preview (replace)
      after: string     // concise snippet shown in diff preview
    }
  ```
  - Deduplicates open `doc-edit` asks on `(familiar, target, op, section ?? '', content.trim())`.
  - **On Apply (`squadHostAsks.ts`):**
    - `target === 'playbook'`: applies via `SquadRoster.editPlaybook(familiarId, ...)` — splits frontmatter from body, edits body only, re-validates via `parseFamiliarFile`, writes atomically, reloads roster, and broadcasts `squad:changed`.
    - `target === 'you'`: applies via `SquadAboutYou.applyEdit(...)`, writes atomically, updates cache, and broadcasts `squad:changed`.
    - If `replace`'s `find` snippet no longer matches because the file was edited in the meantime, fails cleanly with an actionable error telling the user to open the file or ask the Familiar to re-propose.
  - **Legacy SQLite resilience:** Keep a read-only display fallback in `squadStatus.ts`, `squadAskBatch.ts`, and `squadConnector.ts` for any historical closed `kind: 'memory'` ask rows in `squad.db` so existing installs never error on old rows.

### 7.3 UI & Retirement Cleanup
- **Inline & Hub Ask UI (`HubSquadAsk.vue`, `SquadAskQuickActions.vue`, `squadAskBatch.ts`):**
  - Render `doc-edit` asks with clear target heading (`Update <Name>'s playbook` / `Update About you`), summary line, and a compact inline diff preview (`- before` / `+ after`).
  - Actions: primary **`Apply to playbook`** / **`Update About you`** + **`Dismiss`** (batched: **`Apply all (N)`** / **`Dismiss all`**).
- **Conversational Feed & `Teach` Loop (`SquadFeedbackBar.vue`, `squadFeed.ts`, `AgentMessage.vue`, `liveActivity.ts`):**
  - `Teach` placeholder: `"Tell <Name> what to do differently or add to its playbook…"`.
  - `squadFeed.ts`: replace `memorySaved` with `editProposed` (detecting successful `kleron_squad_propose_edit`) so the reply displays a quiet `Proposed playbook edit` / `Proposed About you edit` chip right above the one-click Apply ask card.
  - `liveActivity.ts`: replace `kleron_squad_remember` / `kleron_squad_recall` matchers with `kleron_squad_propose_edit`.
- **Settings → Squad (`SettingsSquad.vue`, `useSettingsSearch.ts`, `squadListMain.ts`, `preload/domains/squad.ts`, `shared/ipc/contract.ts`):**
  - Remove `SquadMemoryList.vue`, `squad:memory`, `squad:forget-memory`, `SquadMemory.ts`, `memoryFile.ts`, and `squadMemory.test.ts`.
  - Add `squad:about-you-file` IPC (mirrors `squad:domain-file`, ensuring starter `you.md` exists and returning its path).
  - Replace `<SquadMemoryList />` in `SettingsSquad.vue` with a compact Nuxt UI `UCard` **"About you"** with an **Edit `you.md`** button (opens in editor via `useOpenSquadFile`) and a one-line explanation: *"Shared preferences every Familiar reads. Individual rules live in each Familiar's playbook; living docs live in its Library."*
- **Unchanged:** **Jev routing memory** (`squadRouteJev.ts`, `squad_routes` table) remains completely intact.

---

## 8. Proposed Workstream & Card Cut

Suggested Workstream: **WS60 — Familiar Polish 2.0** (integration branch: `ws60/integration` cut from `0-29-0/integration`, card branches `ws60/<slug>`).

| Order | Card | Scope |
|---|---|---|
| 1 (parallel) | **WS60-1: Conversational prompts & softer `SquadJobLine` feed** | `jobBrief.ts`, `squadThreads.ts`, `squadThreadsMain.ts`, `SquadJobLine.vue` + unit/DOM tests |
| 1 (parallel) | **WS60-2: Crisp avatars (disable 3D transform at small sizes) & call-site audit** | `avatar.css`, `FamiliarAvatar.vue` (transform + gaze off when badge or `< 44px`), `renderAvatar.ts` (crisp ring, ≤36px badge), the 31 call sites + tests and before/after screenshots |
| 2 (after 2) | **WS60-3: Spaces side rail interactive mock (only if still cramped)** | `scripts/mocks/spaces-rail/` (52px baseline with transform fix vs 64px vs 72px, full vs badge, light+dark) for user sign-off |
| 3 (after 3) | **WS60-4: Apply signed-off Spaces side rail sizing** | `SpacesStrip.vue`, `SpaceTile.vue`, `FamiliarTile.vue`, `SpacesStripShell.vue` |
| 2 (parallel) | **WS60-5: Hybrid Familiar Library storage, service & MCP tools** | `017_familiar_library.sql`, `FamiliarLibraryService.ts`, `kleron-tools/familiarLibrary.ts`, `jobBrief.ts` / `squadThreads.ts` index injection, IPC + tests |
| 3 (after 5) | **WS60-6: Familiar Library UI (Popover, Hub & Peek)** | `FamiliarLibraryView.vue`, `FamiliarThreadPopover.vue` `Chat | Library` tabs, Hub Familiar view, `FamiliarPeek.vue`, open/promote-to-space actions + DOM tests |
| 4 (after 1, 5) | **WS60-7: Shared `you.md`, `kleron_squad_propose_edit` backend & `SquadMemory` retirement** | `aboutYou.ts` (incl. `memory/you/` migration), `SquadRoster.editPlaybook`, `doc-edit` ask flow & IPC, `kleron_squad_propose_edit` MCP tool, `jobBrief.ts` / `squadThreads.ts` prompt switch, retire `SquadMemory.ts` / `memoryFile.ts` + unit tests |
| 5 (after 7) | **WS60-8: Playbook & `you.md` proposal UI (diff preview, Teach loop & Settings cleanup)** | `HubSquadAsk.vue`, `SquadAskQuickActions.vue`, `SquadFeedbackBar.vue`, `AgentMessage.vue`, `SettingsSquad.vue` ("About you" card replacing `SquadMemoryList.vue`), `useSettingsSearch.ts` + DOM tests |

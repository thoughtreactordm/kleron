# 0.9 — Project & Knowledge Management Layer (PKM) — Design

> Status: **approved design** (2026-06-10). Implementation is broken into individual tasks dispatched per agent capability; this document is the spec. Kanban data layer (Phase 3: `.kleron/` store + `kleron_kanban_*` MCP tools) is already merged.

## Context

Kleron's 0.9 milestone turns the `.kleron/` data layer into a full PM + knowledge feature: a **Kanban Panel** rendering the git-tracked card store, an **agent lifecycle** (card kickoff → worktree → merge → done, swarm dispatch, triage), a **Wiki engine** (`.kleron/wiki/` vault, Obsidian-compatible wikilinks across docs and cards), and a **Wiki Panel** (browser-style read mode + Monaco editing). The Kleron Runtime Adapter (KRA) is the parity layer: agents of any brand interact with the same board/wiki via gated `kleron_*` MCP tools, while the human gets rich UI in panels.

## Locked design decisions

| Area | Decision |
|---|---|
| Wiki root | `.kleron/wiki/` — one git-tracked, Obsidian-openable vault; wikilinks resolve across `wiki/` AND `board/` cards |
| Panels | **New WikiPanel** (browser: tabs + per-tab back/forward history) for all `.kleron/` markdown. **MarkdownPanel stays as-is** (TipTap rich editor) for `.md` files outside `.kleron/`. `useFileOpen` routes by path |
| Wiki rendering | Read mode = markdown-it/Shiki pipeline with custom wiki typography (styled TOC, headings, callouts). **No TipTap in WikiPanel.** Edit mode = embedded Monaco in-panel (toggle) + "Open in Editor" action to EditorPanel |
| Wikilink autocomplete | Monaco completion provider triggered on `[[`, scoped to vault files. Inserts Obsidian alias syntax `[[<filename>\|<title>]]` (valid in real Obsidian, reads clean) |
| Card links | Resolution: wiki filename → card filename → **card title** → ULID-prefix fallback → broken |
| Columns | Defaults become 6: `backlog, blocked, todo, in-progress, in-review, done` (board.json v1→v2 migration, anchor-splice, never clobber custom columns) |
| Triage | `status: 'triage'` (excluded from columns) + `triageKind: bug \| suggestion \| human-verify` frontmatter. UI = collapsible section in Kanban Panel only (no standalone panel in 0.9). Agents create triage via **extended `kleron_kanban_create_card`** (no dedicated tool) |
| Status flow | Agents move cards freely via MCP **except `done`**. Done reached by: (a) Kleron automation on verified worktree merge, (b) human drag (always wins), (c) agent move with explicit `humanInstructed: true` flag — only when the user asked in-conversation, never automatic |
| Worktree discard | Leave card status untouched; unbind + toast |
| Card↔worktree binding | App-local SQLite (`task_worktrees` table in ChatDatabase, keyed by taskId) — never in frontmatter |
| Card popover | Open in Wiki, Pin to Chat (`kanban-card` ContextCard), Kickoff dropdown; bound cards add: Preview-in-worktree ("run"), Merge, Delete worktree, status line |
| Kickoff payload | Task preamble (taskId, title, lifecycle/sign-off conventions) + card body + wikilinked docs expanded 1 level deep (capped) |
| Swarm | "Fire all To Do" → confirm dialog (checkbox card list, agent/effort selector) + concurrency cap (`kanban.swarmConcurrency`, default 3); FIFO queue, excess dispatch as slots free; **always worktree mode, never FAFO**. No overlap analysis in v1 |
| New MCP tools | `kleron_wiki_read/list/search` (auto-allowed), `kleron_wiki_create/update` (gated), `kleron_open_card`/`kleron_open_doc` (gated, drive UI). 15 → ~20 tools |
| Wiki chrome | TOC sidebar w/ scroll-spy, backlinks section, wiki search (panel + palette), broken-link styling with click-to-create |
| DnD | Native HTML5 DnD via new `application/x-kleron-kanban-card` MIME + `useKanbanDnd` composable (follows `src/shared/terminalDnd.ts` pattern). No new dependency |
| Phasing | **C → D → A → B**: Kanban Panel UI → Lifecycle → Wiki Engine → Wiki Panel UI. Branches `0.9/<phase>-<slug>` |
| Standing policy | Every phase ships its palette entries, shortcuts, settings keys (6-touchpoint settings registration incl. `useSettingsSearch.ts`) |

## Verified reuse (do not rebuild)

- **Preview-from-worktree exists**: `stores/previewSessions.ts` `startForWorktree()`; `src/main/preview/PreviewSessionManager.ts` accepts `worktreeId`/`customCwd`; merge/discard already tear down bound sessions → card "run" is a thin call
- **Worktree binding pattern**: chat↔worktree bindings persist in ChatDatabase (better-sqlite3) with SQL migrations under `src/main/services/migrations/sql/` — copy for `task_worktrees`
- **Watcher pattern**: `src/main/services/KanbanWatcher.ts` (chokidar → broadcast) — clone for WikiWatcher
- **markdown-it plugin pattern**: `src/renderer/src/utils/markdownFileRef.ts` — template for the wikilink plugin
- **Monaco model registry**: `acquireModel/releaseModel` (shared with EditorPanel) for WikiPanel edit mode
- **ContextCard type `'kanban-card'`** already exists in `src/shared/contextCards.ts`
- **Gating pattern**: `gateOr()`/`gatedApproval()` in `KleronMcpService.ts` + `KleronMcpInteractionBroker`
- **Palette wiring**: `useKanbanCommands.ts` already has init-board / new-card / open-board-folder

---

## Phase C — Kanban Panel UI (`0.9/c-kanban-panel`)

**Deliverables**: board panel (columns from board.json, DnD, card create/edit, popover, triage section, live `kanban:changed` refresh), schema groundwork.

**Data model** — `src/shared/kanban.ts`:

- `DEFAULT_KANBAN_COLUMNS` → 6 columns; bump `KANBAN_BOARD_VERSION` → 2
- `triageKind?: 'bug' | 'suggestion' | 'human-verify'` on card types; `TRIAGE_STATUS = 'triage'` constant
- `KANBAN_CARD_MIME` drag payload `{ taskId, fromStatus }`

**`src/main/services/KanbanService.ts`**:

- `readBoard()` migration v1→v2: insert `blocked`/`in-review` only if absent, splice relative to existing `todo`/`in-progress`/`done` anchors (fallback: before done), idempotent, atomic write-back
- `triageKind` frontmatter round-trip (omit when undefined); `assertColumn` accepts `triage` as valid status
- Extend `KanbanService.test.ts`: migration (default + customized boards), triage round-trip

**Renderer** — new `src/renderer/src/stores/kanban.ts` (snapshot, `kanban:changed` subscription debounced ~150ms, optimistic move w/ rollback, `cardsByColumn`/`triageCards`/`cardByTaskId` getters). New components under `src/renderer/src/components/panels/kanban/`:

```
KanbanPanel.vue
├── KanbanToolbar.vue          (init-board empty state, filter, Fire-all-To-Do [stub], refresh, open-folder)
├── KanbanTriageSection.vue    (UCollapsible, grouped by triageKind; Accept→column dropdown + Dismiss)
└── KanbanBoard.vue            (h-scroll columns; excludes status='triage')
    └── KanbanColumn.vue       (header + count, collapse/hide toggles, drop zone w/ insertion index, inline +card)
        └── KanbanCard.vue     (title, priority dot, labels, badges; draggable)
            └── KanbanCardPopover.vue  (Edit, Open file, Pin to Chat, Delete; D adds kickoff/worktree; B adds Open in Wiki)
    KanbanCardEditModal.vue    (title/status/priority/labels/body; renderMarkdown preview)
```

- `useKanbanDnd.ts`: HTML5 DnD; human drag may target `done` freely
- Panel registration: `PANEL_METADATA.kanban` in `src/shared/panels.ts` + `PanelHost.vue` map
- Palette/shortcuts: `kanban:open-board`, upgraded `kanban:new-card`
- Pin to Chat → `contextCards` store, type `kanban-card`, metadata `{ taskId }`

**MCP (schema-level, lands here)** — `KleronMcpService.ts`:

- `kleron_kanban_create_card` accepts `status:'triage'` + `triageKind`
- Done-gating: `move_card`/`update_card` reject `status:'done'` with instructive error unless `humanInstructed: true` flag passed (still gated by normal approval)

**Settings**: `kanban.showTriageSection` (true), `kanban.confirmCardDelete` (true)

**Risks**: migration on customized boards (anchor splice + tests); watcher/optimistic-UI flicker (debounce + reconcile by `updated`); order ties from concurrent agent writes (stable sort already exists).

**Verify**: unit (migration, triage); manual — init fresh board, open v1 board → migrates, drag across all columns, agent creates triage card via MCP → appears in section → accept/dismiss, Obsidian still opens cards cleanly, settings-search test passes, `npm run lint && npm run typecheck`.

---

## Phase D — Lifecycle (`0.9/d-lifecycle`)

**Deliverables**: card kickoff + payload assembly, card↔worktree bindings + merge automation, swarm dispatch, triage conventions, `kleron_open_card`.

**Data**: SQLite migration `task_worktrees(task_id PK, worktree_id, conversation_id, created_at)` in ChatDatabase; `TaskWorktreeBinding` type in `src/shared/kanban.ts`.

**Main/IPC**: `task:bindWorktree`/`unbindWorktree`/`listBindings` handlers + preload + `task:bindings-changed` broadcast. **Merge automation** in `worktreeHandlers.ts`/`WorktreeService.ts`: after merge success (post auto-commit fallback), look up binding by worktreeId → `updateCard(taskId, { status: 'done' })` + unbind. Discard → unbind only, leave status, toast. Prune stale bindings against live worktree list on project open.

**MCP** — `KleronMcpService.ts`:

- `kleron_open_card({ taskId })` — gated; `windowBroadcast` → renderer focuses KanbanPanel + highlights card
- Kanban tool descriptions document lifecycle conventions (in-review when work pushed, blocked when stuck, triage kinds, done rules) — mirrors the kickoff preamble

**Renderer**:

- `useKickoff.ts`: new `kickoffCard(card, agent, effort, mode)` — payload = preamble (taskId, lifecycle rules) + card body + wikilink expansion via **injectable resolver (no-op stub until Phase A)**; reuses worktree creation + stream routing; binds taskId→worktree, moves card → `in-progress`. Re-kickoff of a bound card prompts (orphan warning)
- `KanbanCardPopover.vue` gains Kickoff dropdown (mirror AgentsPanel controls) + bound-card actions: Run preview (`startForWorktree`), Merge, Delete worktree (reuse `useWorktreeActions.ts`), worktree status line (joins `stores/worktrees.ts` + `stores/agentRuns.ts`)
- `KanbanCard.vue` worktree badge (bound/running/merge-ready)
- **Swarm**: `KanbanSwarmDialog.vue` (UModal: checkbox list of To Do cards, agent/effort selector, cap display) + `useSwarmDispatch.ts` (renderer FIFO queue, dispatch up to cap, dequeue on run-terminal events from agentRuns; queue badge on toolbar; per-run cancel/skip; queue dies with window — documented). Swarm forces worktree mode
- Palette/shortcuts: `kanban:fire-todo`, `kanban:kickoff-card`

**Settings**: `kanban.swarmConcurrency` (3), `kanban.autoDoneOnMerge` (true), `kanban.moveToInProgressOnKickoff` (true)

**Risks**: merge automation racing watcher (write after merge finality — fine, store refetch handles); binding leaks (prune on open); queue starvation (cancel/skip + failure events); swarm+FAFO collision (forced worktrees).

**Verify**: kickoff card → worktree + in-progress + binding visible; agent → in-review via gated MCP; agent → done rejected, `humanInstructed` passes; merge from popover → auto-done + preview teardown; swarm 5 cards cap 3 → 3 run, 2 queue, dequeue on completion. Unit: binding CRUD, payload assembler (stub resolver), queue logic.

---

## Phase A — Wiki Engine (`0.9/a-wiki-engine`)

**Deliverables**: WikiService (vault CRUD + link index), resolution across wiki+board, search, wiki MCP tools, `kleron_open_doc`, real kickoff link-expansion resolver.

**Shared** — new `src/shared/wiki.ts`: `WIKI_DIR`, `WikiDoc`, `WikiLink`, index/resolve result types, `wiki:changed` channel, **single-source wikilink regex** (`[[target|alias]]`, `[[target#heading|alias]]`).

**Main**:

- `src/main/services/WikiService.ts` (Electron-free, like KanbanService): CRUD under `.kleron/wiki/` (atomic writes, **path-traversal guards confining to vault**, slug-from-title filenames); **link index** over `wiki/**/*.md` + `board/*.md` — forward (outlinks) + reverse (backlinks) maps, incremental per-file updates; resolution precedence: wiki filename → card filename → card title → ULID-prefix fallback (survives title renames) → broken; deterministic collision handling (wiki > board, newest > oldest, ambiguity surfaced in result); simple scored title+content search (no new dep)
- `src/main/services/WikiWatcher.ts`: chokidar clone of KanbanWatcher → incremental index + `wiki:changed`; re-index card titles on `kanban:changed`
- `src/main/ipc/wikiHandlers.ts` + preload: `wikiList/Read/Create/Update/Search/ResolveLink/GetBacklinks/GetIndex` (index returns `{name, title, kind: 'wiki'|'card'}[]` for autocomplete)

**MCP**: auto-allowed `kleron_wiki_read/list/search`; gated `kleron_wiki_create/update` (normalize + assert paths in vault); gated `kleron_open_doc({ path })` → broadcast (falls back to file-open until B ships)

**Kickoff resolver (closes D stub)**: payload assembler resolves each wikilink in card body, reads resolved docs depth-1 (no recursion), caps ~8k chars/doc, ~32k total, truncation markers.

**Settings**: `wiki.enabled` (true), `wiki.autoCreateVault` (false — lazy-create on first write like board), `wiki.kickoffLinkExpansionLimit`

**Risks**: title collisions (deterministic + surfaced); watcher feedback on agent writes (idempotent index, debounced); index scale (incremental from day one); MCP path traversal (guards + tests).

**Verify**: `WikiService.test.ts` mirroring KanbanService tests — CRUD, link extraction (alias/heading), resolution precedence, backlinks, broken links, traversal rejection, incremental update. Manual: vault opens in Obsidian and alias links resolve; agent wiki read (auto) + create (gated); card kickoff expands linked docs with caps.

---

## Phase B — Wiki Panel UI (`0.9/b-wiki-panel`)

**Deliverables**: **new WikiPanel** (separate from MarkdownPanel, which stays untouched): tabs + per-tab history, polished read mode, embedded Monaco edit w/ `[[` autocomplete, TOC, backlinks, search, broken-link click-to-create, `kleron:open-doc`/`open-card` handlers.

**Routing**: `useFileOpen.ts` — `.md` inside `.kleron/` → WikiPanel; outside → MarkdownPanel (unchanged). New `stores/wiki.ts` (tabs with `history: string[]` + `historyIndex` + `mode: 'read'|'edit'`, dirty tracking) + `useWikiPanel.ts` composable (modeled on `useMarkdownPanel.ts`; reuse tab on `findByPath` hit). New panel id `wiki` in `PANEL_METADATA` + `PanelHost.vue`.

**Component tree** (`src/renderer/src/components/panels/wiki/`):

```
WikiPanel.vue
├── WikiTabBar.vue        (tabs, dirty dot, new-doc, middle-click close)
├── WikiToolbar.vue       (back/forward, breadcrumb, search → WikiSearchPopover,
│                          read⇄edit toggle, Open in Editor, TOC toggle)
├── WikiReadView.vue      (renderMarkdown + wikilink plugin; wiki typography CSS:
│   │                      headings, callouts via markdown-it container rule)
│   ├── WikiToc.vue       (right rail, IntersectionObserver scroll-spy h1–h3)
│   └── WikiBacklinks.vue (footer; wikiGetBacklinks; click pushes history)
├── WikiEditView.vue      (Monaco via shared model registry; wikilink
│                          CompletionItemProvider)
└── WikiSearchPopover.vue
```

- **Wikilink plugin** `src/renderer/src/utils/markdownWikilink.ts` (clone `markdownFileRef.ts`): resolved links → interactive spans (click = navigate same tab + push history; ctrl-click = new tab); broken links styled distinctly, click-to-create (wikiCreate then navigate). Resolution from a renderer-side index mirror (`wikiGetIndex`, refreshed on `wiki:changed`/`kanban:changed`) so render stays synchronous; first render before mirror arrives uses neutral "unknown" style, re-render on arrival
- **Monaco completion provider**: registered once (module-level guard), trigger `[`, fires on `[[` prefix, **provide-fn early-returns for non-vault model URIs** (Monaco providers are global per-language); inserts `[[<filename>|<title>]]` with closing `]]` and prefix range replacement
- Dirty edit navigation prompts save/discard (reuse `useDialog.ts` pattern); dirty state derived from Monaco model (shared with EditorPanel via registry)
- Card popover "Open in Wiki" + `kleron:open-doc`/`kleron:open-card` navigate this panel
- Palette/shortcuts: `wiki:open-panel`, `wiki:search` (also a palette search entry), `wiki:new-doc`, `wiki:toggle-edit`, `Alt+Left/Right` back/forward

**Settings**: `wiki.defaultMode` ('read'), `wiki.showBacklinks` (true), `wiki.showToc` (true)

**Risks**: Monaco model sharing with EditorPanel (registry handles; unify dirty source); scroll-spy rebind after Shiki theme re-render; history vs dirty edits (prompt).

**Verify**: open wiki doc → TOC scroll-spy + backlinks; wikilink → card opens, back returns; `[[` autocomplete lists docs + card titles, inserts alias syntax valid in Obsidian; broken link click creates doc; non-`.kleron` `.md` still opens in MarkdownPanel; `kleron_open_doc` from live agent focuses panel. Unit: wikilink plugin parse/render, history logic, completion prefix matching.

---

## Cross-phase

- MCP tool count 15 → ~20; keep descriptions terse (agent context bloat)
- Check `src/shared/adapters/*` capability descriptors when adding tools (D/A)
- Each phase: branch `0.9/<phase>-<slug>`, conventional commits, `npm run lint && npm run typecheck` (+ unit tests) before completion; palette/shortcuts/settings ship in-phase
- Land changes in the main checkout before asking for GUI verification (the app runs via `npm run dev` there); watch for TopMenu.vue/Logo.vue format churn before commits

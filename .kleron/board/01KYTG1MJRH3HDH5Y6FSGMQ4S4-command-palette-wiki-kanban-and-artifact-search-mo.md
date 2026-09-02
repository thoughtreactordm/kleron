---
taskId: 01KYTG1MJRH3HDH5Y6FSGMQ4S4
title: 'Command palette: wiki, kanban and artifact search modes'
status: in-progress
priority: medium
labels:
  - renderer
  - palette
  - wiki
  - kanban
  - artifacts
workstream: WS16
workstreamId: WS16-4
effort: medium
order: 0
created: '2026-07-30T21:49:17.783Z'
updated: '2026-09-02T18:54:10.669Z'
---
**Agent:** _tbd_ (effort: medium) · the PM layer is invisible to the fastest surface in the app.

**Goal:** The palette can find a wiki doc, a kanban card, or an artifact as quickly as it finds a file, and selecting one opens it in the right panel.

### Current state (verified)
- `commandPalette.ts` defines `CommandPaletteMode = 'file' | 'command' | 'terminal' | 'chat'`; `CommandPalette.vue` also handles a `git` mode. Modes are entered by a prefix typed into the search box (`watch(searchTerm, …)` switches mode on prefix).
- `CommandPalette.vue:390` builds `groups` as one **synchronous** `computed` over already-loaded store data (`gitStore.branches.local`, `getRecents`, `agents`, `commands`, `allFiles`). There is **no debounce and no async source anywhere** — that is the structural change this card makes.
- Stores imported today: `useAppStore`, `useChatStore`, `useTerminalStore`, `useLayoutStore`, `useGitStore`. Wiki/kanban/artifact stores are not.
- Item shape (implicit, from the `.map()` literals): `{ id, label, icon?, suffix?, kbds?, disabled?, onSelect }`.
- Recents are already persisted per mode via `localStorage.getItem(recentsKey(projectPath, mode))` (`:188`) — new modes get recents for free if they follow it.

### Scope
- Add three modes with prefixes. Pick prefixes that don't collide with the existing set and document them in the palette's empty state:
  - **wiki** — search doc names and content. `useWikiStore` already loads the vault; if content search needs the main process, there is an existing wiki search path to reuse rather than reimplement. `onSelect` → open in WikiPanel (`wikiPanel.openWiki(...)`, the same call `ChatToolCard.vue` uses).
  - **kanban** — search card titles + `workstreamId` (e.g. `WS16-3`) + body. `onSelect` → open the card (there is an existing open-card path used by the MCP `kleron_open_card` tool; reuse it).
  - **artifacts** — search `.kleron/artifacts/` entries by title/id. `onSelect` → open in ArtifactPanel. Note [[artifact-ids-lowercase]] — ids are URL hosts, so match case-insensitively.
- **Introduce an async group source.** The current all-sync `computed` cannot host a content search. Add a debounced (~120ms) async path: groups may be `computed` (existing modes, unchanged) or resolved from a watcher into a ref. Keep the existing modes on the sync path — do not rewrite what works.
- Show a loading state while an async group resolves; never render a stale result set under a new query.
- Suffix each result usefully: wiki → folder path; kanban → `WS16-3 · In Progress`; artifact → type + updated date.
- Standing policy: settings-search entries and any new command-palette command entries ship with this card.

### Verify
- Each new mode finds a known item by name and by a content substring.
- Selecting a result opens the correct panel focused on the right item, in a project with a populated `.kleron/`.
- Type fast across modes → no stale results, no flicker, no unhandled rejection in the console.
- Existing file/command/terminal/chat/git modes are byte-for-byte unchanged in behavior.
- Recents work in the new modes.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Serialize against the pop-out palette card and the Ouro-commands card — all three touch `CommandPalette.vue` (file-overlap rule). Branch `ws16/palette-pm-search`. Push → in-review.

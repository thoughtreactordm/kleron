# 0.9 PKM — Orchestration

> **Purpose:** coordinate the multi-agent build of the 0.9 Project & Knowledge Management layer **until the PM features build themselves**. The design is `docs/pkm/design.md`; the task cards live in `.kleron/board/` (hand-authored to model how Kleron's own kanban will eventually drive this work). This doc is the human-readable control plane: who owns what, in what order, and how a card moves through its lifecycle. **It is the source of truth for sequencing until the Kanban Panel + lifecycle automation (Phases C/D) ship and can run this loop themselves.**

## Tracks

Work splits into two mostly-independent tracks that run in parallel and converge late:

- **Kanban track:** Phase **C** (Kanban Panel UI) → Phase **D** (Lifecycle). Branches `0.9/c-kanban-panel`, `0.9/d-lifecycle`.
- **Wiki track:** Phase **A** (Wiki Engine) → Phase **B** (Wiki Panel UI). Branches `0.9/a-wiki-engine`, `0.9/b-wiki-panel`.

The tracks converge at two seams: **A3** closes the kickoff link-expansion stub left by **D3**, and **C2 → D2 → A3** all edit `KleronMcpService.ts` so they must be serialized (rebase, don't parallel-merge).

## Agent roster & assignments

Spread deliberately across Anthropic and OpenAI (7 / 7). Backend-correctness + test-heavy keystones go to the strongest reasoning model; isolated single-file tools and well-specced renderer logic go to fast capable models.

| Card | Title | Agent | Effort | Branch |
|---|---|---|---|---|
| **C1** | Kanban schema + service v1→v2 migration & triage | `openai/gpt-5.4` | high | `0.9/c-kanban-panel` |
| **C2** | MCP triage create + done-gating | `openai/gpt-5.3-codex` | high | `0.9/c-kanban-panel` |
| **C3** | Renderer store + native DnD composable | `openai/gpt-5.4` | high | `0.9/c-kanban-panel` |
| **C4** | Panel components + registration + palette/settings | `anthropic/claude-sonnet-4-6` | high | `0.9/c-kanban-panel` |
| **D1** | Card↔worktree bindings + merge→done automation | `anthropic/claude-opus-4-8` | high | `0.9/d-lifecycle` |
| **D2** | `kleron_open_card` MCP + lifecycle descriptions | `openai/gpt-5.3-codex` | high | `0.9/d-lifecycle` |
| **D3** | Kickoff + payload assembler + popover actions | `anthropic/claude-opus-4-8` | high | `0.9/d-lifecycle` |
| **D4** | Swarm dispatch (Fire-all-To-Do + queue) | `openai/gpt-5.4` | high | `0.9/d-lifecycle` |
| **A1** | Wiki types + WikiService (index/resolve/search) | `anthropic/claude-opus-4-8` | high | `0.9/a-wiki-engine` |
| **A2** | WikiWatcher + wiki IPC + preload | `openai/gpt-5.4` | high | `0.9/a-wiki-engine` |
| **A3** | Wiki MCP tools + kickoff resolver | `anthropic/claude-sonnet-4-6` | high | `0.9/a-wiki-engine` |
| **B1** | WikiPanel store + routing + tab/history shell | `anthropic/claude-opus-4-8` | high | `0.9/b-wiki-panel` |
| **B2** | Read view + wikilink plugin + TOC + backlinks | `openai/gpt-5.4` | high | `0.9/b-wiki-panel` |
| **B3** | Edit view + `[[` autocomplete + search + handlers | `anthropic/claude-sonnet-4-6` | high | `0.9/b-wiki-panel` |

> `max`/`ultracode` effort and Claude-only flags are reserved; `high` is the working default for every card. Codex/OpenAI flags differ from Claude's — verify per-CLI before dispatch (do not copy flags across brands).

## Dependency graph

```
Kanban track                         Wiki track
────────────                         ──────────
C1 ──┬── C2 ─────────┐               A1 ──┬── A2 ──┐
     ├── C3 ── C4 ──┐ │                   │        │
     │              │ │                   │        │
     │         (C merged)                 │        │
     │              │ │                   │        │
     └── D1 ────────┤ └── D2 ◀── same     │        │
                    │      file as C2     │        │
              D3 ◀──┴── (C4 + D1)         │        │
              │  └───────────────────────────► A3 ◀── (A1 + A2 + D3, MCP after D2)
              D4 ◀── D3                              │
                                              (A merged)
                                                     │
                                            B1 ◀── A2 ─── B2 ◀── B1
                                                              │
                                                     B3 ◀── (B1 + B2 + A3)
```

Edge cases encoded in the graph:
- **`KleronMcpService.ts` is a shared spine:** C2 → D2 → A3 edit it. Serialize merges; each rebases on the prior.
- **`src/shared/kanban.ts`:** C1 then D1 append to it — D1 rebases on merged C1, appends `TaskWorktreeBinding` only.
- **`useKickoff.ts`:** D3 creates it with a no-op resolver seam; A3 swaps in the real resolver. A3 rebases on merged D3.
- **C4 components** (`KanbanCardPopover.vue`, `KanbanCard.vue`) are extended by D3 — D3 rebases on merged C4.

## Parallelization waves

Each wave's cards have no unresolved dependency and no file overlap, so they can run concurrently in worktrees. Run `git pull --rebase origin main` (or the phase branch) in every worktree before starting a card — stale base is the #1 source of duplicate-IPC / schema collisions.

| Wave | Cards (parallel) | Gate to enter |
|---|---|---|
| 0 | **C1**, **A1** | — (kick off both tracks) |
| 1 | **C2**, **C3**, **A2** | C1 merged (for C2/C3); A1 merged (for A2) |
| 2 | **C4** | C3 merged |
| 3 | **D1**, **D2** | Phase C merged to main; D2 after C2 in the MCP file |
| 4 | **D3** | C4 + D1 merged |
| 5 | **D4**, **A3** | D3 merged (A3 also needs A1/A2 + D2's MCP edits) |
| 6 | **B1** | Phase A merged to main |
| 7 | **B2** | B1 merged |
| 8 | **B3** | B1 + B2 + A3 merged |

Tracks overlap in wall-clock: Wave 0–2 of Kanban can run alongside Wave 0–1 of Wiki. The hard join is **A3 (wave 5)** waiting on **D3 (wave 4)**.

## Card lifecycle (manual protocol — until D ships the automation)

Phase D builds the kickoff→worktree→merge→done automation. **Until D lands, run this loop by hand.** Mirror it exactly so the eventual automation is a drop-in for what humans+agents already do:

1. **Claim** — move the card to `in-progress` and record the owning agent. (Today: edit the card's `status` in `.kleron/board/`, or drag once C4 exists. Tomorrow: `kickoffCard`.)
2. **Branch** — `0.9/<phase>-<slug>` per the table. One worktree per card; rebase before starting.
3. **Build to spec** — the card body is the contract; `docs/pkm/design.md` is the full context. Stay inside the card's declared file scope to keep merges clean.
4. **Gate before done** — `npm run lint && npm run typecheck` + the card's unit tests must pass. Watch for `TopMenu.vue` / `Logo.vue` format churn and revert it before committing (project memory).
5. **Push → `in-review`** — open the PR, move the card to `in-review`. Agents may self-move to `in-review`/`blocked`/triage freely via MCP; **agents never self-move to `done`.**
6. **Human verifies + merges** — `done` is reached only by (a) Kleron automation on verified worktree merge, (b) human drag, or (c) an agent move with explicit `humanInstructed: true` **only when the user asked in-conversation**. Land changes in the **main checkout** before GUI verification (`npm run dev` runs there, not in worktrees — project memory).

**Status columns** (post-C1 migration): `backlog · blocked · todo · in-progress · in-review · done`. Triage is `status: triage` (off-board), surfaced in the Kanban Panel's triage section. Move a card to `blocked` (with a note) if a dependency isn't merged yet rather than guessing at an unstable interface.

## Inter-card contracts to agree up front

These are the seams where two parallel cards meet — settle the shape before both start so neither blocks on the other:

- **C3 ↔ C4** — the `stores/kanban.ts` public getters/actions (`cardsByColumn`, `triageCards`, `cardByTaskId`, `moveCard`) and `useKanbanDnd` API. C4 consumes; C3 owns. Freeze names in this section before wave 1.
- **D1 ↔ D3** — the binding IPC surface (`task:bindWorktree`/`unbindWorktree`/`listBindings` + `task:bindings-changed`).
- **D3 ↔ A3** — the injected kickoff resolver signature (`(body: string) => Promise<string>` or equivalent). D3 ships a no-op of this exact shape; A3 replaces the implementation only.
- **A1 ↔ B2** — the single-source wikilink regex and `wikiGetIndex` payload `{ name, title, kind }`. B2 imports the regex from `src/shared/wiki.ts`; never re-derives it.
- **B1 ↔ B2/B3** — the `stores/wiki.ts` tab/history shape and the read/edit view mount-point props. **Finalized below** (B1 shipped the shell).

### B1 contract (shipped) — what B2/B3 build against

**Tab/history model** (`src/renderer/src/types/wiki.ts`):

```ts
type WikiMode = 'read' | 'edit'
interface WikiTab {
  id: string
  title: string          // filename base until a view loads real frontmatter title
  history: string[]      // back/forward stack of ABSOLUTE file paths
  historyIndex: number   // current entry = history[historyIndex]
  mode: WikiMode
  isDirty: boolean
}
```

History entries are **absolute file paths** (wiki docs AND board cards — anything under `.kleron/`). The current path is `history[historyIndex]`; a fresh unsaved doc holds a single `''` entry until B3 assigns a path on first save.

**Store API** (`useWikiStore`, `src/renderer/src/stores/wiki.ts`):

- State/getters: `tabs`, `activeTabId`, `activeTab`, `activePath`, `hasDirtyTabs`, `currentPath(tab)`, `getTab(id)`, `findByPath(path)` (matches a tab whose *current* entry is `path`), `canGoBack(tab)`, `canGoForward(tab)`.
- Open/create: `openTab({path,title?,mode?})` (reuse-on-`findByPath`, returns id), `openInNewTab({...})` (always new — ctrl-click), `newDoc()` (edit-mode unsaved tab).
- Navigate: `navigate(tabId, path, title?)` (push onto history, truncating forward entries; no-op if already showing `path`; clears dirty — **callers must resolve dirty edits first**), `back(tabId)`, `forward(tabId)`, `setActive(id)`.
- Mutate: `setMode`, `toggleMode`, `setTitle`, `setDirty(tabId, bool)`, `closeTab(id)`, `clearAll()` (auto-runs on project close).

Routing (`useFileOpen` → `useWikiPanel.openWiki(path, {mode?, newTab?})`) sends any `.md` inside `.kleron/` here; everything else still goes to MarkdownPanel (untouched).

**View mount points** (in `WikiPanel.vue`, replace the `PanelEmpty` placeholder):

- **B2 read view**: `<WikiReadView :tab="activeTab" :show-toc="tocVisible" @navigate="(path, title?) => wikiStore.navigate(activeTab.id, path, title)" />` — render markdown for `currentPath`; wikilink click → `navigate` (same tab) or `openInNewTab` (ctrl-click); the toolbar already owns the TOC toggle via `tocVisible`.
- **B3 edit view**: `<WikiEditView :tab="activeTab" @dirty="(d) => wikiStore.setDirty(activeTab.id, d)" />` — drive `isDirty` (surfaces as the tab dirty dot) from the Monaco model; `WikiToolbar`'s `@open-search` is the WikiSearchPopover trigger.

Palette: `wiki:open-panel`, `wiki:new-doc`, `wiki:toggle-edit`, `wiki:back`, `wiki:forward`, `wiki:search`. Shortcuts: `wiki.back`/`wiki.forward` = Alt+Left/Right, panel-scoped in `WikiPanel.vue`. Settings: `wiki.defaultMode` ('read'), `wiki.showToc` (true), `wiki.showBacklinks` (true) — all shipped in the B1 frontload so B2/B3 only consume them.

### B2/B3 integration decisions (shipped)

Two deviations from the literal card text, made to keep the shared-model + frontmatter invariants safe — flag if either should change:

- **Edit-view save writes the full file via `fsWriteFile`, not `wikiUpdate(name,{body})`.** The Monaco model (shared with EditorPanel via the registry) holds the entire file, and the read view loads the full file via `fsReadFile`; a raw full-file write is lossless (preserves frontmatter + foreign `extra` keys) and keeps the shared-model invariant. Trade-off: it does not bump the WikiService `updated` timestamp — the WikiWatcher still reindexes on the file change. New docs still go through `wikiCreate` then `assignPath`.
- **Backlink/open-card resolution keys off the filename base / ULID** through `useWikiIndex.entryFor` (+ `kanbanGetCardPath` as the authoritative card-path source). Known minor UX gap: toggling read⇄edit does not flush the unsaved edit buffer into the read view (read view reads from disk) — acceptable for 0.9, a candidate follow-up.

## Cross-phase standing rules

- Every phase ships its own palette entries, shortcut bindings, and settings keys in-phase (6-touchpoint settings registration incl. `useSettingsSearch.ts`) — never deferred to a polish pass.
- Keep MCP tool descriptions terse; total tool count rises 15 → ~20 across C/D/A.
- Conventional Commits; `npm run lint && npm run typecheck` (+ unit tests) green before any card is `in-review`.
- After any parallel merge, run a full `npm run lint && npm run typecheck` on the integration branch before declaring the wave done.

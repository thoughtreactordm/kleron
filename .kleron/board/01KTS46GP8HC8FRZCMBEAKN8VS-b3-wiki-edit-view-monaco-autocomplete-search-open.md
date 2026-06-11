---
taskId: 01KTS46GP8HC8FRZCMBEAKN8VS
title: >-
  B3 — Wiki edit view (Monaco + [[ autocomplete) + search + open handlers +
  palette
status: todo
priority: medium
labels:
  - phase-b
  - renderer
  - ui
  - anthropic
order: 5
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T20:41:43.461Z'
agent: anthropic/claude-sonnet-4-6
effort: high
branch: 0.9/b-wiki-panel
dependsOn:
  - B1
  - B2
  - A3
blocks: []
---
**Agent:** Anthropic `claude-sonnet-4-6` (effort: high) — Monaco integration + completion provider + palette/settings; closes Phase B.

**Goal:** In-panel editing with `[[` wikilink autocomplete, wiki search, the open-doc/open-card navigation handlers, and Phase B's palette/shortcuts/settings.

### Scope (new files + palette/settings)
- `src/renderer/src/components/panels/wiki/WikiEditView.vue`, `WikiSearchPopover.vue`.
- Wire `kleron:open-doc` / `kleron:open-card` handlers to navigate this panel (consumes A3/D2 broadcasts).
- Palette/shortcuts + settings registration.

> Depends on **B1** (panel + store), **B2** (read view, index mirror), **A3** (`kleron_open_doc` broadcast). Uses the shared Monaco model registry (`acquireModel`/`releaseModel`) shared with EditorPanel.

### Spec
- **`WikiEditView.vue`:** Monaco via the shared model registry; dirty state derived from the Monaco model (single source, shared with EditorPanel). Dirty-navigation prompts save/discard (reuse `useDialog.ts`).
- **Monaco completion provider:** registered once (module-level guard), trigger char `[`, fires on the `[[` prefix. The provide-fn **early-returns for non-vault model URIs** (Monaco providers are global per language). Inserts `[[<filename>|<title>]]` with closing `]]` and prefix-range replacement. Lists wiki docs + card titles from the index.
- **`WikiSearchPopover.vue`:** wiki search (also a palette search entry).
- **Navigation handlers:** card popover "Open in Wiki" + `kleron:open-doc`/`kleron:open-card` navigate this panel.
- **Palette/shortcuts:** `wiki:open-panel`, `wiki:search`, `wiki:new-doc`, `wiki:toggle-edit`, `Alt+Left`/`Alt+Right` back/forward.
- **Settings:** `wiki.defaultMode` ('read'), `wiki.showBacklinks` (true), `wiki.showToc` (true). 6-touchpoint registration incl. `useSettingsSearch.ts`.

### Verify
- `npm run lint && npm run typecheck`
- Unit: completion prefix matching; history logic if not covered by B1.
- Manual: `[[` autocomplete lists docs + card titles and inserts Obsidian-valid alias syntax; edit + save round-trips; dirty-nav prompt fires; `kleron_open_doc` from a live agent focuses the panel; wiki search opens a doc; non-`.kleron` `.md` still opens in MarkdownPanel.

### Lifecycle / sign-off
Branch `0.9/b-wiki-panel`. Push → **in-review**. Context: `docs/pkm/design.md` Phase B "Monaco completion"/palette. Related: [[b1-wiki-panel-store-routing-and-shell]], [[b2-wiki-read-view-and-wikilink-plugin]], [[a3-wiki-mcp-tools-and-kickoff-resolver]], [[orchestration]].

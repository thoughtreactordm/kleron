---
taskId: 01KTS46EQRZNBKKD9ET05JZ97P
title: B1 — WikiPanel store + path routing + tab/history shell
status: todo
priority: high
labels:
  - phase-b
  - renderer
  - ui
  - anthropic
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T22:04:26.113Z'
agent: anthropic/claude-opus-4-8
effort: high
branch: 0.9/b-wiki-panel
dependsOn:
  - A2
blocks:
  - B2
  - B3
---
**Agent:** Anthropic `claude-opus-4-8` (effort: high) — panel-state + routing architecture that B2/B3 build inside; consult `nuxt-ui-remote` MCP for UI primitives.

**Goal:** Stand up the new WikiPanel (separate from MarkdownPanel, which stays untouched): browser-style tabs with per-tab history, plus the path-routing that sends `.kleron/` markdown here.

### Scope
- New `src/renderer/src/stores/wiki.ts`: tabs each with `history: string[]` + `historyIndex` + `mode: 'read' | 'edit'`, dirty tracking. Reuse a tab on `findByPath` hit.
- New `src/renderer/src/composables/useWikiPanel.ts` (modeled on `useMarkdownPanel.ts`).
- `src/renderer/src/composables/useFileOpen.ts`: route `.md` **inside** `.kleron/` → WikiPanel; **outside** → MarkdownPanel (unchanged — do not alter the MarkdownPanel path).
- `src/shared/panels.ts` (`PANEL_METADATA.wiki`) + `PanelHost.vue` (id → `WikiPanel`).
- New component shells under `src/renderer/src/components/panels/wiki/`: `WikiPanel.vue`, `WikiTabBar.vue` (tabs, dirty dot, new-doc, middle-click close), `WikiToolbar.vue` (back/forward, breadcrumb, read⇄edit toggle, Open in Editor, TOC toggle, search-button placeholder). Read/edit view bodies are B2/B3 — leave clear mount points.

> Depends on **A2** (wiki IPC). Define the store's public shape + the read/edit view component contracts here and document them in [[orchestration]] so B2/B3 can build in parallel.

### Verify
- `npm run lint && npm run typecheck`
- Manual: open a `.kleron/wiki/*.md` → WikiPanel (new tab); open a `.md` outside `.kleron/` → still MarkdownPanel; back/forward navigates tab history; middle-click closes a tab; dirty dot reflects unsaved state.

### Lifecycle / sign-off
Branch `0.9/b-wiki-panel` (cut after Phase A merges). Watch TopMenu.vue/Logo.vue format churn. Push → **in-review**. Context: `docs/pkm/design.md` Phase B "Routing"/tree. Related: [[a2-wikiwatcher-and-wiki-ipc]], [[b2-wiki-read-view-and-wikilink-plugin]], [[b3-wiki-edit-view-search-and-handlers]], [[orchestration]].

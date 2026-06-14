---
title: Inline Card & Workstream Panel
created: '2026-06-13T19:15:44.216Z'
updated: '2026-06-13T19:15:44.216Z'
---
Orchestration doc for the **CP** phase (milestone 0.9): replace the Kanban panel's two modal dialogs with a single resizable, right-docked **inline side panel** that hosts both the card editor and the workstream manager.

Branch: `0.9/cp-inline-panel` · Sibling context: [[workstreams]]

## Goals

- Double-click a card (board **or** streams view) → the side panel opens with that card's editor.
- Panel is **resizable + closable** and **retains its width when reopened** (localStorage, survives relaunch).
- Behind the panel, board/streams content **shrinks responsively to ~480px**, then **overflows on X** (horizontal scroll) instead of crushing further.
- Toggling **Manage Workstreams** while the card editor is open **swaps** the panel content, **warning** if the card editor is dirty.
- **Card editor:** stacked rich property inputs at the top; body becomes a real **Markdown editor + "wiki view"** with an edit/view toggle (reusing the Wiki editor/viewer), filling remaining height and scrolling.
- **Workstream manager:** the same leaner, stacked treatment.

## Confirmed decisions

1. **Scope:** this doc + the cards below stage the work; implementation is dispatched separately.
2. **Width persistence:** `localStorage` key `kleron.kanban.sidePanelWidth` — durable across relaunches, **no `settings.*` schema entry**.
3. **Editor reuse:** **extract** the Wiki Monaco editor + markdown viewer into shared generic components used by both Wiki and cards; the Wiki-panel migration is **isolated in its own card** ([[CP2 — Migrate Wiki panel to shared Markdown components]]) to contain regression risk.

## Architecture

### New shared components — `src/renderer/src/components/shared/markdown/`
- **MarkdownEditor.vue** — Monaco editor, `v-model:string` contract (props `modelValue`, `readonly?`; emits `update:modelValue`, `save`). Lifts the editor-config core out of `WikiEditView.vue` (settings-driven options, wikilink completion, Shiki theme sync). **Anonymous in-memory model** — no file path, no `modelRegistry`.
- **MarkdownView.vue** — wraps `renderWikiMarkdown(text, resolver)` + `syncWikiMarkdownTheme()`, the `useWikiIndex()` sync resolver for `[[wikilink]]` styling, and click delegation via `window.api.wikiResolveLink` (emits `navigate`). Prop: `content`.
- **MarkdownModeToggle.vue** — the edit ⇄ view button lifted from `WikiToolbar.vue` (or a `mode` prop on a small wrapper).

### New Kanban host — `src/renderer/src/components/panels/kanban/`
- **KanbanSidePanel.vue** — right-docked, left-edge **drag-to-resize** (adapt `ChatSidebar.vue:333-362` / `TerminalPaneGroup.vue:180-205`), header + close + scrollable body slot. Width read/written to localStorage, clamped (`min 360`, `max min(720, container*0.7)`), persisted on mouse-up.
- **useKanbanSidePanel.ts** — module-level seam mirroring `useWorkstreamManager.ts`: `activePanel: 'card' | 'workstreams' | null`, `editingCard`, width, **dirty registration**, `openCard()/openWorkstreams()/close()` with **swap-with-dirty-guard**. Supersedes `useWorkstreamManager`.
- **KanbanCardEditor.vue** — replaces `KanbanCardEditModal.vue`. Stacked rich property header + `MarkdownEditor`/`MarkdownView` + toggle filling remaining height. Ports save/validation/workstream-gating; adds dirty tracking.
- **KanbanWorkstreamPanel.vue** — replaces `KanbanWorkstreamManager.vue`. Same logic, leaner stacked layout in the side panel.

### Modified
- **KanbanPanel.vue** — wrap board/streams in a flex row: main region `flex-1 min-w-0 overflow-x-auto` with inner `min-w-[480px]`; `KanbanSidePanel` as a `shrink-0` sibling. Route `@edit → openCard`, toolbar `@manage-workstreams → openWorkstreams`. Remove both modal mounts.
- **useKanbanCommands.ts** + workstream palette/shortcut entries — point at the new seam.

### Removed
- `KanbanCardEditModal.vue`, `KanbanWorkstreamManager.vue`, `useWorkstreamManager.ts` (folded into `useKanbanSidePanel.ts`).

## Reuse map (lean on these, don't reinvent)

- Markdown render + theme: `src/renderer/src/utils/markdownWikilink.ts` (`renderWikiMarkdown`, `syncWikiMarkdownTheme`).
- Wikilink resolution: `src/renderer/src/composables/useWikiIndex.ts` (`resolveSync`), `window.api.wikiResolveLink`.
- Monaco config reference: `WikiEditView.vue`.
- Resize logic: `ChatSidebar.vue:333-362`, `TerminalPaneGroup.vue:180-205`; unused `layout/ResizeHandle.vue`.
- Layout idiom (header + `flex-1 min-h-0 overflow-y-auto` body): `FileExplorer.vue`, `chat/Chat.vue`.
- Card save flow already lives in `KanbanPanel.saveCard` → `kanban.createCard/updateCard`; reuse as-is.
- **Constraints:** no `@vueuse/core` (custom pointer logic); no `<style scoped>` — Nuxt UI semantic + `type-*` utilities only.

## Cards

| Card | Effort | Depends on | Parallel with |
|------|--------|-----------|---------------|
| [[CP1 — Shared Markdown editor/viewer extraction]] | medium | — | CP3 |
| [[CP2 — Migrate Wiki panel to shared Markdown components]] | medium | CP1 | CP3, CP4, CP5 |
| [[CP3 — Side-panel host, resize & responsive layout]] | high | — | CP1, CP2 |
| [[CP4 — Card editor panel]] | high | CP1, CP3 | CP5, CP2 |
| [[CP5 — Workstream manager panel]] | medium | CP3 | CP4, CP2 |
| [[CP6 — Integration, swap, modal removal & palette wiring]] | medium | CP4, CP5 | — |

**Sequencing (agents branch off `main`):** kick off **CP1 ∥ CP3** first (disjoint files) and **land both on `main`** before branching CP4/CP5/CP6 (they consume both; `main` is the worktree base — avoids stale-base/dup-key conflicts). **CP2** runs on the independent wiki track any time after CP1. **CP4 ∥ CP5** after CP1+CP3 (disjoint new files; only `KanbanPanel.vue` is contended, edited by CP3→CP6). **CP6** converges last; run full `npm run lint && npm run typecheck` after the merges.

## Verification checklist

- Side panel opens on double-click (board + streams), resizes, closes, and **reopens at the same width after a relaunch**.
- Board/streams shrink to ~480px then scroll horizontally rather than collapsing.
- Card editor: rich stacked props + Markdown editor ⇄ wiki-view toggle; save persists; force-assignment gating intact; dirty tracking drives the swap warning.
- Workstream manager: CRUD / reorder / per-project override / delete-with-reassign all behave as before.
- Toggling between card editor and workstreams swaps in place; dirty card warns before discard.
- Wiki panel unchanged after CP2 (edit/save/toggle/wikilink-nav/TOC/backlinks).
- Old modals removed; palette + shortcuts drive the new seam; `npm run lint && npm run typecheck` clean on `main` after CP6.

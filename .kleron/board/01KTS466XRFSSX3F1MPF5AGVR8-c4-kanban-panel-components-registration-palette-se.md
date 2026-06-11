---
taskId: 01KTS466XRFSSX3F1MPF5AGVR8
title: C4 — Kanban Panel components + registration + palette/settings
status: done
priority: high
labels:
  - phase-c
  - renderer
  - ui
  - anthropic
order: 3
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T17:48:48.151Z'
agent: anthropic/claude-sonnet-4-6
effort: high
branch: 0.9/c-kanban-panel
dependsOn:
  - C1
  - C3
blocks:
  - D3
  - D4
---
**Agent:** Anthropic `claude-sonnet-4-6` (effort: high) — Vue 3 + `@nuxt/ui` component work; consult the `nuxt-ui-remote` MCP for component props/examples before building.

**Goal:** Ship the visible Kanban Panel: columns from `board.json`, drag-and-drop, card create/edit, popover, triage section, live refresh — plus its palette entries and settings keys (standing policy).

### Scope
New components under `src/renderer/src/components/panels/kanban/`:
```
KanbanPanel.vue
├── KanbanToolbar.vue        (init-board empty state, filter, Fire-all-To-Do [STUB button only], refresh, open-folder)
├── KanbanTriageSection.vue  (UCollapsible, grouped by triageKind; Accept→column dropdown + Dismiss)
└── KanbanBoard.vue          (horizontal-scroll columns; EXCLUDES status='triage')
    └── KanbanColumn.vue     (header + count, collapse/hide toggle, drop zone w/ insertion index, inline +card)
        └── KanbanCard.vue   (title, priority dot, labels, badges; draggable)
            └── KanbanCardPopover.vue  (Edit, Open file, Pin to Chat, Delete — D/B add more later)
    KanbanCardEditModal.vue  (title/status/priority/labels/body; renderMarkdown preview)
```
Plus:
- `src/shared/panels.ts`: add `PANEL_METADATA.kanban`. `PanelHost.vue`: map the id → `KanbanPanel`.
- `src/renderer/src/composables/useKanbanCommands.ts`: add `kanban:open-board`, upgrade `kanban:new-card`. Register shortcut bindings.
- Pin to Chat → `contextCards` store, type `kanban-card`, metadata `{ taskId }` (type already exists in `src/shared/contextCards.ts`).
- **Settings (6-touchpoint registration, incl. `useSettingsSearch.ts`):** `kanban.showTriageSection` (default true), `kanban.confirmCardDelete` (default true). Add to `src/shared/settings/schema.ts` AND the appropriate tab in `src/renderer/src/components/settings/`.

> Depends on **C3** store/DnD composable (consume its getters/actions — do not duplicate state) and **C1** types. Build against the C3 contract documented in [[orchestration]]. The Fire-all-To-Do button is a non-functional stub here; D4 wires it.

### Verify
- `npm run lint && npm run typecheck`
- Manual: init a fresh board (empty state → init), open a v1 board → migrates to 6 columns, drag a card across every column incl. done, create/edit a card, triage section renders + accept/dismiss, Pin to Chat produces a `kanban-card` context card, Obsidian still opens the card files cleanly, settings-search surfaces the two new keys.

### Lifecycle / sign-off
Branch `0.9/c-kanban-panel`. Watch for TopMenu.vue / Logo.vue format churn — revert before committing (see project memory). Push → **in-review**. Context: `docs/pkm/design.md` Phase C tree. Related: [[c3-kanban-store-and-dnd-composable]], [[orchestration]].

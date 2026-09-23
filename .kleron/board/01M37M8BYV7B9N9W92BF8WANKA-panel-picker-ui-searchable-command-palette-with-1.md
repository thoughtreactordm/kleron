---
taskId: 01M37M8BYV7B9N9W92BF8WANKA
title: >-
  Panel picker UI: searchable command-palette "+" with 1–9 quick pick and
  move-here
status: in-review
priority: medium
labels:
  - layout
  - panels
  - picker
  - ui
workstream: WS9
workstreamId: WS9-11
dependsOn:
  - 01M37M80FAGRGRPE5CCKR5E89K
effort: high
order: 1
created: '2026-09-23T17:15:47.545Z'
updated: '2026-09-23T19:26:06.966Z'
---
**Goal:** Replace the `UDropdownMenu` in `src/renderer/src/components/layout/PanelTabAdd.vue` with a keyboard-first `UPopover` + `UCommandPalette` picker that mirrors the model selector (`src/renderer/src/components/shared/AgentSelector.vue`), rendering the catalog from the previous card. Spec: [[spec-panel-picker]] D1, D4–D6, D8, D10, D12 and § Layout sketch.

### Scope
- `UPopover` (`:modal="false"`, `side: 'top'` for edge groups) → `UCommandPalette` with `preserve-group-order` and three groups headed **Editors / Panels / Widgets**. Empty groups are omitted.
  - Fuse search over label + keywords + category. While searching, the item `suffix` shows the category.
  - `#empty` state, plus a `#footer` reading `1–9 quick pick · ↑↓ navigate · ↵ open`.
  - Popover width is `w-[min(22rem,calc(100vw-2rem))]`.
- **Number quick-pick (D6):**
  - When the query is empty, a bare `1`–`9` with no modifiers selects the numbered entry and closes the picker. The digit must never land in the input.
  - Prefer Nuxt UI `defineShortcuts` with `usingInput`, gated on open + empty query. Otherwise use a keydown handler on the palette root.
  - Show the number as `UKbd` in a fixed-width leading gutter via `#item-leading`. Hide the numbers while a query is active.
- **Trailing (D10):** show the existing toggle shortcut as dimmed `UKbd`s, plus an `Open` / `Open · here` `UBadge` for docked Panels/Widgets.
- **Move-here (D5):** selecting a docked singleton or widget moves it into this group and focuses it. Selecting one that's already here just focuses it. Add `movePanelToGroup(panelId, groupId)` to the layout store, reusing the `panel.api.moveTo({ group })` pattern at `layout.ts:~1290`.
- **New Chat into the clicked group (D8):** `openConversationPanel` currently falls back to the center. Thread the reference panel/group through its opts, and check how its `resolvePosition` fallback interacts.
- Keep the chat-zone suppression (`layout.isChatZoneGroup`).
- Consider extracting `PanelPicker.vue` if the template outgrows `PanelTabAdd`.
- Use Nuxt UI primitives and semantic utilities only, with no `<style scoped>` ([[nuxt-ui-no-scoped-css]]). Look up `UCommandPalette` (the `#item-leading` slot and `kbds`) in the Nuxt UI MCP first.

### Verify
- In the live app, on the main checkout ([[runs-app-from-main-checkout]]), take screenshots of:
  - the picker in a right group and an edge/bottom group
  - the search state
  - the `Open` badge
- Walk through:
  - `2` opens a new terminal in that group
  - picking Explorer while it's docked elsewhere moves it here
  - New Chat lands in the clicked group
  - typing `ter` then Enter works
  - digits typed after a query go into the search
- `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.

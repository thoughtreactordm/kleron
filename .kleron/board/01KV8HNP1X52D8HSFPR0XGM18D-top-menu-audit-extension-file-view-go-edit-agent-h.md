---
taskId: 01KV8HNP1X52D8HSFPR0XGM18D
title: Top menu audit + extension (File/View/Go/Edit/Agent/Help)
status: in-review
priority: high
labels:
  - renderer
  - ui
  - menu
workstream: WS12
workstreamId: WS12-2
effort: medium
order: 6
created: '2026-06-16T15:44:17.980Z'
updated: '2026-09-28T20:26:33.053Z'
---
**Agent:** _tbd_ (effort: medium) · Audit every File/View/Go entry, fix/remove broken placeholders, add meaningful actions, add new top-level menus (Edit/Agent/Help as warranted).

**Goal:** Many top-menu options are broken/placeholder. Audit + clean up + extend. Cleanup and additions weighted equally.

### Scope
- `src/renderer/src/components/TopMenu.vue:427-550` — `schemaLeafToDropdownItem`; action handlers `:378-425` (identify stubs, wire real handlers).
- `src/shared/menuSchema.ts:86-98` (Edit — all disabled), `:118-138` (Go — several disabled), `:139-147` (Help). Update schema: add/remove/fix.
- Potential new menus: **Edit** (undo/redo/select-all wired; cut/copy/paste gated to supporting surfaces), **Agent** (run/stop/select/config — gated by project), **Help** (docs/feedback/check-for-updates).
- **NOTE:** `TopMenu.vue` is in the format-churn set — revert hook reformatting before committing (git diff must show logic-only changes).

### Verify
- File/View/Go/Edit/Help entries all work or are correctly disabled; new menus render + fire; shortcuts registered; TopMenu.vue diff has no spurious reformatting.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
None. Push → in-review. Context: [[pre-1-0-backlog-triage]].

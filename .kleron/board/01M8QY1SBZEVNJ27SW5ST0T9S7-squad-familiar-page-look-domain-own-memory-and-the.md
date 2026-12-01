---
taskId: 01M8QY1SBZEVNJ27SW5ST0T9S7
title: >-
  Squad: Familiar page (look, domain, own memory) and the shared Memory
  inventory
status: backlog
priority: medium
labels:
  - settings
  - squad
  - inventory
  - memory
workstream: WS45
workstreamId: WS45-24
dependsOn:
  - 01M8QY1K5R203JSMBA8BG83TG5
order: 63
created: '2026-12-01T04:33:17.693Z'
updated: '2026-12-01T04:33:17.693Z'
---
Implements [[spec-settings-squad]] **SQ4, SQ5**.

**Scope**
- Familiar page, with breadcrumb "Squad › [avatar] Name" and the RS6a/RS6b slide. Header: on/off switch, then `⋯` with Open thread, Reset to built-in (built-ins only, confirms) and Remove (confirms; user-made Familiars can't be restored). Move these actions out of `SquadList.vue`'s row menu.
- Sections: **Look** (`FamiliarAvatarPicker` inline; the look modal goes) · **Domain** (path plus Open in editor, which closes Settings) · **Memory** (this Familiar's memories).
- `SquadMemoryList.vue` becomes an `InventoryList`: read-only rows with type and scope badges and the "used …" label; clicking opens the file; delete uses Undo where the file can be restored, otherwise a confirm (IN6). Reuse one component for the Familiar's own list and the tab's shared list (About you, Space notes). A failed load shows the list's error state, not a toast over an empty list. Keep the red at-cap count.

**Done when:** every row action from the old menu works from the Familiar page, memories show under their owner, and no hand-built `<ul>` remains in the Squad tab. Lint, typecheck and tests pass.

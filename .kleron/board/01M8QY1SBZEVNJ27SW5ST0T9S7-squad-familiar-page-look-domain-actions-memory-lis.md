---
taskId: 01M8QY1SBZEVNJ27SW5ST0T9S7
title: >-
  Squad: Familiar page (look, domain, actions); memory list gets an error state
  only
status: backlog
priority: medium
labels:
  - settings
  - squad
workstream: WS45
workstreamId: WS45-24
dependsOn:
  - 01M8QY1K5R203JSMBA8BG83TG5
order: 63
created: '2026-12-01T04:33:17.693Z'
updated: '2026-12-01T04:33:55.474Z'
---
Implements [[spec-settings-squad]] **SQ4, SQ5**.

**Scope**
- Familiar page, with breadcrumb "Squad › [avatar] Name" and the RS6a/RS6b slide. Header: on/off switch, then `⋯` with Open thread, Reset to built-in (built-ins only, confirms) and Remove (confirms; user-made Familiars can't be restored). Move these actions out of `SquadList.vue`'s row menu.
- Sections: **Look** (`FamiliarAvatarPicker` inline; the look modal goes) · **Domain** (path plus Open in editor, which closes Settings).
- **Don't rebuild the memory lists.** The memories view is moving to its own Hub surface, and the Squad tab will keep only the controls and a link to it. `SquadMemoryList.vue` stays as it is. The one fix: a failed load shows an error state in place, not a toast over an empty list. No Memory section on the Familiar page.

**Done when:** every row action from the old menu works from the Familiar page, and a failed memory load is visible in place. Lint, typecheck and tests pass.

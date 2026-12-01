---
taskId: 01M8QY2354D60QYDT9X8T18331
title: 'Squad: search into Familiar and Discord pages, deep links to a Familiar'
status: backlog
priority: medium
labels:
  - settings
  - squad
  - search
  - navigation
workstream: WS45
workstreamId: WS45-26
dependsOn:
  - 01M8QY1SBZEVNJ27SW5ST0T9S7
  - 01M8QY1Y26RC555APKS4NM2CC3
order: 65
created: '2026-12-01T04:33:27.713Z'
updated: '2026-12-01T04:33:27.713Z'
---
Implements [[spec-settings-squad]] **SQ9**.

**Scope**
- Remove every `v-show="!filter"` on the Squad tab. Search follows RS14: a match on a key on a Familiar's page or the Discord page shows the list with a note on that row, and clicking drills in with the field highlighted. Reuse the pattern from `SettingsProviders.vue` and `useSettingsItems` (`itemsMatching`).
- `openSettingsAt({ section: 'squad', item })` opens a Familiar (by id) or `discord`. Point HubSquadBox, the Familiar tiles and the needs-you pings at the Familiar's page wherever they currently open the plain tab.
- Tests in `useSettingsSearch.test.ts` and `useSettingsItems.test.ts`: a Discord key search lands on the Discord row, and an item deep link opens the Familiar page.

**Done when:** searching "pair", "token" or a Familiar's name never blanks a group, and deep links open the right page. Lint, typecheck and tests pass.

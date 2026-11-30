---
taskId: 01M8Q53MYA7VTBZC8TDF8VHZSC
title: Settings navigation can target an item inside a section
status: backlog
priority: medium
labels:
  - settings
  - navigation
  - search
workstream: WS45
workstreamId: WS45-3
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
order: 62
created: '2026-11-30T21:17:24.296Z'
updated: '2026-11-30T21:17:24.296Z'
---
Spec: [[spec-settings-collections]] § Shared building blocks (Navigation), [[spec-settings-routing]] RS14, [[spec-settings-small-collections]] § Before this ships, [[spec-settings-providers]] § Before this ships.

Today the `settingsNavigation` store and `openSettingsAt` can request a section, a search query or an anchor. Anchors are element ids, and no settings component sets any. Collections need to reach **an item inside a section**: a timer row, a build config, later a routing profile or a provider brand.

- Add an item target: `requestItem({ section, item, key? })` on the store, and an `item` (plus optional `key`) on `openSettingsAt`. A section that hosts an `InventoryList` handles it by opening that row (expanding it, or drilling in) and scrolling the setting `key` into view when one is given.
- **Search:** when a query matches a key that lives inside a collection row (for example `wellbeing.posture.intervalMinutes`), the tab's list shows the matching rows, and those rows open on click. Fields inside a closed row aren't in the DOM, so matching has to come from settings metadata, not from rendered fields. Add the metadata that maps a key to its collection and item where it's missing.
- Keep the existing section, query and anchor requests working.

Done when: `openSettingsAt({ section: 'wellbeing', item: 'posture', key: 'wellbeing.posture.intervalMinutes' })` opens Settings on Wellbeing with the Posture row expanded and the interval in view, and searching "posture interval" lists the Posture row. This works once the Wellbeing card lands; before that, prove it with a test or a fixture list.

---
taskId: 01M8Q97WYBEG6NPC25E15REWMQ
title: 'Widgets: Built-in / Custom / Skipped as one InventoryList, with Open folder'
status: done
priority: medium
labels:
  - settings
  - widgets
  - inventory
workstream: WS45
workstreamId: WS45-6
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 15
created: '2026-11-30T22:29:37.865Z'
updated: '2026-11-30T22:47:50.383Z'
---
Spec: [[spec-settings-inventories]] IN1–IN6, § Widgets. Branch `ws45/widgets-inventory` off `ws45/integration`.

`SettingsWidgets.vue` today: bordered rows under custom-coloured section headers, and it **accepts the `filter` prop and ignores it**.

- **One `InventoryList` "Widgets"** with groups Built-in, Custom, Skipped (collapsible, starts closed, a filter match opens it). Drop the coloured group headers.
- **Rows** (IN2): widget icon (no status dot, IN3), name, "by X · Status/Interactive", one switch. Custom widgets also get `⋯`: View source, Show in folder.
- **Failed to load**: a "Failed to load" badge; the row expands to an error `UAlert`. **Skipped** folders: a "Skipped" badge; expands to the reason.
- **Toolbar**: "Open folder" (new) plus the shared refresh button with tooltip "Reload custom widgets" (IN5).
- **New main-process API**: open the widgets folder (`~/.kleron/widgets/`), exposed via preload. Failures go through `notifyError`.
- **Filter works** through the shared filter (name, author); a settings-search match runs it (item navigation, WS45-3).
- Empty Custom group: `UEmpty` (IN4) pointing at the folder / the widget wizard skills.

Done when: every widget toggles as before, failed and skipped widgets show their reason on expand, Open folder opens the folder, and settings search filters the list. lint + typecheck + tests pass.

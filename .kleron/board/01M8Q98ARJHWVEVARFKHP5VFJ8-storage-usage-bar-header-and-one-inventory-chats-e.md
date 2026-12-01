---
taskId: 01M8Q98ARJHWVEVARFKHP5VFJ8
title: >-
  Storage: usage bar header and one inventory, chats expand in place (no
  UTable+UCollapsible)
status: in-review
priority: medium
labels:
  - settings
  - storage
  - inventory
workstream: WS45
workstreamId: WS45-8
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 1
created: '2026-11-30T22:29:52.016Z'
updated: '2026-11-30T23:07:02.736Z'
---
Spec: [[spec-settings-inventories]] IN1–IN6, § Storage. Branch `ws45/storage-inventory` off `ws45/integration`.

Today `SettingsStorage.vue` + `StorageChatList.vue` use a `UTable` with expanding rows that contain `UCollapsible` rows: two expansion mechanisms in one feature.

- **Header**: "Kleron uses 2.3 GB", the root path, and a **stacked usage bar**; each segment has a tooltip with category and size. The row swatches act as the legend.
- **Swatch colours** (theme tokens, no hex): chat `primary`, speech `info`, cache `success`, delegate `secondary`, logs `error`; backups, settings and other in neutral greys. **Never use `warning`** (it reads as `primary`). `npm run lint` runs the colour audit.
- **Rows**: swatch, label + description, size with "N MB to free" underneath, then the single action (Clear cache, Delete orphaned…), disabled when there's nothing to free. Keep the confirmation modals and the "freed N" toast (IN6).
- **Chat history expands** into a nested list of chats in the same row style: name, Orphaned/Open badge, size and space to free, `⋯` (Compact, What's inside → popover with the part breakdown). **Speech models** expand the same way with a "Used by Voice" badge.
- `counted: false` (no count badge). Refresh tooltip "Measure again". Loading = skeleton rows.
- Delete the `UTable`+`UCollapsible` combination; reuse `InventoryList` for the nested chat list if it fits, rather than a second list component.

Done when: every cleanup action still works with its confirmation and toast, the bar adds up to the total, chats and speech models expand in place, and there is one expansion mechanism. lint (incl. colour audit) + typecheck + tests pass.

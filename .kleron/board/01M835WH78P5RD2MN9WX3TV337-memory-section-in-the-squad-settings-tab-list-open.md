---
taskId: 01M835WH78P5RD2MN9WX3TV337
title: 'Memory section in the Squad settings tab: list, open in editor, delete'
status: todo
priority: medium
labels:
  - familiar
  - squad
  - p2
  - memory
  - settings
  - ui
workstream: WS37
workstreamId: WS37-23
dependsOn:
  - 01M835VWEFFJMBCAMNZK0B7HYP
effort: medium
order: 106
created: '2026-11-23T03:06:11.046Z'
updated: '2026-11-23T03:06:11.046Z'
---
[[spec-familiar-squad]] §9 (U27, U39). No mock (U39): follow the Squad tab's existing house style with Nuxt UI primitives.

## Do
- **Memory section (U27):** one section per Familiar in Settings → Squad, plus one for "about you".
  - Each entry shows its summary with type and scope badges (`UBadge`) and its last-used time.
  - Clicking an entry opens its `.md` in the EditorPanel through the layout store's normal open path.
  - Each entry has a delete action, which needs a confirm because R14 covers deleting.
  - Show the count against the cap (for example 12/50).
- The list updates live when a job writes an entry. Reuse the existing squad status event rather than adding a watcher, unless none fits.

## Done when
- You can find, open, edit and delete an entry Vivi wrote, without leaving Settings.

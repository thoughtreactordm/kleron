---
taskId: 01KVC33XSVR4Z3K3JA4S7NEQKA
title: Archive (soft-delete) for Wiki articles & Kanban cards
status: in-progress
priority: medium
labels:
  - archive
  - soft-delete
  - wiki
  - kanban
workstream: WS1
workstreamId: WS1-13
order: 0
created: '2026-06-18T00:46:53.754Z'
updated: '2026-09-02T18:13:29.461Z'
---
## Summary

Add an **archive** concept so deleting wiki articles and kanban cards performs a soft-delete instead of a hard remove. Archived files are moved to a `.arch/` folder within their respective directories (e.g. `.wiki/.arch/`, `.kanban/.arch/`), preserving them for posterity/historical reference.

## Settings

- **`archive.wiki`** (`boolean`, default `true`) — when enabled, deleting a wiki article moves it to `.wiki/.arch/` instead of unlinking
- **`archive.kanban`** (`boolean`, default `true`) — when enabled, deleting a kanban card moves it to `.kanban/.arch/` instead of unlinking

Both settings should be added to the settings schema and wired into the Settings UI (PKM / Project Management tab).

## Behavior

- On delete, if the relevant archive setting is enabled:
  1. Ensure the `.arch/` subfolder exists within the item's parent directory
  2. Move the file into `.arch/` (preserve original filename)
  3. If a filename collision exists in `.arch/`, append a timestamp suffix
- No UI for browsing or restoring archived items — the `.arch/` folder is a passive safety net accessible via the file system
- Hard-delete still occurs when the archive setting is disabled

## Scope

- Wiki delete handler (main process)
- Kanban card delete handler (main process)
- Settings schema + Settings UI wiring
- No restore UI, no archive browser panel

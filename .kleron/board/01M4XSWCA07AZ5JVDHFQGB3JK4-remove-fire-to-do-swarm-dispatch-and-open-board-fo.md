---
taskId: 01M4XSWCA07AZ5JVDHFQGB3JK4
title: Remove Fire To Do (swarm dispatch) and Open board folder
status: in-progress
priority: medium
labels:
  - kanban
  - cleanup
  - 0.26.x
workstream: WS30
workstreamId: WS30-1
effort: medium
order: 124
created: '2026-10-14T18:13:05.470Z'
updated: '2026-10-22T15:58:54.682Z'
---
**Goal:** Remove two toolbar features that are never used. Spec: [[spec-kanban-upgrades]] §7 A1/A2 (decisions P4, P5).

### Scope
**Fire To Do: delete the whole swarm-dispatch feature**
- `KanbanSwarmDialog.vue`, `useSwarmDispatch` + `useSwarmDispatch.test.ts`
- Toolbar button and `fire-todo` emit (`KanbanToolbar.vue:86-99`, `170`, `196`); panel wiring (`KanbanPanel.vue:82-87`, `177-181`, `365`, `410`)
- Palette seed `kanban:fire-todo` (`src/shared/commands.ts:741-744`) + shortcut map entry (`1189`)
- Shortcut `kanban.fireTodo` (`src/shared/shortcuts.ts:83`, `190`); `App.vue:655-674` capture handler; `useKanbanCommands.ts:93-102`
- Setting `kanban.swarmConcurrency` (types/defaults/metadata/`SettingsKanban.vue:77-89`, `243-244`)
- `components.d.ts:113` entry

**Open board folder**
- Toolbar button (`KanbanToolbar.vue:120-126`, `173`); `KanbanPanel.vue:90`, `401-406`
- Palette seed `kanban:open-board-folder` (`commands.ts:771-774`); `useKanbanCommands.ts:201-212`
- Preload `kanbanOpenBoardFolder` (`src/preload/index.ts:1120`, `index.d.ts:654`); IPC `kanban:openBoardFolder` (`src/main/ipc/kanbanHandlers.ts:71-77`)

Line numbers are from 2026-10-14. Re-grep before deleting.

### Verify
- No remaining references: `grep -rn "swarm\|fireTodo\|fire-todo\|OpenBoardFolder\|open-board-folder" src`
- `__tests__/modes.test.ts` still passes after the setting is removed
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
Ships as a 0.26.x patch. Push → in-review.

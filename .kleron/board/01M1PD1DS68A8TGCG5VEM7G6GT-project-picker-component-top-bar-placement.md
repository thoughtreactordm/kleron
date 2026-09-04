---
taskId: 01M1PD1DS68A8TGCG5VEM7G6GT
title: Project Picker component + top-bar placement
status: in-progress
priority: high
labels:
  - picker
  - chrome
  - git
workstream: WS19
workstreamId: WS19-3
order: 0
created: '2026-09-04T14:26:52.837Z'
updated: '2026-09-04T15:17:13.446Z'
---
The new top-bar control that becomes the single owner of context switching. Built against the **single-root** model — multi-folder rows land in WS19-16.

## Placement

`TopMenu.vue`, between the File/View/Go menus and the layout preset selector. Replaces nothing there.

## Trigger

Workspace name, a vertical divider, then the active repo's branch and dirty dot:

```
[◧] my-workspace │ ⑂ ws19/picker ● ▾
```

With a single folder the name is the folder name, exactly as `BottomBar.vue` reads today. Detached HEAD shows the short SHA; a non-git folder shows the name with no divider.

## Dropdown sections (in order)

| Section | Contents |
|---|---|
| Folders | One row for the current folder — name, branch, dirty dot. (Multi-folder + row context menu is WS19-16) |
| Branches | Local branches of the active repo, filterable. Select to checkout; `Create branch…` inline |
| Worktrees | Named worktrees plus agent-created ones (`wt/<ts>-<hash>`, labelled with their bound card where `TaskWorktreeService` knows one). `Create named worktree…` inline |
| — | `Add Folder to Workspace…` (stub until WS19-16) |
| Recent | Recent projects, from the existing `recentProjects` store key |

`Save Workspace As…` / `Open Workspace…` deliberately live in the **File menu**, not here — the Picker navigates, the File menu configures.

Palette entry **Open Project Picker** bound to `ctrl_k ctrl_w`.

## Verify

Picker opens by click and by shortcut; branch checkout and branch creation work from it; the trigger tracks branch and dirty state live. `npm run lint && npm run typecheck`.

Spec §4 — `.kleron/wiki/spec-workspaces.md`

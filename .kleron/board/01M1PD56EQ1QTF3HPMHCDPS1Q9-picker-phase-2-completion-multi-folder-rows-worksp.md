---
taskId: 01M1PD56EQ1QTF3HPMHCDPS1Q9
title: 'Picker phase-2 completion: multi-folder rows, workspace management'
status: in-review
priority: medium
labels:
  - picker
  - workspace
  - chrome
workstream: WS19
workstreamId: WS19-16
dependsOn:
  - 01M1PD2Z2FD5VCNHHB97P7EYQG
  - 01M1PD1DS68A8TGCG5VEM7G6GT
order: 7
created: '2026-09-04T14:28:56.406Z'
updated: '2026-09-04T23:43:37.323Z'
---
Fill in everything the Picker stubbed out while the app was still single-root (WS19-3).

## Work

- **Folders section**: one row per workspace folder — name, branch, dirty dot, unavailable badge. Selecting sets the active repo.
- **Row context menu**: Remove from Workspace (refused for the PM root), Rename, Set as PM Root.
- **`Add Folder to Workspace…`** wired to `workspace:addFolder`, with the `duplicate` / `nested` / `claimed` rejections surfaced.
- **Recent** section gains recent *workspaces* alongside recent projects (new `recentWorkspaces` store key beside the existing `recentProjects`).
- **File menu**: `Save Workspace As…` and `Open Workspace…`. Deliberately not in the dropdown — the Picker navigates, the File menu configures.
- Trigger shows the workspace name; branch and dirty dot track the active repo.

## Commands and shortcuts

Palette: Add Folder to Workspace… · Remove Folder from Workspace… · Save Workspace As… · Open Workspace… · Switch Active Repo…
Shortcut: `ctrl_k ctrl_a` → Add Folder to Workspace…

## Verify

Add a second folder, switch active repo between them, save the workspace, close and reopen it from Recent. Removing the PM root is refused; `Set as PM Root` re-points the board, wiki and chat DB. `npm run lint && npm run typecheck`.

Spec §4, §8 — `.kleron/wiki/spec-workspaces.md`

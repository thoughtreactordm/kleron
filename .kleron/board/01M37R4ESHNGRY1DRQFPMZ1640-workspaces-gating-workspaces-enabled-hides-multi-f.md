---
taskId: 01M37R4ESHNGRY1DRQFPMZ1640
title: >-
  Workspaces gating: workspaces.enabled hides multi-folder entry points
  (Advanced-only by default)
status: in-review
priority: medium
labels:
  - experience-modes
  - workspaces
workstream: WS24
workstreamId: WS24-10
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
effort: medium
order: 27
created: '2026-09-23T18:23:33.679Z'
updated: '2026-09-29T18:35:17.730Z'
---
**Goal:** Multi-folder workspaces (WS19) are off by default in Lite and Nimble. `workspaces.enabled` (bool, min **advanced**; key lands in WS24-1). Single-folder projects are unaffected. Spec: [[spec-experience-modes]] § 4.8.

### Scope
When `workspaces.enabled` is false, hide or unregister:
- Commands and actions in `useWorkspaceCommands.ts` / `src/shared/commands.ts`: `workspace:add-folder`, `workspace:remove-folder`, `workspace:switch-active-repo`, `file:saveWorkspaceAs`, `file:openWorkspace`
- `PickerFoldersSection.vue` and the workspace/active-repo parts of `ProjectPicker.vue`. Branch/worktree switching stays as it is today.
- Add-folder and workspace entries in `TopMenu.vue`, `FileExplorer.vue` (multi-root affordances), `Welcome.vue` (open workspace / recent workspaces), and `App.vue` handlers
- Opening a `.code-workspace` / Kleron workspace file (dialog, drag-drop, recent list): refuse with a toast pointing to the setting

Other scope:
- **Already-open multi-root workspace when the flag turns off** (e.g. a Nimble downgrade): don't tear it down mid-session. It keeps working until closed, with add/remove hidden. `workspace.restoreLast` restores only the PM root while the flag is off.
- Agent side: if any Kleron MCP tool exposes workspace folder mutation, gate it too. `kleron_workspace_info` stays (read-only).
- Settings UI: a toggle in the relevant settings tab (General or Project Management), with a tier badge and a search entry.

### Verify
- In Nimble: no add-folder / save / open workspace anywhere (menus, palette, picker, explorer, welcome). Override `workspaces.enabled` → all of them are back.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.

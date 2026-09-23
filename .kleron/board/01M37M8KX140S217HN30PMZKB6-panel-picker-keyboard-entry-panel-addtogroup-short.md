---
taskId: 01M37M8KX140S217HN30PMZKB6
title: 'Panel picker keyboard entry: panel.addToGroup shortcut + command palette entry'
status: in-review
priority: low
labels:
  - layout
  - panels
  - picker
  - shortcuts
workstream: WS9
workstreamId: WS9-12
dependsOn:
  - 01M37M8BYV7B9N9W92BF8WANKA
effort: medium
order: 2
created: '2026-09-23T17:15:55.679Z'
updated: '2026-09-23T19:34:12.914Z'
---
**Goal:** Let the user open the panel picker without the mouse, so they can chain a shortcut straight into a digit (e.g. `ctrl_k ctrl_n` then `2` for a new terminal). Spec: [[spec-panel-picker]] D7.

### Scope
- Add a `panel.addToGroup` action to `src/shared/shortcuts.ts` with default `ctrl_k ctrl_n`. That chord is free today; it sits in the `ctrl_k ctrl_t` new-terminal family. Adding it there makes it rebindable through the existing shortcut settings. Confirm it surfaces in `KeyboardShortcutsSettings.vue`.
- Add a command palette entry, "Panels: Add Panel to Group…", in `usePanelCommands.ts`, bound to the same action.
- **Open request:** add a `panelPickerRequest` ref (`{ groupId, nonce }`) and `requestPanelPicker(groupId?)` to the layout store. The matching `PanelTabAdd` watches it and opens its popover. This is the same nonce pattern as `chatStore.agentPickerRequest` and `AgentSelectorBar.vue:130–140`, not a new service.
- **Target group resolution:**
  - Use the active Dockview group if it's a standard group.
  - Otherwise use the most recently active standard group, which means the layout store starts tracking it off `onDidActiveGroupChange`.
  - Otherwise use the first standard group.
  - Otherwise show a toast.
- If the target group's tab strip is scrolled or its "+" is hidden, the popover still has to anchor sensibly. Check this in edge groups.

### Verify
- In the live app:
  - from the chat composer, the shortcut followed by `2` spawns a terminal in the last-used standard group
  - from a focused right group, it opens that group's picker
  - rebinding it in settings works
- `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.

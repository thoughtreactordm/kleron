---
taskId: 01M3HWA8CRDKDNSBCRGQCHPJWB
title: Add recovery actions to user-facing error toasts
status: backlog
priority: medium
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-5
order: 122
created: '2026-09-27T16:49:02.342Z'
updated: '2026-09-27T16:49:02.342Z'
---
Error toasts often report a failure without a direct next step. Modelled on the git unreadable-repo report in `src/renderer/src/stores/git.ts` (~line 75), error toasts should carry action buttons (`Retry`, `Copy command`, `Open settings`) whenever a remedy exists. `notifyError` already accepts `actions`.

### Scope

- `src/renderer/src/stores/git.ts`: actions for unsafe or unreadable repositories (`Open Git panel`, `Retry`) and for push/fetch errors (`Retry`, `Copy git command`).
- `src/renderer/src/stores/terminal.ts` and CLI runners: actions on spawn or command failures (`Copy command`, `Open settings`).
- `src/renderer/src/stores/settings.ts`: actions on settings persistence failure (`Retry`, `Reset to default`).
- `src/renderer/src/composables/useEditorPanel.ts` and file operations: actions on failed open or save (`Retry`, `Reveal in explorer`).
- Configure buttons through `notifyError({ actions: [...] })`.

### Acceptance

- [ ] Git repository and sync error toasts offer relevant actions (Retry, Copy command, or Open Git panel).
- [ ] Terminal and command failures offer Copy command or Open settings.
- [ ] Settings and file persistence failures offer Retry or Reset.
- [ ] Action handlers run safely without unhandled promise rejections.

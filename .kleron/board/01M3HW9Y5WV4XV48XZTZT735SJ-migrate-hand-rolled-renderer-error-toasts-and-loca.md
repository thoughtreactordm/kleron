---
taskId: 01M3HW9Y5WV4XV48XZTZT735SJ
title: >-
  Migrate hand-rolled renderer error toasts and local failure helpers to
  notifyError
status: todo
priority: medium
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-3
order: 29
created: '2026-09-27T16:48:51.883Z'
updated: '2026-11-10T22:10:37.867Z'
---
Renderer files still call `toast.add` / `useToast().add` with `color: 'error'` directly, with inconsistent icons, differing timeouts, and no shared deduplication. This card migrates those hand-rolled error toasts to `notifyError` (`src/renderer/src/utils/notifyError.ts`) and standardizes error titles, descriptions, and icons.

Several stores already use `notifyError`: `stores/app.ts`, `preview.ts`, `widgets.ts`, `agentRuns.ts` and `chat.ts` (also `projectGit.ts` and `prose.ts`). They are the model for the rest.

### Scope

Hand-rolled error toasts to migrate, found by searching renderer `.ts` / `.vue` files outside tests for `toast.add` with `color: 'error'`. Re-run that search when starting, because the pattern can miss toasts whose title contains braces. Non-toast uses of `color: 'error'` (menu items, status badges, `toolFacts.ts`, `runStatusStyle.ts`, `proseRichBlocks.ts`) are not in scope, nor is `notifyError.ts` itself.

- Stores: `stores/git.ts`, `stores/terminal.ts`, `stores/wellbeing.ts`
- Git: `composables/useGitActions.ts`, `useGitCommands.ts`, `useWorktreeActions.ts`, `components/code/DiffTab.vue`
- Kanban: `components/panels/kanban/KanbanPanel.vue`, `composables/useKanbanCardActions.ts`, `useKanbanCardMenu.ts`, `useKanbanCommands.ts`, `useKanbanDnd.ts`
- Artifacts: `components/panels/ArtifactPanel.vue`
- Settings: none found
- Hub / squad: none found
- Other: `components/panels/chat/Chat.vue`, `composables/useChatSend.ts`, `useAgentCommands.ts`, `useKickoff.ts`, `useFileDrop.ts`, `useWorkspaceCommands.ts`
- Deferred (WS36): Prose files that hand-roll toasts (`ProsePanel.vue`, `ProsePromoteModal.vue`, `ProseSaveToModal.vue`, `useProseContext.ts`, `useProseImages.ts`).

Decision point, `toastLayoutWarning` in `src/renderer/src/stores/layout.ts` (~line 990, four call sites):

- It is still hand-rolled: `color: 'warning'`, icon `i-lucide-layout-template`, with a try/catch and `console.warn` fallback.
- `NotifyErrorOptions` has no `color` field and hardcodes `color: 'error'`.
- Either add a narrow warning option to `notifyError` and migrate it, or leave this helper as it is.

Standardize icons to `i-lucide-circle-alert` (the `notifyError` default) or a relevant domain icon, and unify title and description formats. Follow `src/shared/errorStrategy.ts`: user-facing failures go through `notifyError`, `reportCritical` plus a toast covers bucket-3 failures, and `swallowTransient` stays for polls.

### Out of scope

- The main-process notifications service (`src/main/services/notifications/`).

### Sequencing

This card shares call sites with WS26-2 and WS26-5. Work the three in sequence, not in parallel.

### Acceptance

- [ ] Hand-rolled `toast.add({ color: 'error', ... })` calls in the files listed above are replaced with `notifyError`.
- [ ] The `toastLayoutWarning` decision is made and recorded: migrated with a warning option, or deliberately kept.
- [ ] Migrated call sites get the shared 3-second deduplication window.
- [ ] Icons and message structure are consistent across migrated components.

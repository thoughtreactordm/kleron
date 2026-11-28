---
taskId: 01M3HWA8CRDKDNSBCRGQCHPJWB
title: Add recovery actions to user-facing error toasts
status: todo
priority: medium
labels:
  - error-handling
workstream: WS26
workstreamId: WS26-5
order: 31
created: '2026-09-27T16:49:02.342Z'
updated: '2026-11-10T22:10:37.902Z'
---
Error toasts often report a failure without a direct next step. Error toasts should carry action buttons (`Retry`, `Copy command`, `Open settings`) whenever a remedy exists. `notifyError` (`src/renderer/src/utils/notifyError.ts`) already accepts `actions`, and several call sites use it. Follow those:

- `TerminalTab.vue` (`Turn off` on a terminal failure) and `useChatSend.ts` (`Retry` on a failed send, ~416) go through `notifyError`.
- `useProviderAccounts.ts` (`Retry`, `Try again`) and `useAgentCommands.ts` (`Retry` on a Kiro model list failure, ~276) do the same.
- `HubNeedsYou.vue` and `HubSquadAsk.vue` also use `notifyError` actions.
- `useEditorDiskSync.ts`, `useExplorerFileOps.ts` (`Undo`) and `useWorktreeActions.ts` (`Open Terminal`) build the same buttons on a raw `useToast().add`. Migrating those is WS26-3, not this card.

This card shares call sites with WS26-2 (fire-and-forget promises) and WS26-3 (hand-rolled toasts). Land WS26-3 first so toasts are on `notifyError`, then WS26-2 so every handler catches. Add the actions here last, so each file is touched once.

### Scope

- `src/renderer/src/utils/notifyError.ts`: `NotifyErrorAction.onClick` is typed `() => void`, so an async action like Retry can reject unhandled. Widen it to `() => void | Promise<void>` and catch inside `notifyError`, reporting a failed action through `notifyError` itself so it cannot loop. Recommended over making every handler catch.
- `src/renderer/src/stores/git.ts`: the unreadable-repo report in `setRepoFailure` (~60-89) is still a raw `useToast().add`, not `notifyError`. Convert it and add `Open Git panel` and `Retry` (re-run `refresh()`).
- Git sync failures. Push, pull and fetch errors in `useGitActions.ts` (~313-370) only call `showError`, which shows the message inline in the Git panel. The palette path in `useGitCommands.ts` (`runGitOp`, ~51) shows a raw error toast. Add `Retry` and `Copy git command` to both.
- `src/renderer/src/stores/terminal.ts`: spawn failures (~322 and ~363) only call `console.error` and mark the tab exited, which is a silent failure. Add `notifyError` with `Retry`, plus `Copy command` or `Open settings` where it applies.
- `src/renderer/src/stores/settings.ts`: `set()` and `flushKey` revert the value and re-throw (or reject the waiters) without a toast. The store does not report. Put `Retry` and `Reset to default` in the callers that catch, or in a thin wrapper. `reset()` (~124) already exists.
- Editor open: the `useEditorPanel.ts` open failure (~116) already uses `notifyError` but has no actions. Add `Retry` and `Reveal in Explorer` (reuse `revealInFileManager` from `useExplorerFileOps.ts`).
- Editor save: failures do not surface in `useEditorPanel.ts`. The save path is `writeToDisk` in `components/code/CodeTab.vue` (~209-228), where a failed write to a regular file only calls `console.error`. That is a silent failure. Report it with `Retry` and `Reveal in Explorer`. Check the other `fsWriteFile` callers: `stores/code.ts` `saveAllDirty` (~707, hidden-space tabs), `DiffTab.vue` (~353), `WikiEditView.vue` (~76) and `useProseFiles.ts` (~82, ~116).
- New surfaces to consider, each as its own small piece:
  - `useExplorerFileOps.ts` failures (~205, ~220, ~312): `Retry`.
  - `HubNeedsYou.vue` and `HubSquadAsk.vue` action failures.
  - Space menu actions. `useSpaceMenu.ts` only builds the menu items, so the failure reports are in `useSpacesStrip.ts` (~417, ~466, ~667, ~714).
  - Provider sign-in and CLI start failures in `useProviderAccounts.ts` and `useAgentCommands.ts`. Some have `Retry` already, so fill the gaps.

### Acceptance

- [ ] Git repository and sync error toasts, in the panel and the palette, offer relevant actions (Retry, Copy command, or Open Git panel).
- [ ] Terminal spawn failures report through `notifyError` with Retry, and offer Copy command or Open settings where they apply.
- [ ] Settings and file persistence failures, including a failed editor save, offer Retry or Reset.
- [ ] `NotifyErrorAction.onClick` may return a Promise, and a rejecting action is caught and reported inside `notifyError`, with no unhandled promise rejections.

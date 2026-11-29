---
taskId: 01M3J58XBWYCKGKR62WKA4MC96
title: 'diagnostics: log space lifecycle, chat-db skips and checkout-confirm outcomes'
status: in-progress
priority: high
labels:
  - diagnostics
  - error-handling
workstream: WS26
workstreamId: WS26-6
order: 4
created: '2026-09-27T19:25:35.605Z'
updated: '2026-11-29T22:51:44.844Z'
---
**B0 prod-build QA (0.23.2, 2026-09-27) could not verify four results from `diagnostics.jsonl`, because the flows behind them leave no line in the log. Projects are now spaces (WS35), so the scope below is the space lifecycle.**

- P2 (switching projects): `other-repo` appears 0 times. Opens and closes aren't logged.
- P3/P4 (dirty-checkout confirm): `checkout` appears 0 times. The dialog's outcome isn't logged.
- Chat-db (01M3HZE76W…): `createMessage skipped` appears 0 times, because it was `console.debug` and the console tee drops debug.

None of the original branch's code landed (`fix/diagnostics-gaps` does not exist). Start from the current integration branch.

### State now
- **Chat-db skip: done.** `src/main/services/ChatDatabase.ts:526` logs `console.warn('[chat-db] createMessage skipped — conversation missing:', …)`, which the console tee writes to `diagnostics.jsonl`. The `ouro-*` carve-out is gone with Ouro.
- **Renderer helper: missing.** `src/renderer/src/diagnostics/install.ts` exports only `installRendererDiagnostics`. There is no `diagEvent`.
- **Space lifecycle: unlogged.** `space:open`, `space:show`, `space:hide`, `space:suspend` and `space:close` are registered in `src/main/ipc/projectHandlers.ts:415-427` with no `getDiagnosticsLog().record(...)` call. `src/main/ipc/spaceHandlers.ts` holds only the space registry (`spaces:list`, `upsert`, `setPinned`, `rename`, `remove`, `reveal`), so it has no lifecycle events to log.
- **Checkout confirm: unlogged, and the old unmount bug is moot.** `PickerBranchesSection.vue` is gone. The confirm is `src/renderer/src/components/picker/DirtyCheckoutDialog.vue`, opened with `useOverlay` from `selectBranch` in `src/renderer/src/components/picker/RepoSwitcher.vue:513-531`, so it mounts at the app root and survives the popover closing. Its two options are Abort (`close(false)`) and Continue (`close(true)`).

### Work
1. **Renderer helper first.** Add `diagEvent(tag, msg, data?)` to `src/renderer/src/diagnostics/install.ts`, with a unit test: it sends a report when diagnostics is on and does nothing when it's off. WS26-7 and WS26-9 depend on it.
2. **Space lifecycle.** Record `space:open`, `space:show`, `space:hide`, `space:suspend` and `space:close` from `projectHandlers.ts` at `info`, each with the space id and root. A refused open (`opened.ok` false) records at `warn` with its reason.
3. **Relaunch restore.** In `restoreLiveSpacesInMain` (`projectHandlers.ts:347`), record each space brought back and each entry pushed to `restoreFailures` (name, reason, holder), plus the catch that currently only does `console.error`. Include the space id and root.
4. **Checkout confirm.** Log under a `git:checkout-confirm` tag from `RepoSwitcher.vue`: `shown`, then `abort` or `continue`, with the branch name and the space id. Also log the checkout failure that follows a Continue, if it isn't already reported.

### Acceptance
- [ ] Unit test for `diagEvent`: reports when diagnostics is on, no-op when off.
- [ ] Opening, showing, hiding, suspending and closing a space each leave a line in `diagnostics.jsonl` with the tag, space id, root and outcome.
- [ ] A relaunch restore leaves one line per space restored, and one per failure with its reason.
- [ ] A dirty-checkout confirm leaves `git:checkout-confirm` lines with the branch, space id and outcome (`abort` or `continue`).
- [ ] The chat-db skip is already covered by `ChatDatabase.ts:526`. Check it once in the next QA build.
- [ ] Next QA build: P2, P3/P4 and the chat-db skip can each be checked from `diagnostics.jsonl` alone.

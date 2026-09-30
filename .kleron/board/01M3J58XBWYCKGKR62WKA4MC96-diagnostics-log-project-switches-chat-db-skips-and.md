---
taskId: 01M3J58XBWYCKGKR62WKA4MC96
title: 'diagnostics: log project switches, chat-db skips and checkout-confirm outcomes'
status: in-progress
priority: high
labels:
  - diagnostics
  - error-handling
workstream: WS26
workstreamId: WS26-6
effort: small
order: 123
created: '2026-09-27T19:25:35.605Z'
updated: '2026-09-27T19:25:35.605Z'
---
**B0 prod-build QA (0.23.2, 2026-09-27) could not verify four results from `diagnostics.jsonl`, because the flows behind them leave no line in the log.**

- P2 (switching projects): `other-repo` appears 0 times. Project opens and closes aren't logged.
- P3/P4 (dirty-checkout confirm): `checkout` appears 0 times. The dialog's open and outcome aren't logged.
- Chat-db (01M3HZE76W…): `createMessage skipped` appears 0 times. It's `console.debug`, and the console tee drops debug.

Branch `fix/diagnostics-gaps` (worktree `.claude/worktrees/fix-diag-gaps`), based on `feat/ws25-0-24` because WS25 rewrites the same diagnostics files. Uncommitted.

### Changes
- `src/main/ipc/projectHandlers.ts`: `project:setPath` records `project:open` or `project:close`, with the previous project and the new workspace roots.
- `src/main/services/ChatDatabase.ts:379`: the FK-miss skip logs at `warn`, except for Ouro `ouro-*` keys, which hit it by design and stay at `debug`.
- `src/renderer/src/diagnostics/install.ts`: exported `diagEvent(level, tag, msg, data?)` for one-off UI events. It does nothing while diagnostics is off.
- `src/renderer/src/components/picker/PickerBranchesSection.vue`: `git:checkout-confirm` logs `shown`, `abort`, `continue`, `dismissed` (overlay or Esc) and `unmounted while open`.

### Likely P3/P4 cause, from reading the code (not yet reproduced)
`onSelectBranch` emits `close` and then sets `showDirtyModal = true`. Both hosts (`GitBranchMiniPicker.vue`, `ProjectPicker.vue`) render the section inside a `UPopover #content` slot, so closing the popover unmounts the modal with it. The `unmounted while open` warning will confirm this on the next QA run. Fix it separately: lift the modal to the host, or defer `emit('close')` until the modal resolves.

### Acceptance
- [ ] Unit test: `diagEvent` sends a report when diagnostics is on and does nothing when it's off.
- [ ] Node typecheck passes. (Web typecheck in a fresh worktree fails only on generated auto-import globals; run it with `auto-imports.d.ts` present.)
- [ ] Open as its own PR, stacked on the WS25 diagnostics PR or rebased onto the integration branch once WS25 merges.
- [ ] Next QA build: P2, P3/P4 and the chat-db skip can each be checked from `diagnostics.jsonl` alone.

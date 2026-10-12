---
taskId: 01M3M8AX6H8D5JH6G157P52CVX
title: Rewind a conversation and its code to an earlier prompt
status: backlog
priority: medium
labels:
  - chat
  - git
  - ux
workstream: WS10
workstreamId: WS10-17
order: 132
created: '2026-09-28T15:00:00.000Z'
updated: '2026-10-12T13:11:14.244Z'
---
**There is no way to roll a conversation back to an earlier prompt, or revert the workspace to the git state it was in at that point — unlike Claude Code CLI's native `/rewind`.**

`src/renderer/src/types/chat.ts:158` already has `baselineSha?: string` on `ChatMessage`, and `dispatchQueued` in `Chat.vue:1613-1638` captures `msgBaselineSha`/`msgUntrackedBaseline` (via `window.api.gitHeadSha()` / `gitDiffNames('HEAD')`) on every user message — the foundation the doc describes is real. But none of `truncateMessagesAfter`, `gitRestoreToCommit`, or `rewindToMessage` exist anywhere in the codebase (`git grep` on `origin/0-24-0-integration` for all three, and for "Rewind to here", returns nothing). `UserMessage.vue` (`src/renderer/src/components/chat/UserMessage.vue`) is a bare `UChatMessage` wrapper with only a `#content` slot — no action buttons, no hover menu, no context menu today.

## Work
- **DB truncation.** `ChatDatabase.ts` has no bulk truncate; the closest precedent is `deleteMessage` (`ChatDatabase.ts:520`), which deletes one row and, in the same transaction, updates `conversations.messageCount` and recomputes `lastMessagePreview`. The renderer already has a multi-message removal path to model this on: `removeLastTurn` (`chat.ts:2135`) pops the last user+agent pair, calls `window.api.chatDeleteMessage(id)` per message, and mirrors the summary bookkeeping by hand (`chat.ts:2170-2178`) since it doesn't go through `deleteMessage`'s transaction. Either add a real `truncateMessagesAfter(projectPath, conversationId, messageId)` using `sortOrder` (not rowid/timestamp — that's the actual ordering column) in one transaction, or generalize `removeLastTurn`'s loop to an arbitrary cut point. Wire it through IPC the same way `chat:deleteMessage` is (`chatDbHandlers.ts:89`, resolves the project via `requireProject()`) and expose it from preload next to `chatDeleteMessage` (`index.ts:878`, `index.d.ts:489`).
- **Live session invalidation — the part the source doc misses entirely.** Truncating Kleron's stored messages does not truncate what the CLI process itself remembers. `removeLastTurn` already solves this for the single-turn case: it clears `state.chatSession.claudeSessionId = undefined` (`chat.ts:2178`) so the *next* turn starts a fresh session instead of resuming one that still contains the removed turn (see the `stopCurrentTurn` doc comment on `!isAlive` replay, `chat.ts:2216-2219`, for the same mechanism). `rewindToMessage` must do the same — clear the session id (and likely kill the live stream session outright if one is running) so a follow-up prompt doesn't have the rewound turns replayed back into context by the CLI.
- **Git restore.** Add `git:restoreToCommit` in `gitHandlers.ts`, following the existing `cwd`-aware pattern in `git:diffPatch` (`gitHandlers.ts:415-430`: `const g = cwd ? createGit(cwd) : getGit()`) and `assertSafeRef(ref)` (`gitHandlers.ts:30`) for ref validation. Prefer `git.checkout([safeRef, '--', '.'])` over `reset --hard` — `git:discardAll` (`gitHandlers.ts:455`) is the nearest existing checkout-style restore, and `checkout -- .` doesn't move `HEAD` or touch commits the way `reset --hard` does.
- **Untracked files are not covered by `git checkout -- .`.** `untrackedBaseline` is captured per message (`Chat.vue:1638`) specifically so a restore can reconcile it, but the doc's `gitRestoreToCommit` sketch never uses it. Decide: diff current untracked files against the stored baseline and delete anything created since, or explicitly scope this card to tracked-file restore only and call out untracked cleanup as a non-goal.
- **Store action.** Add `rewindToMessage(convId, messageId, { revertCode })` to `chat.ts`. For loading the target prompt back into the composer, there is no `setComposerDraft` (the doc's name doesn't exist anywhere) — the real precedent is `restorePromptToInput()` in `Chat.vue:1229`, a local closure that sets `input.value` directly; decide whether to lift that to a store-level draft setter or call it from `Chat.vue` after `rewindToMessage` resolves.
- **UI.** `UserMessage.vue` has no action surface to extend — per house rule (Golden Rule 2, AGENTS.md), check `UChatMessage`'s `actions` prop before hand-building a hover button or menu. Add a "Rewind to here" action (`i-lucide-undo-2`) that opens a `UModal` confirmation: prompt summary + timestamp, a `USwitch` for "also revert workspace files to git checkpoint" enabled only when `msg.baselineSha` is set, and a confirm button.

## Verify
1. Send several prompts in a conversation, each producing a git-tracked file edit. Open "Rewind to here" on an earlier user message with "revert files" off. Confirm: later messages disappear from the transcript and from SQLite (reload the app and check they don't come back), the prompt loads into the composer, and workspace files are unchanged.
2. Repeat with "revert files" on. Confirm tracked files return to the state captured at that message's `baselineSha`.
3. Create a new untracked file after the rewind point, then rewind again with "revert files" on. Confirm the behavior matches whatever this card scoped for untracked files (removed, or explicitly left in place) — not silently ignored.
4. After a rewind, send a new prompt. Confirm the agent's reply does not reference the rewound-away turns (proves the session was actually invalidated, not just the transcript trimmed).
5. Attempt "Rewind to here" on a message with no `baselineSha` (e.g. one from before this feature existed, or an edge case) — the "revert files" switch should be disabled, not silently no-op.
6. `npm run lint && npm run typecheck`.

## Open questions
- Conversation-only / code-only / both — the doc describes Claude Code CLI's three-mode picker; this card as scoped only has a single "revert files" toggle plus always-truncate-conversation. Confirm whether a code-only mode (keep chat, revert files) is in scope or deferred.
- Whether killing/restarting the live stream session on rewind should happen immediately or lazily on the next send (mirroring `stopCurrentTurn`'s soft-stop / `!isAlive` replay design instead of a hard kill).

## Gemini brand: the server can rewind (WS21-36, live 2026-10-03)

For Antigravity chats, the language server can perform both the code revert and the conversation rewind.
`GetRevertPreview {cascadeId, stepIndex}` returns per-file diff previews for workspace modifications made after a given step.
`RevertToCascadeStep {cascadeId, stepIndex, overrideConfig: {plannerConfig: {requestedModel: {model}}}}` reverts workspace files and truncates the trajectory back to that step in a single call.
Verified in a scratch workspace: a created file was deleted, a modified file was restored to its original contents, 16 trajectory steps were cut to 1, and the cascade continued normally.
The git-checkout path planned on this card remains for Claude and other CLI brands.
For Gemini, workspace restore can use the server RPC instead of git checkout.
Kleron still needs to handle its own chat DB message truncation and reset the session's trajectory cursor (`trajectoryCursor` in `session.ts`) to match the cut.
Probe: `__live__/schemaRpcs.live.ts`, case E7b (`npm run probe:cascade`); results land in `docs/plans/cascade-probe-results/schema-rpcs-E7b-*.json`.

---
taskId: 01M3M8AX6F2C60JSG274QDASF2
title: Stop marker system message on turn stop
status: done
priority: medium
labels:
  - chat
  - ux
workstream: WS10
workstreamId: WS10-16
order: 48
created: '2026-09-28T15:00:00.000Z'
updated: '2026-11-27T15:50:50.875Z'
---
**Stopping a turn leaves the partial reply sitting in the transcript with no indication the user cut it off.**

`stopCurrentTurn` in `src/renderer/src/stores/chat.ts:2200` interrupts the agent and returns the captured prompt (for reinstate), but never constructs or pushes a `ChatMessage`. `ChatMessageRole` already includes `'system'` (`src/renderer/src/types/chat.ts:4`), and rendering is already wired: `ChatMessageItem.vue:4-8` shows `msg.role === 'system'` as centered muted text. No code currently builds a system message anywhere in `chat.ts` — the closest precedent is the permission-decision "echo" at `chat.ts:1990-2005`, which pushes to `state.messages` (or calls `addMessage`/`addMessageTo`) and conditionally calls `persistMessage`.

## Work
- Decide where the marker is built. The store can't decide the two-line vs one-line wording on its own — `composerHadInput` doesn't exist in `chat.ts`; whether the prompt actually lands back in the composer is only known in `Chat.vue:onStopTurn` (`Chat.vue:1368`) after its `!input.value.trim()` check. Either add the marker there (via `addMessageTo`, `chat.ts:892`) after computing `reinstated`, or have `stopCurrentTurn` accept/report enough info for the caller to append it.
- Only emit a marker when a turn was actually interrupted — the `else return ''` branch (`chat.ts:~2229`, no active terminal) must not produce one.
- `stopCurrentTurn` is also called from the queue-push path (`Chat.vue:1763`, `pauseQueue: false`; see the comment at `Chat.vue:1754` — "`stopCurrentTurn` → `dispatch` pair, not a Claude-only code path"). That call is an internal push, not a user Stop — it must not add a marker.
- Persist the marker like the echo pattern does: `persistMessage(realConvId, msg)` (`chat.ts:2431`) needs a real conversation id; follow the guard used near `chat.ts:1898` for the case where the conversation hasn't been created yet (draft state).
- Wording: `"Stopped by you."` when nothing is reinstated, `"Stopped by you. Prompt restored to composer."` when it is.

## Verify
1. Start a turn, click Stop (or press the bound `chat.stopTurn` shortcut) with the composer empty. A centered muted system line appears below the interrupted bubble reading "Stopped by you. Prompt restored to composer."
2. Repeat with text already typed in the composer (so the prompt isn't reinstated). The line reads "Stopped by you." only.
3. Queue a message and let it push into a streaming turn (the `pauseQueue: false` path). No stop marker appears — that interrupt is a normal continuation, not a user-visible stop.
4. Reload the conversation (or reopen the app) and confirm the marker persisted (it's still in the transcript after a fresh load from SQLite).
5. `npm run lint && npm run typecheck`.

## Open questions
- Should the marker be undoable/removed if the user's very next action is "retry" on the interrupted bubble, or does it just stay in history like any other message?

## Resolution (2026-11-27)

Landed in PR #204 (with red badges from PR #211): `src/shared/chatStopMarker.ts` gives `cancelled` and `stopped` kinds, the "Stopped by you" marker is persisted and rendered in `AgentMessage.vue` / `UserMessage.vue`, a push writes no marker, and Retry removes the marker (tests in `chat.stopMarkers.test.ts`). The badge reads "Stopped by you" without the card's "Prompt restored to composer." clause; telling the user the prompt came back is covered by WS10-15 (toast). Closed in the 2026-11-27 ticket hygiene pass.

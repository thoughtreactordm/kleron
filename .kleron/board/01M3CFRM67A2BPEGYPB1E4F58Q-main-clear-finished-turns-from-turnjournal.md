---
taskId: 01M3CFRM67A2BPEGYPB1E4F58Q
title: 'main: clear finished turns from TurnJournal'
status: in-review
priority: medium
labels:
  - main-process
  - memory
workstream: WS25
workstreamId: WS25-9
effort: low
order: 18
created: '2026-09-25T14:33:29.530Z'
updated: '2026-09-25T20:51:24.874Z'
---
**`TurnJournal` keeps up to 1,000 events per terminal after the turn has ended, and some of those entries are never removed.**

- **Dead data after a turn ends.** `src/main/services/TurnJournal.ts:41` only marks the entry `active = false`. `activeTurn()` never returns an inactive entry, so the events it keeps, full `toolInput` included, are never read again. They stay until the next `turn:start` on that terminal.
- **Entries that are never removed.** `forget()` is called only from `AgentSessionService.stop()` (`:123`). Headless terminals, delegate runs, Ouro runs and idle-reaped sessions keep their entry for the life of the process.
- **Misleading comment.** `WindowManager.ts:158-160` says `agentSessionService.stopAll()` frees journal entries. It doesn't.
- **Size:** up to 1,000 events × roughly 0.5–1 KB for every terminal ID ever seen (estimated; no real turn capture was available).

## Work

- At `TurnJournal.ts:41`, delete the entry when a terminal event arrives: `if (TURN_TERMINAL.has(event.type)) this.entries.delete(event.agentId)`. Replay only needs in-flight turns.
- Make `stopAll()` clear the journal, or fix the comment.

## Test

- After `turn:start … turn:end`, `activeTurn(id)` is null and the map no longer holds the id.
- An in-flight turn still replays.

## Verification

`npx vitest run src/main/services/__tests__/TurnJournal.test.ts`, then `npm run lint && npm run typecheck`.

Report: finding M4.

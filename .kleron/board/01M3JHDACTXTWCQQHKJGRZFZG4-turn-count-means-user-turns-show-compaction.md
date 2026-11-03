---
taskId: 01M3JHDACTXTWCQQHKJGRZFZG4
title: Turn count means user turns; show compaction
status: todo
priority: medium
labels:
  - ctx
  - usage-hud
  - claude
triageKind: bug
order: 61
created: '2026-09-27T22:57:42.786Z'
updated: '2026-11-03T21:56:24.627Z'
---
Card C4 of the ctx + plan usage review (2026-09-27). Its dependency on C1 (`01M3JHD62G…`) was removed on 2026-11-03 because that card no longer exists on the board.

### Validated 2026-11-03 (`0-27-1/pkm-and-evaluation`)
Both findings are still live; the line numbers have moved since the review.

**F4: the turn count includes auto-resumes.** `StreamParserService` increments `initCount` on every `system/init` (`src/main/services/StreamParserService.ts:699`) and reports it as `turnCount` (`:1717`). The `ChatUsageHUD.vue:12` label reads it, and it is also persisted to `agent_runs.turn_count` (`ChatDatabase.ts:~689`). When the CLI auto-resumes after a background task's `task_notification`, it emits another `init`, so one user prompt reads as "2 turns". Codex (`CodexParserService.ts:236`, per `turn.started`) and Kiro (`turnsCompleted`) are unaffected.

**F12: compaction isn't handled.** `StreamParserService` has no `compact` handling anywhere. The Claude Agent SDK documents the frame as `{ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual' | 'auto', pre_tokens } }`, which answers the old open question 5 apart from confirming it live over `--output-format stream-json`. It carries no post-compaction size.

### Fix
- **Turn count:** count user turns, not inits. `ClaudeStreamSession` has a single user-message write site (`src/main/services/ClaudeStreamSession.ts:~590`, the `type: 'user'` NDJSON). Have it call a parser hook (e.g. `streamParserService.noteUserTurn(terminalId)`) that increments a `userTurnCount`, and report that as `turnCount`. Keep `initCount` for its existing uses (the `agent:started` vs `turn:start` split and `sessionStartedAt`). For the one-shot `-p` transport, `initCount` already equals the number of user turns.
- **Compaction:** on `system/compact_boundary`, clear `contextUsedTokens` (the next `assistant` frame repopulates it), then emit a usage event with a `compactedAt` (plus `trigger` and `preTokens`) so the HUD can show a short "compacted" note.

### Files
- `src/main/services/StreamParserService.ts` (init handling around 690-735, the usage event around 1705-1720, a new `compact_boundary` branch next to the `task_*` handlers)
- `src/main/services/ClaudeStreamSession.ts` (the user write site)
- `src/shared/` usage event type (new optional `compactedAt`/`compactTrigger`/`preTokens` fields)
- `src/renderer/src/components/chat/ChatUsageHUD.vue` (the compacted note)

### Acceptance
- [ ] One user prompt that parks on a background task and auto-resumes reads "1 turn" (fixture test: two `init`s, one user write → `turnCount === 1`).
- [ ] A `compact_boundary` frame clears `contextUsedTokens` and emits a usage event, and the HUD shows a short "compacted" note.
- [ ] Capture one real `/compact` over stream-json to confirm the frame shape, and add it as a fixture.

---
taskId: 01M3JHDACTXTWCQQHKJGRZFZG4
title: Turn count means user turns; show compaction
status: triage
priority: medium
labels:
  - ctx
  - usage-hud
  - claude
triageKind: bug
dependsOn:
  - 01M3JHD62G2Y70S2C02WV7ACF0
order: 9
created: '2026-09-27T22:57:42.786Z'
updated: '2026-09-27T22:58:11.438Z'
---
Card C4 of the ctx + plan usage review (2026-09-27). Sibling cards: C1 = 01M3JHD62G…, C2 = 01M3JHD7GG…, C3 = 01M3JHD90N…, C5 = 01M3JHDBSX…, C6 = 01M3JHDCYV….

Depends on: C1 (01M3JHD62G2Y70S2C02WV7ACF0)

## Why
F4, F12.

Turn counting currently increments on every `system/init` frame, including internal auto-resumes following background task completions, causing a single user turn to register as multiple turns. Additionally, the stream parser lacks compaction event handling, leaving the context bar displaying stale pre-compaction values until a subsequent assistant frame arrives.

## Findings covered

### F4: `turnCount` counts CLI `system/init` frames, including auto-resumes after background tasks

- **Severity**: medium
- **Status**: CONFIRMED (n=1)
- **Brand(s)**: Claude
- **File:line**: `src/main/services/StreamParserService.ts:487-488`, `1425`

What happens. `turnCount: this.initCount` (`1425`), incremented on every `system/init` (`487`). In the capture there is one user prompt; the CLI emits `init` at line 1 and again at line 20 when it auto-resumes after the subagent's `task_notification` (the second `result` carries `"origin":{"kind":"task-notification"}`). The HUD shows "2 turns" for one user message.

Failure scenario. Any turn that parks on background work (`run_in_background` Bash, `Task` subagent) adds one to the turn count per auto-resume; a long agentic turn with three background waits reads as four turns.

Fix direction. Count `turn:start` frames that follow a user send (the session layer knows when it wrote to stdin), or exclude inits whose subsequent `result.origin.kind === 'task-notification'`. Decide what "turn" means for the label (user turns is what a reader assumes).

Verify. Fixture from the capture: assert `turnCount === 1` after line 23.

### F12: No compaction handling; ctx bar stale after auto or manual compact until the next assistant frame

- **Severity**: low
- **Status**: CONFIRMED (absence) / PLAUSIBLE (event name)
- **Brand(s)**: Claude
- **File:line**: `src/main/services/StreamParserService.ts:478-624`

No `compact` handling exists in the parser (`478-624` covers `init`, `task_*` only). After an auto or manual compaction the bar keeps the pre-compact value until the next `assistant` frame; the user sees no signal that context was reset. The CLI's compaction frame is believed to be `system` with `subtype: 'compact_boundary'` and `compact_metadata.pre_tokens` (PLAUSIBLE; not in any capture here). Fix: on that frame, clear `contextUsedTokens` (or set it to the reported post-compact size if present) and emit a usage event; optionally a one-line "compacted" note in the HUD.

## Scope
`StreamParserService.ts` init and result handling; `ClaudeStreamSession.ts` (knows when a user message was written); HUD copy.

## Files
- `src/main/services/StreamParserService.ts:478-624`, `487-488`, `1425` (system/init handling, turnCount accounting, and compaction event handling)
- `src/main/adapters/claude/ClaudeStreamSession.ts` (user message tracking on stdin)
- `src/renderer/src/components/chat/ChatUsageHUD.vue` (HUD turn label and compacted note display)

## Acceptance
- [ ] One user prompt that parks on a background task and auto-resumes reads "1 turn".
- [ ] A compaction frame clears or resets `contextUsedTokens` and emits a usage event; the HUD shows a brief "compacted" note (or the bar drops).

## Test plan
capture fixture for the auto-resume; a synthetic compaction frame once the real shape is captured (open question 5).

## Open questions
5. Does the CLI emit a compaction frame over `--output-format stream-json`, and what is its shape?

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).

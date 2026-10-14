---
taskId: 01M4TNXF9M57ZZ0DXZAH7FYTGY
title: 'Agents metrics: tool calls, tool errors, busy time and time waiting on input'
status: in-review
priority: medium
labels:
  - agents-panel
  - analytics
  - store
workstream: WS9
workstreamId: WS9-27
dependsOn:
  - 01M4TNWWHTN24AK03CWSA687S4
order: 8
created: '2026-10-13T13:06:03.699Z'
updated: '2026-10-13T22:40:10.065Z'
---
**Four activity metrics work for every brand, because they come from events every adapter already emits.**

- **Tool calls and errors:** every adapter emits `agent:tool-use` with `toolName`, `callId` and `isError`: Claude (`StreamParserService.ts:967,987,1269`), Codex (`CodexParserService.ts:394-485`), Kiro (`kiro/events.ts:238-284`), Antigravity (`antigravity/session.ts:237`) and HTTP (`http-agentic/session.ts:548`). Check whether a call's error arrives on the same event or on a later result event, and count errors once per `callId`.
- **Busy time:** the sum of each turn from `turn:start` to its turn-ending event. Duration today is wall clock (first event to last activity), which includes idle gaps.
- **Time waiting on input:** `agent:permission-request` (Claude, Kiro, Antigravity, and Kleron-mediated `ask_user` via `requestKleronDecision.ts:91`) up to its resolution. `chatStore.conversationsNeedingInput` (`stores/chat.ts:967`) already tracks the pending state. Codex has no approval path, so its runs show `—`, not 0.

## Work
- Extend `RunMetrics` / `AgentRun` (`src/renderer/src/stores/agentRuns.ts`) with `toolCalls`, `toolErrors`, `busyMs` and `waitingMs`, accumulated in `ingestEvent`. An open turn or wait adds up live with the panel clock and is finalised on its closing event.
- Add nullable columns to `agent_runs` in the same style as the token migration (land after it to avoid migration-number collisions), and wire them through persistence.
- **Wide table:** add a **Tools** column (`calls`, with errors shown in an error-coloured badge when above 0, and the error rate in the tooltip) and a **Waiting** column. Duration shows busy time, with wall time in the tooltip. Make Tools and Waiting sortable.
- **Narrow rows:** no change, unless an error count earns a spot under D5's attention rules (decide and note it on the card).

## Acceptance
- The counts match a hand count on a recorded fixture for at least Claude, Codex and Kiro.
- Busy plus waiting time never exceeds wall time.
- The metrics survive a reload.
- Lint and typecheck pass. Ask the user to verify in their dev instance.

Origin: the Agents wide-mode metrics survey (after WS9-21).

## Implementation notes
- **What counts as a call:** `agent:tool-use`, `agent:file-edit` and `agent:shell-cmd` all count, once per `callId`. Edits and shell commands are tool calls too. Errors arrive on a later `agent:tool-result` with the same `callId` and count once per id. A result with no announcement counts as a call, which covers HTTP's rejected arguments and Kiro's turn-end settle. The rule lives in `src/shared/agents/runActivity.ts` so the fixture tests count the same way the store does.
- **Codex** sets no `callId` and repeats `agent:tool-use` across an item's phases, so only its results count. Codex `web_search` has no result event and is not counted. The fix would be adding `callId` to Codex events, but that changes how chat pairs tool results, so it stays out of scope here.
- **Waiting** follows `chatStore.conversationsNeedingInput`, because a permission's resolution has no stream event. A wait pauses the busy clock, so busy + waiting ≤ wall. Codex runs that never waited show `—` (keyed on `usageSource === 'codex'`).
- **Busy** opens on `turn:start`, or `agent:started` for one-shot runs, and closes on the existing turn-ending set. A parked turn (`turn:waiting`) counts as not busy. A renderer reload mid-turn loses the open stretch, because only closed time is persisted.
- **Narrow rows: no change.** Tool errors are routine: agents retry after a failed command. A pill would add noise under D5, which reserves attention for needs-input and error states.
- **Fixtures:** `claude-tool-calls.ndjson` and `codex-tool-calls.jsonl` were recorded from real CLI runs (init lines scrubbed). Kiro uses the existing `permission-reject.ndjson`.

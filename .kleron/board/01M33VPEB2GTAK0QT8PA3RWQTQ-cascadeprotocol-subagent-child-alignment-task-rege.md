---
taskId: 01M33VPEB2GTAK0QT8PA3RWQTQ
title: >-
  CascadeProtocol: Subagent child alignment, task regex & trajectory step
  optimizations
status: done
priority: high
labels:
  - antigravity
  - protocol
  - subagents
  - performance
workstream: WS21
workstreamId: WS21-3
order: 15
created: '2026-09-22T06:08:51.035Z'
updated: '2026-09-23T15:10:10.234Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- [x] **F-05 (Medium):** Array index misalignment in `extractSubagentChildren` (lines 425–442). Fixed: preserved index correspondence between `typedResults` and `specs` before filtering undefined IDs.
- [x] **F-06 (Medium):** Task regex broken on JSON-stringified payloads (lines 364–388, 397–407). Fixed: bounded `BACKGROUND_TASK_LAUNCH_RE` (`["'\\]*([A-Za-z0-9_\-/]+)`) to stop at escaped `\n` / quotes / backslashes, and updated `BACKGROUND_TASK_DESCRIPTION_RE` to match multiline and JSON-escaped boundaries.
- [x] **F-08 (Medium) [Completed in 236bfb5a + 0b21b307]:** Loss of `trajectoryId` on resumed legs. `complete` now reports the leg's harvested id, `CascadeResumeParams` accepts one, and `AntigravitySession` carries it across legs and turns (tagged with the cascade it was measured against, so a fresh cascade discards it).
- [x] **F-09 (Medium) [Completed in 236bfb5a + 0b21b307]:** $O(N)$ trajectory step fetching. `run()` takes an optional `cursorHint` and counts forward from it (`cursorHint + steps.length`) instead of reading from offset 0; the session seeds it with the prior turn's reported cursor. Defaults to 0, so callers without a hint behave exactly as before.
- [x] **F-12 (Low) [Completed in 236bfb5a]:** Object property precedence override in interaction payload assembly — now `{ ...decision, trajectoryId, stepIndex }`.

### Proposed Fixes
1. [x] In `extractSubagentChildren`, preserve index correspondence between `typedResults` and `specs` before filtering empty IDs (completed).
2. [x] Bound the task ID regex with `["'\\]*([A-Za-z0-9_\-/]+)` and support `\n` in description matching (completed).
3. [x] Accept `trajectoryId` in `CascadeResumeParams`, reported out on `complete` and persisted on the session entry across legs and turns (completed).
4. [x] Accept an optional `cursorHint` from the prior turn's completion event in `CascadeTurnParams` to avoid full history fetches from offset 0 (completed).
5. [x] Spread `...decision` before `trajectoryId` and `stepIndex` in interaction assembly (completed).

### Verification
- Unit test subagents with sparse conversation IDs maintain correct role/prompt mapping.
- Unit test background task launch detection against JSON-escaped strings.
- Unit test interactive tool call succeeding on a resumed turn leg — `cascadeProtocolHardening.test.ts` covers the protocol half (a `resume()` with no echo of its own), `sessionHardening.test.ts` the session half (the carried id reaching `resume()`).
- `npm run lint && npm run typecheck && npm run test:run` — clean.

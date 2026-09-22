---
taskId: 01M33VPEB2GTAK0QT8PA3RWQTQ
title: >-
  CascadeProtocol: Subagent child alignment, task regex & trajectory step
  optimizations
status: todo
priority: high
labels:
  - antigravity
  - protocol
  - subagents
  - performance
order: 15
created: '2026-09-22T06:08:51.035Z'
updated: '2026-09-22T06:08:51.035Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- **F-05 (Medium):** Array index misalignment in `extractSubagentChildren` (lines 425–442). Filtering undefined conversation IDs shifts indices, pairing subagent children with the wrong role and prompt specifications from `specs`.
- **F-06 (Medium):** Task regex broken on JSON-stringified payloads (lines 364–388, 397–407). `run_command` outputs contain escaped `\n`. `BACKGROUND_TASK_LAUNCH_RE` (`\S+`) captures past the newline (`task-123\nTask`), and `BACKGROUND_TASK_DESCRIPTION_RE` fails to match multiline boundaries.
- **F-08 (Medium):** Loss of `trajectoryId` on resumed legs causes turn cancellation (lines 704–713, 780–786). `harvestedTrajectoryId` is missing on `resume()`. If an interactive tool runs during a resumed leg, it fails with "no trajectoryId was visible" and cancels the turn.
- **F-09 (Medium):** $O(N)$ trajectory step fetching and race condition in `run()` cursor capture (lines 954–964). Fetching from offset 0 downloads the entire trajectory history across turns just to read `.length`.
- **F-12 (Low):** Object property precedence override in interaction payload assembly (line 741).

### Proposed Fixes
1. In `extractSubagentChildren`, preserve index correspondence between `typedResults` and `specs` before filtering empty IDs.
2. Unescape stringified JSON payloads or bound the task ID regex with `["']?([A-Za-z0-9_-]+)`. Support `\n` in description matching.
3. Cache and persist `trajectoryId` across resumed turn legs, or accept it in `CascadeResumeParams`.
4. Accept an optional `cursor` from the prior turn's completion event in `CascadeTurnParams` to avoid full history fetches from offset 0.
5. Spread `...decision` before `trajectoryId` and `stepIndex` in interaction assembly.

### Verification
- Unit test subagents with sparse conversation IDs maintain correct role/prompt mapping.
- Unit test background task launch detection against JSON-escaped strings.
- Unit test interactive tool call succeeding on resumed turn leg.
- `npm run lint && npm run typecheck && npm run test:run`

---
taskId: 01M33VPEB2GTAK0QT8PA3RWQTQ
title: >-
  CascadeProtocol: Subagent child alignment, task regex & trajectory step
  optimizations
status: in-progress
priority: high
labels:
  - antigravity
  - protocol
  - subagents
  - performance
order: 15
created: '2026-09-22T06:08:51.035Z'
updated: '2026-09-22T07:11:00.000Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- [x] **F-05 (Medium):** Array index misalignment in `extractSubagentChildren` (lines 425–442). Fixed: preserved index correspondence between `typedResults` and `specs` before filtering undefined IDs.
- [x] **F-06 (Medium):** Task regex broken on JSON-stringified payloads (lines 364–388, 397–407). Fixed: bounded `BACKGROUND_TASK_LAUNCH_RE` (`["'\\]*([A-Za-z0-9_\-/]+)`) to stop at escaped `\n` / quotes / backslashes, and updated `BACKGROUND_TASK_DESCRIPTION_RE` to match multiline and JSON-escaped boundaries.
- [ ] **F-08 (Medium):** Loss of `trajectoryId` on resumed legs causes turn cancellation (lines 704–713, 780–786). `harvestedTrajectoryId` is missing on `resume()`. If an interactive tool runs during a resumed leg, it fails with "no trajectoryId was visible" and cancels the turn.
- [ ] **F-09 (Medium):** $O(N)$ trajectory step fetching and race condition in `run()` cursor capture (lines 954–964). Fetching from offset 0 downloads the entire trajectory history across turns just to read `.length`.
- [ ] **F-12 (Low):** Object property precedence override in interaction payload assembly (line 741).

### Proposed Fixes
1. [x] In `extractSubagentChildren`, preserve index correspondence between `typedResults` and `specs` before filtering empty IDs (completed).
2. [x] Bound the task ID regex with `["'\\]*([A-Za-z0-9_\-/]+)` and support `\n` in description matching (completed).
3. [ ] Cache and persist `trajectoryId` across resumed turn legs, or accept it in `CascadeResumeParams`.
4. Accept an optional `cursor` from the prior turn's completion event in `CascadeTurnParams` to avoid full history fetches from offset 0.
5. Spread `...decision` before `trajectoryId` and `stepIndex` in interaction assembly.

### Verification
- Unit test subagents with sparse conversation IDs maintain correct role/prompt mapping.
- Unit test background task launch detection against JSON-escaped strings.
- Unit test interactive tool call succeeding on resumed turn leg.
- `npm run lint && npm run typecheck && npm run test:run`

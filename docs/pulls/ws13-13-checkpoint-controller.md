# LM-11: Checkpoint controller (pause / approve / resume)

**Branch:** `feat/ouro-loop-builder`
**Card:** `01KXXPAXBN4E8DBH4W8J1Z1BCB` — WS13-13 · LM-11 · Checkpoint controller (pause / approve / resume)
**Phase:** 0.9 / WS13 Ouro — Phase 3 Runtime (main)

## Summary

Adds the checkpoint-gated supervision model: runs already halt at `HumanNode` and paused guards; a decision channel now resumes them with approve / reject / edit-and-continue, advancing past the gate and surviving app restart via the LM-04 pause cursor.

- **`OuroRuntime.decide`** — Validates a paused checkpoint gate, records the decision on the gate iteration, advances `activeNodeId` (preferring a decision-labeled edge), and drives until the next pause/terminal.
- **Soft resume guard** — `resume()` refuses checkpoint parks so bare `loop:resume` cannot skip the human decision.
- **IPC + preload** — New `loop:decide` / `loopDecide`; start/pause/resume/kill route through the production runtime host so decisions actually resume the pump.
- **Restart restore** — Persisted `status` / `activeNodeId` / `pauseReason` is enough; a fresh runtime can `decide()` after reload.

## Acceptance Criteria

| Criterion | Status |
| --- | --- |
| Run halts at a `HumanNode` or a paused guard | Met (`visitHuman` / guard `pause`/`alarm` → `run-paused`) |
| An IPC decision resumes it | Met (`loop:decide` → `OuroRuntime.decide` → drive) |
| Paused state is restorable after restart | Met (SQLite cursor + decide on a fresh runtime) |

## Files Changed

- `src/shared/loop/types.ts` / `index.ts` — `CheckpointDecisionInput`, `ALL_CHECKPOINT_DECISIONS`
- `src/main/services/loop/OuroRuntime.ts` — `decide` / checkpoint-aware `resume` / `isAtCheckpoint`
- `src/main/services/loop/OuroRuntime.test.ts` — LM-11 AC coverage (7 tests)
- `src/main/services/loop/ouroRuntimeHost.ts` — Production runtime singleton
- `src/main/services/loop/emitLoopRunEvent.ts` — Shared `loop:run-event` broadcaster
- `src/main/ipc/loopHandlers.ts` — `loop:decide` + runtime-backed lifecycle
- `src/preload/index.ts` / `index.d.ts` — `loopDecide` bridge

## Test Plan

- [x] `npx vitest run src/main/services/loop/OuroRuntime.test.ts` — 17 passed
- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [x] `npm run build` — electron-vite build succeeds
- [ ] Build a graph with a HumanNode gate → run pauses; call `loopDecide(approve)` → run continues past the gate
- [ ] Pause at a Guard with `onTrigger: pause` → `loopDecide(reject)` with no outbound edge → run fails with reason
- [ ] `edit-and-continue` with `editedText` → next Task dispatch receives it as `context.lastOutput`
- [ ] Restart the app while paused at a gate → `loopDecide(approve)` resumes from the persisted cursor

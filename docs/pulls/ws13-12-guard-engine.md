# LM-10: Guard engine (hybrid deterministic + LLM judge)

**Branch:** `feat/ouro-loop-builder`
**Card:** `01KXXPAQZTV614QJ3EZBRC7F5F` — WS13-12 · LM-10 · Guard engine (hybrid deterministic + LLM judge)
**Phase:** 0.9 / WS13 Ouro — Phase 3 Runtime (main)

## Summary

Adds the hybrid guard evaluation primitive: measurable in-process predicates first, then an optional cheap local LLM judge via DelegateExecutor (LM-08), with outcomes mapped onto `GuardAction` and a recorded reason for the live-run / checkpoint UI.

- **GuardEngine** — New `src/main/services/loop/GuardEngine.ts` owning `predicateTripped`, judge dispatch/poll, and `mapJudgeVerdict` (`continue` / `stop` → `onTrigger` or pause / `escalate`).
- **Deterministic predicates** — iterations, wallClock, tokenBudget, costUsd, exitCode, testsPass, lintErrors, regex(output), filesChanged.
- **Judge path** — Rubric prompt through the delegate executor; structured `continue|stop|escalate` + reason; short-circuits when a predicate already tripped.
- **OuroRuntime wiring** — `visitGuard` awaits GuardEngine; pause/alarm halt the run with `pauseReason` + IterationRecord `reason`/`verdict` for the UI.

## Acceptance Criteria

| Criterion | Status |
| --- | --- |
| Guard pauses the run on a tripped predicate with a recorded reason surfaced to the UI | Met (`run-paused` + `pauseReason` + iteration `reason`) |
| Guard pauses the run on a `stop` judge verdict with a recorded reason surfaced to the UI | Met (same surfaces; iteration `verdict: 'stop'`) |

## Files Changed

- `src/main/services/loop/GuardEngine.ts` — Hybrid evaluation engine
- `src/main/services/loop/GuardEngine.test.ts` — Unit coverage for predicates, verdict mapping, judge path
- `src/main/services/loop/OuroRuntime.ts` — Delegates guard visits to GuardEngine; re-exports `predicateTripped`
- `src/main/services/loop/OuroRuntime.test.ts` — AC integration tests for predicate + stop-judge pause

## Test Plan

- [x] `npx vitest run src/main/services/loop/GuardEngine.test.ts src/main/services/loop/OuroRuntime.test.ts` — 21 passed
- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [ ] Build a graph with a Guard whose `iterations` predicate trips → run pauses; Agents/overlay shows the reason
- [ ] Build a Guard with only a judge rubric that returns `stop` → run pauses with the judge reason on the iteration row
- [ ] Judge `continue` with no tripped predicates → run keeps walking

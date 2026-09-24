---
taskId: 01M37JTXBYSRD8KGF8542YANEK
title: >-
  Router core: profile, heuristic fallback, policy table, tier ladder, clamps,
  selection
status: in-review
priority: high
labels:
  - delegator
  - router
  - jev
workstream: WS23
workstreamId: WS23-7
dependsOn:
  - 01M37JS7BR4J2EQFSM8K118XTQ
  - 01M37JSSGZFM2H1CD3S9HK0B4Z
effort: xhigh
order: 8
created: '2026-09-23T16:50:58.044Z'
updated: '2026-09-23T22:32:11.998Z'
---
**Goal:** The routing brain as a **pure, electron-free module**: given the task, hints, context, eligible roster, and a decision service, return a `RouteDecision`. No wiring into `kleron_delegate` yet (that's WS23-8). Everything here is unit-testable with a stubbed `DecisionService`. Spec: [[jev-decision-model-integration]] § Layer 2 (pipeline steps 1–7).

### Data shapes (`src/shared/delegate/route.ts`)
```ts
type Tier = 'local' | 'cheap' | 'standard' | 'strong'
type TaskClass = 'read-digest' | 'search' | 'codegen' | 'review' | 'writing' | 'reasoning'
interface RouteHints { minTier?: Tier; maxTier?: Tier; needs?: Array<'write'|'vision'|'long-context'>; taskClass?: TaskClass }
interface RouteProfile { taskClass: TaskClass; complexity: 1|2|3|4|5; needsWrite: boolean; needsVision: boolean; needsLongCtx: boolean; confidence: number }
interface RouteDecision {
  model: string            // delegate id
  tier: Tier; baseTier: Tier
  source: 'jev' | 'heuristic' | 'short-circuit'
  profile?: RouteProfile
  reasons: string[]        // human-readable trail, e.g. 'confidence 0.42 < 0.6 → +1 tier'
  escalationPath: string[] // ordered fallback ids for WS23-8 to hop to
  decision?: { transport: string; durationMs: number; costUsd?: number }
}
type TierLadder = Record<Tier, string[]>  // ordered delegate ids
```

### Scope (`src/main/services/delegate/router/`)
- `profileQuestions.ts` — the `PROFILE_QUESTIONS` from the spec (taskClass choice, complexity score 1–5, three noul flags) and `buildState(prompt, preloadManifest, hints)`. The state includes the prompt (via `truncateState`) plus file and doc **names and sizes only**, never contents.
- `heuristicProfile.ts` — deterministic profiler returning the same `RouteProfile`. Signals: prompt length, preload count and bytes, attachments, verb families (write/search/summary/review), hints. Confidence is a constant just above the threshold, so it never auto-biases.
- `deterministicFacts.ts` — preload token estimate → `needsLongCtx`, image attachments → `needsVision`, `hints.needs` → forced flags. **These override Jev answers.** Never ask Jev size or count questions (it is weak at arithmetic).
- `routingPolicy.ts` — the class × complexity → tier table from the spec, exported read-only for the settings UI.
- `orchestratorTier.ts` — resolves the calling agent's `brand:model` to a tier: its ladder tier if present, else a built-in map (Opus / GPT-5-class → strong, Sonnet-class → standard), unknown → strong.
- `route.ts` — `routeDelegate(input, deps)`, running steps 2–7 of the pipeline:
  1. Filter the ladder to runnable candidates. Eligibility is injected: runner exists, key configured, Ollama model installed.
  2. Apply hard constraints. If ≤1 candidate is left, **short-circuit** without a Jev call.
  3. Profile via `DecisionService`. On `DecisionUnavailableError` / `DecisionError`, use the heuristic profile.
  4. Merge in the deterministic facts and hints.
  5. Look up the policy tier, bump it +1 if confidence < threshold, clamp to `[minTier, min(maxTier, peerCap)]` (peer cap = one tier below the orchestrator when `peerCap` is on; `maxTier` may lift it), and clamp to ≤ cheap if the budget is exhausted (budget state injected).
  6. Apply prefer-local: if the tier ≤ cheap and a local model qualifies → local.
  7. Select the first model in the tier that satisfies the flags (write → tools-capable, vision → vision, long ctx → `contextLength` ≥ estimate; unknown context length ≠ qualified). If none qualifies → next tier up within the clamp. Build `escalationPath`.
- Ladder validation helper: `local` only accepts `ollama:*`; ids must `parseDelegateId`.

### Tests (exhaustive — this is the unit-test baseline)
- Every policy cell. The bias-up threshold edge (exactly 0.6).
- The peer cap for each orchestrator tier, and the `maxTier` lift.
- Budget clamp and prefer-local interplay.
- Capability filtering with missing `contextLength`.
- Short-circuit skips the decision call (assert the stub isn't called).
- The heuristic fallback path on each error type.
- Deterministic facts overriding contradictory Jev answers.
- Escalation-path ordering. `reasons[]` content.

### Verify
`npm run lint && npm run typecheck` + vitest green. No electron imports reachable from `router/`.

### Lifecycle / sign-off
Push → in-review.

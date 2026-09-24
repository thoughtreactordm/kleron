---
taskId: 01M37JVCM1E9RCFA39086RN1CZ
title: >-
  Wire router into the delegate path: auto on omitted model, hints, escalation,
  guidance, Ouro
status: in-review
priority: high
labels:
  - delegator
  - router
  - mcp
  - ouro
workstream: WS23
workstreamId: WS23-8
dependsOn:
  - 01M37JTXBYSRD8KGF8542YANEK
effort: high
order: 2
created: '2026-09-23T16:51:13.663Z'
updated: '2026-09-23T23:58:55.503Z'
---
**Goal:** Make routing real. When the router is enabled and `kleron_delegate` is called without `model`, the WS23-7 router picks the delegate. On failure the job escalates once up the ladder. Explicit ids and router-off behave exactly as today. Spec: [[jev-decision-model-integration]] § Pipeline steps 1, 8 · § Orchestrator surface.

### Scope
- **Settings** (`src/shared/settings/{types,defaults,metadata}.ts`):
  - `agents.delegator.router.enabled` (false)
  - `agents.delegator.router.ladder` (`{local:[],cheap:[],standard:[],strong:[]}`)
  - `agents.delegator.router.confidenceThreshold` (0.6)
  - `agents.delegator.router.preferLocal` (true)
  - `agents.delegator.router.peerCap` (true)
  - `agents.delegator.router.escalateOnFailure` (true)

  UI lands in WS23-11. Until then these are settings.json only.
- **`resolveDelegateModel`** (`delegate/index.ts:136`) grows an async auto path. Explicit id → unchanged (`source: 'explicit'`). Router off → `agents.delegator.defaultDelegate` (unchanged). Router on and no id → `routeDelegate(...)`. If routing yields nothing (empty ladder, no eligible models) → fall back to `defaultDelegate`, then to today's error.
- **Eligibility deps** for the router: runner exists for the brand, provider key configured, Ollama model installed. Use the existing lists; don't build a new registry.
- **Orchestrator context:** resolve the calling conversation's brand and model from `convId` for the peer cap.
- **MCP tool schema** — `kleron_delegate` gains optional `minTier`, `maxTier`, `needs[]` and `taskClass`, all ignored when `model` is set. Update the tool description to match.
- **Escalation** in `DelegateJobService`: when the run fails or times out and `escalateOnFailure` is on, rerun **once** on the next id in `RouteDecision.escalationPath` (within the clamp). Record each hop. If it still fails → return the failure. The `kleron_delegate_await` `model` field reports the model that actually ran.
- **`BackgroundTask.route`** (`{ tier, model, source, confidence?, hops }`) populated on `agent:task-*` events, for the WS23-10 badge. Leave it undefined for explicit ids.
- **Guidance:** `delegatorGuidance.ts` gets a router-aware variant. When the router is on, steer orchestrators to **omit `model`** and use hints. This must ride the `--append-system-prompt` injection, because Claude ignores tool descriptions ([[claude-ignores-mcp-tool-descriptions]]). Combine it with the existing append; don't add a second one.
- **Ouro:** `DelegateExecutor` accepts an omitted model and goes through the same resolve path.

### Tests
- `resolveDelegateModel`: all four branches (explicit / router off / router on / router empty).
- `DelegateJobService` escalation: success on the first run, fail → hop → success, fail → hop → fail, escalation disabled, abort mid-hop.
- Guidance variant snapshot test.

### Verify
- Router on with a small ladder: an Opus orchestrator delegating a "summarize these files" task lands on local or cheap. A codegen task lands on standard. Forcing a failure (bad model at the head of the tier) escalates once.
- Router off: behavior is byte-identical to today.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
WS23-5 and WS23-6 aren't hard deps; they only widen the roster. Push → in-review. Needs human GUI verification.

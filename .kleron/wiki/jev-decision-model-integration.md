---
title: Delegator Router (Jev Decision Service)
created: '2026-09-23T00:00:00.000Z'
updated: '2026-09-23T15:56:34.142Z'
---
# Delegator Router (Jev Decision Service)

> **Status:** design locked, ready to card (2026-09-23). Supersedes the early Jev notes from the same day. Proposed workstream: **WS23 — Delegator Router** (branch tag `ws23/<slug>`).
> Context: [[delegator-design]] (the delegate engine this routes into) · [[kra-runtime-design]] (HTTP-provider core) · WS11-7 / WS11-8 (catalog generalization + Vercel AI Gateway brand).

**One line:** an orchestrator calls `kleron_delegate` *without naming a model*; a cheap typed-decision call (TypeSafe **Jev**) profiles the task, and a deterministic **tier ladder** policy picks the delegate — with heuristic fallback, local-first bias, a peer cap, budgets, and one-hop escalation.

Two layers, built in this order:
1. **DecisionService** — a generic main-process seam: `decide(state, questions) → typed answers`, with pluggable transports (TypeSafe direct, Vercel AI Gateway, OpenRouter). Not chat, not streaming.
2. **Delegator Router** — consumer #1 of the DecisionService. Profiles the task → policy → tier → concrete delegate id → run → escalate on failure.

---

## Decision ledger

| # | Decision | Choice |
|---|---|---|
| D1 | Jev transports in v1 | **All three:** TypeSafe direct, Vercel AI Gateway, OpenRouter |
| D2 | What the router asks Jev | **Multi-question profile** — `taskClass` (choice) + `complexity` (score 1–5) + `needsWrite` / `needsVision` / `needsLongCtx` (noul), one call |
| D3 | Routable roster | **Any and all brands** — Ollama, Claude CLI, OpenRouter, Vercel Gateway, **Codex (OpenAI) and Cursor** (+ existing Antigravity runner) |
| D4 | Policy shape | **4 fixed tiers** `local → cheap → standard → strong`; user assigns ordered models per tier; profile → tier via a code-owned policy table |
| D5 | Orchestrator surface | Omitted `model` = auto (when router enabled) · optional **hint params** · `kleron_delegate_route` preview tool **off by default** (advanced setting) |
| D6 | Low confidence / failure | **Bias up + escalate** — below threshold round up one tier; on delegate failure/timeout retry once one tier up |
| D7 | No Jev available | **Deterministic heuristic profiler** producing the same profile shape |
| D8 | Cost guardrails | **Session + daily budget** (clamp to local/cheap when exhausted) · **prefer local first** |
| D9 | Visibility | **Route badge on job rows** (AgentsPanel + ChatWaitingBar) with profile popover |
| D10 | Outcome recording | **Minimal SQLite route log** now; stats/tuning UI later. Nothing adapts silently |
| D11 | Scope of DecisionService | **Generic** service in this WS; router is the only consumer shipped here |
| D12 | Peer cap | Auto ceiling = **one tier below the calling orchestrator's tier**; escalation stops there and hands back. Explicit `model` / `maxTier` hint overrides |

Rejected (don't relitigate): Jev picking the model id directly (unstable option space, opaque); per-class model table (brittle); fully automatic catalog scoring (unexplainable); adaptive self-tuning in v1; forcing Jev into the chat agent picker / streaming pipeline.

---

## Jev — the facts we build on

Jev is a **System One** "text → decisions" model: send a `state` + a map of typed **questions**, get calibrated answers in one non-generative pass (~0.4 s for a routing verdict). Pricing ≈ **$0.042 / M input tokens, output free**.

**Question types**

| Type | Input | Answer |
|---|---|---|
| `choice` | `instructions` + `criteria: { option: description }` (≤ **255** options) | `choice`, `probabilities{}` per option, `confidence` 0–1 |
| `score` | `instructions` + `rubric: { level: description }` (**2–10** levels) | chosen level (+ distribution / unrounded position) |
| `noul` | `instructions` (+ optional `criteria: { true, false }`) | probability the statement is true, 0–1 |

Several questions per call, all evaluated against the same state. **Limits:** state ≈ 30–32k tokens, state + questions ≈ 64k; oversize → `max_tokens_exceeded`. **Weak at:** arithmetic, counting, date comparison → never ask Jev size/count questions; compute those deterministically.

**Transports** (D1)

| Transport | Endpoint | Auth | Contract status |
|---|---|---|---|
| TypeSafe direct | `POST https://api.typesafe.ai/v1/systemone` body `{ state, model: 'jev-latest', questions }` → `{ model, answers, usage }` | `Authorization: Bearer <key>` · new secret `typesafe.apiKey` | **Verified live** (keyed run 2026-09-23) + typesafe-sdk 0.7.1 OpenAPI models. Answer shapes **differ from `DecisionAnswer`** (see WS23-1 findings). ⚠️ **p50 7.4 s** |
| Vercel AI Gateway | `POST https://ai-gateway.vercel.sh/v4/ai/evaluation-model` body `{ state, questions }`, model id `typesafe-ai/jev` in header `ai-model-id` | `Authorization: Bearer <key>` + `ai-gateway-protocol-version: 0.0.1`, `ai-gateway-auth-method: api-key`, `ai-evaluation-model-specification-version: 4` · `vercelGateway.apiKey` (WS11-8) | **Verified live** (keyed run 2026-09-23). Uses the AI SDK **`boolean`** type, not `noul`. p50 336 ms but bimodal (p95 18.5 s) |
| OpenRouter | **`POST https://openrouter.ai/api/alpha/decisions`** (note: *not* under `/api/v1`) body `{ state, model: 'typesafe/jev-1.13', questions }` → `{ id, model, provider, answers, usage: { input_tokens, output_tokens, cost } }` | `Authorization: Bearer <key>` · `openrouter.apiKey` (existing) | **Verified live** (keyed run 2026-09-23; chat/completions returns 400 naming this route). TypeSafe-native shapes; `model` echoes `typesafe/jev-1.13-20260917`, `provider: 'TypeSafe'`. ⚠️ **p50 7.1 s** |

OpenRouter `GET /models` omits Jev entirely (only `/models/typesafe/jev-1.13/endpoints` lists it), and `parseOpenRouterModelRow` drops non-text outputs by design. **Leave both alone** — Jev never enters the chat catalog; the decision transport addresses it by a fixed id.

---

## Layer 1 — DecisionService

Main process, **electron-free core** (vitest-reachable — see [[vitest-no-electron-stub]]), thin electron wrapper for secrets/settings. **Not** an `HttpProvider`: it has no stream, no tools, no `TurnEmitter`, and a different response contract. It *may* reuse the provider resolvers for base URL + auth headers.

> ⚠️ WS23-1 found that the score/noul shapes below don't match any transport's wire contract, and the 1500 ms timeout default is too tight for observed latency. See **WS23-1 findings** before implementing.
>
> **As built (WS23-2):** `src/shared/decision/types.ts` is the source of truth and adopts the WS23-1 normalization: score takes `levels: string[]` and answers `{ score, level, probabilities?, confidence? }`, noul answers `{ probability }`, and choice `probabilities` is optional. Decisions made: **`decision.timeoutMs` stays 1500** (a late decision is worth less than the heuristic), and **the default order is Vercel first**: `['vercel-gateway','typesafe','openrouter']`. `DecisionError` also carries `aborted` and `http`. Bad questions throw `RangeError`, and oversize state throws `DecisionError('oversize')`, both before any call. An invalid answer is recorded as that transport's cause and the walk falls through to the next transport, so consumers only need to catch `DecisionUnavailableError`. The circuit breaker is WS23-3.
>
> **As built (WS23-3):** OpenRouter posts the native body to `/api/alpha/decisions`, derived from `openrouter.baseUrl` (`…/api/v1` → `…/api/alpha/decisions`). It reuses `resolveOpenRouterConfig()` and `openRouterAuthHeaders()` from the brand provider and maps `usage.cost` → `costUsd`. It does not send `usage: { include: true }` because cost already comes back and the native route was never probed with extra fields. Vercel posts to `{vercelGateway.baseUrl host}/v4/ai/evaluation-model` with the WS23-1 headers. It reuses `resolveVercelGatewayConfig()`, lifts `providerMetadata.typesafe.confidence`, and bills on `cost`, falling back to `marketCost` when `cost` is 0. The Vercel oversize 503 maps to `http`. The `decision.model` → transport id table lives in `transports/modelIds.ts`. **Breaker:** it opens after 3 consecutive failures for 5 min, and an `auth` error opens it at once. After the cooldown, one trial call runs: success closes the breaker and failure re-opens it. Only `auth`, `invalid-answer`, network errors, 5xx and 429 count; timeouts, oversize and other 4xx do not. A skipped transport shows up as a `circuit-open` cause. The breaker is in-memory with the clock injected via `now`.

```ts
// src/shared/decision/types.ts
export type DecisionQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> } // ≤255 keys
  | { type: 'score'; instructions: string; rubric: Record<string, string> }    // 2..10 levels, ordered
  | { type: 'noul'; instructions: string; criteria?: { true: string; false: string } }

export type DecisionAnswer =
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
  | { type: 'score'; level: string; position?: number; confidence?: number }
  | { type: 'noul'; probability: number }

export interface DecisionRequest {
  state: string | Record<string, unknown>
  questions: Record<string, DecisionQuestion>
  timeoutMs?: number
  signal?: AbortSignal
}

export type DecisionTransportId = 'typesafe' | 'vercel-gateway' | 'openrouter'

export interface DecisionResult {
  answers: Record<string, DecisionAnswer>
  transport: DecisionTransportId
  model: string
  usage?: { inputTokens: number; outputTokens: number }
  costUsd?: number
  durationMs: number
}

// src/main/services/decision/types.ts
export interface DecisionTransport {
  id: DecisionTransportId
  isConfigured(): boolean              // key present
  decide(req: DecisionRequest): Promise<DecisionResult>
}
```

**Behavior**
- `DecisionService.decide(req)` walks the configured transport order (`decision.transports`, filtered to those with keys), **first success wins**; per-transport timeout (default **1500 ms**) and a short circuit breaker (N consecutive failures → skip transport for M minutes).
- **Validation is the service's job:** every answer is checked against the offered question (choice ∈ criteria keys, level ∈ rubric keys, probability ∈ [0,1]). Invalid/missing answer → typed `DecisionError('invalid-answer')`, never a guess.
- Throws a typed `DecisionUnavailableError` when no transport succeeds. **The service has no generic fallback** — fallbacks are consumer-specific (the router's is the heuristic profiler).
- State truncation helper: head + tail within a token budget (~24k, leaving room for questions), exposed for consumers.

---

## Layer 2 — Delegator Router

### Pipeline (`kleron_delegate` without `model`, router enabled)

```
1. Resolve context      orchestrator brand/model (from convId) → orchestratorTier
                        hints { minTier?, maxTier?, needs?, taskClass? }
2. Eligible roster      ladder models that are runnable NOW:
                        runner exists · key configured · Ollama model installed
3. Deterministic facts  preload bytes/token estimate, image attachments, hints.needs
                        → hard flags (needsLongCtx, needsVision, needsWrite)
4. Short-circuit        ≤1 candidate satisfies hard constraints → pick it, skip Jev
5. Profile              DecisionService.decide(profileQuestions)   (source: 'jev')
                          └ unavailable/invalid → heuristicProfile() (source: 'heuristic')
                        merge: deterministic flags + hints OVERRIDE Jev answers
6. Policy               baseTier = POLICY[taskClass][complexity]
                        confidence < threshold  → +1 tier            (D6)
                        tier clamp: [hint.minTier, min(hint.maxTier, peerCap)]
                        budget exhausted        → clamp to ≤ cheap   (D8)
                        preferLocal && tier ≤ cheap && a local model qualifies → local
7. Select               first model in tier (user order) satisfying flags:
                        needsWrite → tools-capable · needsVision → vision
                        needsLongCtx → contextLength ≥ estimate
                        none qualifies → next tier up (within clamp)
8. Run + escalate       failure/timeout → rerun ONCE one tier up (within clamp & budget)
                        still failing / at cap → return failure + route (orchestrator decides)
9. Record               route log row + BackgroundTask.route for the badge
```

When `model` is passed explicitly → today's path, untouched (route `source: 'explicit'`). Router disabled → `agents.delegator.defaultDelegate` as today.

### The profile questions (D2)

```ts
const PROFILE_QUESTIONS = {
  taskClass: { type: 'choice', instructions: 'What kind of work is this delegated task?', criteria: {
    'read-digest': 'Summarize or extract from files/docs that are already provided',
    'search':      'Locate code, symbols, or facts across the repository',
    'codegen':     'Write new code or edit existing code',
    'review':      'Critique or analyze code, a diff, or a design',
    'writing':     'Produce prose: docs, specs, commit or PR text',
    'reasoning':   'Multi-step judgment: design, debugging, planning',
  }},
  complexity: { type: 'score', instructions: 'How demanding is this task for a model?', rubric: {
    '1': 'Trivial, mechanical', '2': 'Simple, well-specified', '3': 'Moderate, some judgment',
    '4': 'Hard, subtle or cross-cutting', '5': 'Expert-level, ambiguous or high-stakes',
  }},
  needsWrite:   { type: 'noul', instructions: 'The task requires modifying or creating files.' },
  needsVision:  { type: 'noul', instructions: 'The task involves images or screenshots.' },
  needsLongCtx: { type: 'noul', instructions: 'The task requires reading a very large amount of material at once.' },
}
```

**State sent to Jev:** the task prompt (truncated) + a **preload manifest** (file/doc names and sizes — *never* contents) + hints. Noul answers become flags at probability ≥ 0.5; deterministic facts always win (e.g. image attachments ⇒ `needsVision` regardless of Jev).

**Confidence** used for D6 = the `taskClass` choice confidence (score confidence folded in when present). Default threshold **0.6**.

### Default policy table (code-owned, inspectable in settings)

| taskClass \ complexity | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| read-digest | local | local | cheap | cheap | standard |
| search | local | local | cheap | cheap | standard |
| writing | cheap | cheap | cheap | standard | standard |
| review | cheap | cheap | standard | standard | strong |
| codegen | cheap | cheap | standard | standard | strong |
| reasoning | standard | standard | standard | strong | strong |

(Peer cap usually keeps `strong` out of reach for an Opus/GPT-5 orchestrator — by design.) Policy overrides in settings are **backlog**; v1 ships the table in `routingPolicy.ts` and renders it read-only in the settings tab.

### Tier ladder (D4)

- Fixed tiers: `local | cheap | standard | strong`. Each tier = an **ordered list of delegate ids** (`ollama:qwen3:8b`, `claude:haiku`, `openrouter:google/gemini-2.5-flash`, `vercel-gateway:…`, `codex:<model>`, `cursor:<model>`, …).
- `local` may only contain `ollama:*` (validated).
- **"Suggest from catalog"** seeds an empty ladder from catalog pricing + capabilities (installed Ollama → local; cheapest tool-capable HTTP models → cheap; etc.). User edits from there. Suggestion is a one-shot action, never silent re-assignment.
- **Orchestrator tier:** the ladder tier containing the orchestrator's `brand:model`; a small built-in map covers known orchestrators not in the ladder (Opus / GPT-5-class → strong, Sonnet-class → standard); unknown → `strong` (so peer cap = standard).

### Heuristic profiler (D7)

Pure, deterministic, the unit-test baseline. Same output shape as the Jev profile, `confidence` fixed at a constant just above threshold so it doesn't auto-bias up. Signals: prompt length, preload count/bytes, attachments, write verbs (`write|edit|implement|fix|refactor|create`), search verbs (`find|locate|where|grep`), summary verbs (`summarize|extract|digest`), review verbs (`review|critique|audit`), hints.

### Orchestrator surface (D5)

`kleron_delegate` gains optional fields (all ignored when `model` is explicit):

```ts
minTier?: 'local' | 'cheap' | 'standard' | 'strong'
maxTier?: 'local' | 'cheap' | 'standard' | 'strong'   // may lift the peer cap
needs?: Array<'write' | 'vision' | 'long-context'>    // hard constraints
taskClass?: 'read-digest' | 'search' | 'codegen' | 'review' | 'writing' | 'reasoning' // skip that question
```

`kleron_delegate_route(prompt, files?, wikiDocs?, hints?)` → `{ profile, tier, model, confidence, source, reasons[] }` without running. **Registered only when** `agents.delegator.router.exposePreviewTool` is on (default off).

`delegatorGuidance.ts` gets a router-aware variant: when routing is on, steer orchestrators to **omit `model`** and use hints — tool descriptions alone don't move Claude ([[claude-ignores-mcp-tool-descriptions]]), so this rides the existing `--append-system-prompt` injection.

The `kleron_delegate_await` result is unchanged except its `model` field reflects the model that actually ran (post-escalation). Route details surface in the UI (D9), not the orchestrator payload.

### Budgets (D8)

- `sessionBudgetUsd` (per conversation) and `dailyBudgetUsd` (global, local-midnight rollover); `0` = off.
- **Enforced post-hoc on cumulative spend** from the route log — no pre-run cost estimate needed. Once exceeded, auto-routing clamps to `≤ cheap` (local-first still applies). Explicit ids are never blocked (budget governs *auto* only).
- Spend sources: Claude CLI `total_cost_usd`; OpenRouter `usage.cost` (request with `usage: { include: true }`); Vercel per gateway response; else pricing × tokens from the catalog; Ollama = 0. **Codex/Cursor cost capture unknown** → counted as 0 and flagged `costUnknown` in the log (open item).

### Route log (D10)

Global store (daily budget spans projects) with `project_id` column — follow the global-DB pattern established by [[professor-global-store]].

```sql
delegate_routes(
  id TEXT PRIMARY KEY, created_at INTEGER, project_id TEXT, conv_id TEXT, job_id TEXT,
  source TEXT,            -- 'jev' | 'heuristic' | 'explicit' | 'short-circuit'
  decision_transport TEXT, decision_ms INTEGER, decision_cost_usd REAL,
  task_class TEXT, complexity INTEGER, flags TEXT /*json*/, confidence REAL,
  base_tier TEXT, final_tier TEXT, model TEXT, hops TEXT /*json: [{tier,model,error}]*/,
  outcome TEXT,           -- 'success' | 'failed' | 'timeout' | 'cancelled'
  cost_usd REAL, cost_unknown INTEGER, duration_ms INTEGER, prompt_head TEXT
)
```

No task content beyond `prompt_head` (same truncation the job snapshot already uses). Stats/tuning view and "suggested ladder changes" are backlog.

### Visibility (D9)

`BackgroundTask` gains an optional `route: { tier, model, source, confidence?, hops }`. AgentsPanel rows + ChatWaitingBar chips render a tier badge (Nuxt UI `UBadge`, tier → semantic color) with a `UPopover` showing the profile, reasons, and escalation hops. Explicit-id jobs show no badge.

---

## Runner work (D3)

Today `DELEGATE_BRANDS = ['ollama', 'claude', 'antigravity']`. The router is only as good as the roster, so:

- **HTTP delegate runner** — generalize `runKraDelegate` from Ollama to every `HTTP_AGENTIC_BRANDS` member (`openrouter`, `vercel-gateway`) via `resolveProvider(brand)`. Tool-less models → marker fallback, as in chat. Cost from `usage.cost` / pricing. `parseDelegateId` already splits on the first colon, so `openrouter:anthropic/claude-haiku-4.5` parses.
- **Codex + Cursor CLI runners** — one-shot JSON modes in the style of `runClaudeDelegate`. **Verify each CLI's real flags** (non-interactive mode, JSON output, model selection, sandbox/permission confinement to project cwd, usage/cost fields) against `src/main/adapters/codex` and `src/main/adapters/cursor` — never copy flags across brands. Write confinement must match the existing delegate safety property (writes scoped to cwd; bash gated by `agents.delegator.allowBash`).
- **Catalog enrichment** — `CatalogModelInfo` (post WS11-7) gains `contextLength?` and `pricing?: { promptPerM, completionPerM }` for OpenRouter + Vercel; Ollama context length via `/api/show`. Needed for `needsLongCtx` selection, "suggest from catalog", and cost fallback.
- **Executors** — `DelegateExecutor` accepts routing (omitted model), so delegate runs auto-route. (Built for Ouro loop nodes; artifact Refine uses it now that Ouro is gone.)

---

## Settings

Settings live in `src/shared/settings/{types,defaults,metadata}.ts` (AGENTS.md still says `schema.ts` — stale), each wired into the matching settings tab.

| Key | Default | Notes |
|---|---|---|
| `decision.transports` | `['typesafe','vercel-gateway','openrouter']` | Order; only keyed transports are tried |
| `decision.model` | `jev-latest` | Mapped per transport (`typesafe/jev-1.13` on OpenRouter) |
| `decision.timeoutMs` | `1500` | Per transport attempt |
| secret `typesafe.apiKey` | — | Encrypted via SecretsService |
| `agents.delegator.router.enabled` | `false` | Master switch |
| `agents.delegator.router.ladder` | `{local:[],cheap:[],standard:[],strong:[]}` | Ordered delegate ids |
| `agents.delegator.router.confidenceThreshold` | `0.6` | D6 |
| `agents.delegator.router.preferLocal` | `true` | D8 |
| `agents.delegator.router.peerCap` | `true` | D12 |
| `agents.delegator.router.escalateOnFailure` | `true` | D6 |
| `agents.delegator.router.sessionBudgetUsd` | `0` | 0 = off |
| `agents.delegator.router.dailyBudgetUsd` | `0` | 0 = off |
| `agents.delegator.router.exposePreviewTool` | `false` | D5 |

**Settings UI** (Delegator tab → "Router" section): enable switch, ladder editor (four ordered lists, model pickers reusing `useCatalogModels(brand)` + Ollama/Claude/Codex/Cursor lists, "Suggest from catalog"), threshold, budgets, local-first, peer cap, preview-tool toggle, read-only policy table. TypeSafe key + decision transport order in the AI providers tab.
**Command palette:** "Delegator: Toggle smart routing", "Delegator: Open router settings".

---

## Proposed cards — WS23 Delegator Router

| Card | Title | Effort | Depends on |
|---|---|---|---|
| WS23-1 | Spike: probe Jev contracts on all three transports; record fixtures (OpenRouter body shape, Vercel slug/headers, TypeSafe response) | S | — |
| WS23-2 | DecisionService core + types + validation + TypeSafe transport + `typesafe.apiKey` + `decision.*` settings | M | 1 |
| WS23-3 | OpenRouter + Vercel Gateway decision transports, transport order, circuit breaker | M | 2, WS11-8 (Vercel half) |
| WS23-4 | Catalog enrichment: `contextLength` + `pricing` on `CatalogModelInfo`; Ollama ctx via `/api/show` | S | WS11-7 |
| WS23-5 | HTTP delegate runner (openrouter, vercel-gateway) generalizing `runKraDelegate`; cost capture | M | WS11-7 (WS11-8 for Vercel) |
| WS23-6 | Codex + Cursor CLI delegate runners (verified flags, cwd confinement, usage/cost) | M | — |
| WS23-7 | Router core (electron-free): profile questions, heuristic profiler, policy table, ladder, clamps, selection — exhaustive unit tests | L | 2, 4 |
| WS23-8 | Wire router into delegate path: auto on omitted `model`, hint params, orchestrator tier, escalation in `DelegateJobService`, guidance update, Ouro `DelegateExecutor` | M | 7 (5/6 widen roster) |
| WS23-9 | Route log (global SQLite) + session/daily budget accounting | M | 8 |
| WS23-10 | Route badge + popover on AgentsPanel / ChatWaitingBar (`BackgroundTask.route`) | S | 8 |
| WS23-11 | Router settings UI + ladder editor + "Suggest from catalog" + palette entries | M | 4, 7 |
| WS23-12 | `kleron_delegate_route` preview tool (gated, default off) | S | 8 |

Parallelization notes: 2/4/5/6 can run concurrently after 1 (disjoint files except `DELEGATE_BRANDS` in `delegateId.ts` — **serialize 5 and 6** on that line). 9/10/11/12 fan out after 8; 9 and 11 both touch settings → serialize.

**Backlog (explicitly not in WS23):** routing stats + suggested ladder tweaks from the log · policy-table overrides UI · other DecisionService consumers (kanban card triage, permission auto-approve, task-done verification, layout preset) · Role B user-facing `ChatDecisionCard` (reuse `ChatPermissionPrompt` / plan-card patterns; the hard half is the request builder: prompt + option space).

---

## Open items / risks

- ~~OpenRouter Jev contract / Vercel slug + headers~~ — **resolved by WS23-1** (see findings).
- **Wire shapes differ from the spec's `DecisionAnswer` union** on every transport; WS23-2 adopts the normalization in WS23-1 findings.
- **Codex / Cursor cost reporting** — may be unavailable; budgets undercount (flagged `cost_unknown`).
- **Privacy:** routing sends the task prompt (not preloaded contents) to a cloud decision transport. Acceptable because it's opt-in twice (router enabled + a transport key). No key → heuristic, fully local.
- **Latency target:** decision overhead p50 < 500 ms, hard cap = `decision.timeoutMs`; short-circuit skips it entirely when the roster is trivially determined. ⚠️ **Not met today:** WS23-1 measured TypeSafe's backend as bimodal (~230 ms vs 5–18 s) on all three transports. The timeout default, transport order, and breaker rules need a decision in WS23-2.
- **Guidance drift:** orchestrators habitually pass `model`; the router-aware guidance must steer toward omitting it or the router never fires.

## WS23-1 findings (2026-09-23)

Probe: `scripts/spike-jev-probe.mjs` (throwaway). Fixtures: `src/main/services/decision/__tests__/fixtures/{typesafe,vercel-gateway,openrouter}.json` (keys, request/generation/user ids scrubbed). All three come from **keyed runs**. The first OpenRouter run hit chat/completions and got a 400 naming the real route (`/api/alpha/decisions`), which the probe now targets.

All three transports agree on the answers: `read-digest` with p = 1.0, complexity level index 1 at p = 0.9, and both yes/no answers ≈ 0.03.

### Contract mismatches — WS23-2/3 must fix these before building

The spec's `DecisionQuestion` / `DecisionAnswer` union above is **wrong on every transport**. TypeSafe and OpenRouter share one native shape; Vercel uses the AI SDK v4 shape:

| | Spec (above) | TypeSafe + OpenRouter | Vercel AI Gateway (AI SDK v4) |
|---|---|---|---|
| score input | `rubric: { level: desc }` | `criteria: [desc, …]` (ordered array, level = index from **0**, 1–10 levels) | same |
| yes/no type | `noul` | `noul` (OpenRouter: `instructions` required; `criteria`, if sent, needs both `true` and `false`) | **`boolean`** |
| choice answer | `{ choice, probabilities, confidence }` | same ✓ (OpenRouter: `confidence`/`probabilities` optional) | `{ choice, probabilities }`. Confidence only in **`providerMetadata.typesafe.confidence[questionId]`** |
| score answer | `{ level, position?, confidence? }` | `{ score: float, confidence, legend: { "0": desc }, probabilities: { "0": p } }`. `score` = probability-weighted mean, **fractional** | `{ score: 1.03, probabilities }`. Confidence in `providerMetadata.typesafe.confidence` |
| yes/no answer | `{ probability }` | **`{ noul: p }`** | `{ probability: p }` |
| usage / cost | `{ inputTokens, outputTokens }` | `{ input_tokens, output_tokens }` (+ OpenRouter `cost`: number, `2.4528e-05` for 584 tokens) | `{ inputTokens, outputTokens }`; cost in `providerMetadata.gateway.cost` / `marketCost` (**strings**) |

Recommended normalization. It lives in the transports, so `DecisionService`'s interface stays stable:
- **Question input:** `score` takes an ordered `levels: string[]`. The `complexity` rubric becomes a 5-element array; the consumer maps index `i` → complexity `i + 1`. Each transport serializes it as `criteria`. Vercel serializes `noul` → `boolean`.
- **Score answer:** `{ type: 'score'; score: number /* fractional, 0-based */; level: number /* Math.round(score) */; probabilities?: Record<string, number>; confidence?: number }`. Validation checks `0 ≤ score ≤ levels.length − 1`.
- **Confidence:** the Vercel transport lifts `providerMetadata.typesafe.confidence[id]` onto the choice/score answer. If it's absent, fall back to `max(probabilities)`.
- **Yes/no answer:** TypeSafe/OpenRouter `noul` and Vercel `probability` → `{ type: 'noul'; probability }`.
- **Cost:** OpenRouter `usage.cost` (number); Vercel `Number(providerMetadata.gateway.cost)` — `"0"` in the probe, with `marketCost` `"0.000024528"`, so bill on `marketCost` if `cost` stays 0. TypeSafe direct returns no cost; use pricing × `input_tokens`.

### Error shapes (live)

| Case | TypeSafe | Vercel | OpenRouter |
|---|---|---|---|
| bad key | 401 `{ detail: { error_type: 'authentication_error', message } }` | 401 `{ error: { message, type: 'authentication_error' } }` | 401 `{ error: { message: 'Missing Authentication header', code } }` (a *wrong* key reads as *missing*) |
| oversize state | 400 `{ detail: { error_type: 'max_tokens_exceeded' } }` | ⚠️ **503 `service_unavailable_error`**: the gateway masks the size error as an outage | 400 `{ error: { message: 'HTTP 400: {"detail":{"error_type":"max_tokens_exceeded"}}', code } }`: the upstream body is **stringified inside `message`** |
| unknown model | 400 `{ detail: { error_type: 'api_usage_error', message: 'Unknown model: …' } }` | 404 `{ error: { type: 'model_not_found', param: { modelId } } }` | 400 `{ error: { message: 'Model … does not exist', code } }` (fast, ~50 ms) |
| wrong endpoint | — | — | 400 `…is a decisions model and cannot be used with the chat/completions endpoint. Use the /api/alpha/decisions endpoint instead.` |

The Vercel 503-on-oversize case matters. The circuit breaker would read a too-big request as a transport outage and open. **`DecisionService` must enforce the state budget client-side** (the truncation helper, ~24k tokens) before sending, never rely on the server's size error, and must not count a 400 or `max_tokens_exceeded` toward the breaker.

### Latency — ⚠️ breaks the 1500 ms default

| Transport | p50 | p95 | Samples (ms, 10 calls) |
|---|---|---|---|
| TypeSafe direct | **7 409** | 15 409 | 6776 5796 5677 7409 10814 **232** 10662 15409 10689 10383 |
| Vercel Gateway | 336 | **18 503** | 9485 **255** 11304 **366 336 247** 18503 14245 **256 251** |
| OpenRouter | **7 065** | 12 572 | 8170 12572 **234** 8957 9195 8430 7065 **228** 5570 4061 |

Both are **bimodal**: a fast mode of ~250 ms, which matches the spec's "~0.4 s", and a slow mode of 6–18 s. Vercel's own routing metadata shows the upstream call on a fast request taking ~150 ms, so the slow mode is queueing or cold start at TypeSafe, not network. OpenRouter shows the same pattern (fast mode ~230 ms), which confirms that **the slowness is TypeSafe's, whichever transport sits in front**. TypeSafe direct also took 12.7 s just to return the bad-key 401, which points to slowness at TypeSafe's edge rather than in the model. With `decision.timeoutMs = 1500`, roughly **80–90 % of TypeSafe-direct and OpenRouter calls and 50 % of Vercel calls would time out**, so the router would mostly run on the heuristic profiler.

Implications for WS23-2/3 (a user decision, not settled here):
- Keep the timeout short. The heuristic fallback is designed for exactly this case, and a slow decision is worse than a heuristic one. But **don't count timeouts toward the circuit breaker**, or it stays permanently open.
- Default the transport order to **Vercel first** until TypeSafe direct's latency is understood. Re-probe at a different time of day; this was one run from one location.
- Consider a background warm-up ping when the router is enabled.

## Sources

- `typesafe-sdk` 0.7.1 (PyPI) `_schemas/models.py`: generated OpenAPI wire models for `/v1/systemone` (WS23-1)
- `@ai-sdk/gateway` 4.0.90 `GatewayEvaluationModel` + `@ai-sdk/provider` `EvaluationModelV4*` types: Vercel headers and answer schema (WS23-1)
- Vercel `GET https://ai-gateway.vercel.sh/v1/models`: `typesafe-ai/jev`, `type: evaluation`, 32k context (probed 2026-09-23)
- OpenRouter endpoint metadata: `GET https://openrouter.ai/api/v1/models/typesafe/jev-1.13/endpoints` (probed 2026-09-23)
- [LiteLLM — TypeSafe pass-through](https://docs.litellm.ai/docs/pass_through/typesafe) (request/response JSON)
- [Pydantic AI — TypeSafe (Jev)](https://pydantic.dev/docs/ai/models/typesafe/) (limits, question types, confidence)
- [treg — How to use Jev](https://treg.to/jev) (Vercel evaluation-model route, latency)
- [Requesty — TypeSafe Jev explained](https://www.requesty.ai/blog/typesafe-jev-explained) (OpenAI-compat `response_format: questions`, pricing)

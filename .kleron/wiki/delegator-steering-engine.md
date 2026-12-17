---
title: 'Delegator steering engine: encoding Playbook v4 in Kleron'
created: '2026-12-17T00:00:00.000Z'
updated: '2026-12-17T00:00:00.000Z'
---
# Delegator steering engine: encoding Playbook v4 in Kleron

Status: **design only** (no code yet). Implementation is proposed as four
sequenced cards at the bottom; card 1 is the already-filed
`01MA2JZZQ14WSEE1G67WX5KBX0` (expose `noTools`/`needs: ['shell']`).

## Problem

Every Run 1–3 / `windows-hide` success came from the *steering* model (Gemini 4
Neon) doing nine jobs by hand on every `kleron_delegate` call:

1. Classifying the job (digest / bounded patch / mechanical sweep / greenfield
   test / rework / adversarial review).
2. Packing context (preload 2–4 files ≤ 55 KB, quote anchors for > 400-line
   files, split Vue SFCs at > 3 sites, preload `mount.ts` for DOM tests).
3. Picking runtime (`think` off except reworks/reviews, constant
   `numCtx: 32768`, `numPredict` per kind).
4. Picking the tool surface (toolless for closed digests, write-only, shell off).
5. Appending the mandatory prompt clauses (write-first, no `read_file`, no
   shell, reply in English, stop).
6. Sequencing (1–2 files per semantic job; 5–6 per mechanical sweep; deferred
   gates).
7. Verifying externally (format → vitest → eslint → audits → typecheck →
   path-separator diff check → loop until quiet).
8. Allowing exactly one `think: "on"` rework, then escalating, logging lines.
9. Recording telemetry and feeding it back into the playbook.

None of that is enforced today. The knowledge lives in
[[delegation-playbook]] (v4) and in the steering model's diligence, so a
weaker steering model — or a tired strong one — re-derives Run 1's 36.4%
greenfield-test first-pass rate. The fix is to move jobs 1–6 and 9 into
Kleron's delegate path (deterministic, model-independent), and job 7–8 into
existing Kleron machinery (checks + route escalation), leaving the steering
model only judgement: *what* to ask, and whether the result is acceptable.

## What already exists (reuse, do not duplicate — Golden Rule 1)

| Seam | Where | Reuse |
| --- | --- | --- |
| Job registry, FIFO queue, per-conversation concurrency, Ollama exclusive key | `src/main/services/delegate/DelegateJobService.ts` (`start`, `constructor` exclusiveKey) | Steering record rides `DelegateJobParams` → `onFinished` |
| `toolless`, `disallowBash`, `writable`, `runtime` params + forwarding | `DelegateJobService.ts` `DelegateJobParams` / `callRunner` (`toolless: true`, `disallowBash: true`) | Just not wired through the MCP tool yet (card `01MA2JZZ…`) |
| Smart router: model + taskClass + tier + escalation hop | `src/main/services/delegate/router/` (`routeDelegate`, `ResolveDelegate`) | Steering is its sibling: router picks *who*, steering shapes *how* |
| Preload manifest sized without reading contents | `router/types.ts` `PreloadManifest` (path + bytes) | Policy input: file counts/sizes, `.vue`/`.test.ts` shapes |
| Preload byte budget under fixed `numCtx` | `promptBuilder.ts` `preloadBudgetBytes`, `composeDelegate` | Policy clamps `numCtx` instead of the prompt silently truncating |
| System-prompt composition per flag set | `promptBuilder.ts` `delegateSystemPrompt(allowBash, useMarkers, allowlist, writable)` | Steering clauses append here, not in user prompts |
| Per-brand tool catalogs (shell/write stripping) | `toolCatalog.ts` (`codexDelegateArgs`, Claude args) | `toolless`/`disallowBash` already strip tools per brand |
| Route log per finished job | `routeLog.ts`, `routeLogDb.ts`, `sql/001_delegate_routes.sql` | Extend record with steering fields; stats come from here |
| Post-work checks runner | `src/main/services/checks/CheckRunner.ts` + `.kleron/checks.json` | Gate execution after write jobs (job 7) |
| Playbook pointer in steering guidance | `delegatorGuidance.ts` `delegationPlaybookGuidance` | Guidance shrinks to "pass `jobKind`; Kleron enforces the rest" |
| Settings schema + tiers + Delegation tab | `src/shared/settings/{types,defaults,metadata}.ts`, `SettingsDelegation.vue` | New steering keys are `ungated` sub-settings of `agents.delegator.enabled` |

## Design

### New layer: steering policy (pure, electron-free)

`src/main/services/delegate/steering/policy.ts`, mirroring `router/`'s shape:
pure inputs, injected facts, no I/O. Shared types in
`src/shared/delegate/steering.ts` (next to `route.ts`), main-only resolution
in the steering folder.

```ts
type DelegateJobKind =
  | 'digest'      // closed preloaded question, read-only
  | 'patch'       // bounded semantic edit, 1–2 files
  | 'sweep'       // mechanical 1-hunk-per-file, 5–6 unpreloaded files
  | 'greenfield'  // new module/test file(s), write-first
  | 'rework'      // one surgical fix pass with exact gate output
  | 'review'      // read-only adversarial pass over preloaded diff/files

interface SteeringPlan {
  jobKind: DelegateJobKind            // resolved (caller wins over inference)
  toolless: boolean
  disallowBash: boolean
  writable: boolean
  runtime?: OllamaRuntimeOverride     // defaults only; caller runtime wins
  clauses: string[]                   // appended to the system prompt
  warnings: SteeringWarning[]         // e.g. 'semantic-over-file-cap'
  microSpec?: 'kleron-tests'          // injected for greenfield tests
}
```

`resolveSteering(input: { jobKind?, needs, files, wikiDocs, prompt, manifest,
model, settings }): SteeringPlan` — deterministic, unit-testable as a table.

### Inference when the caller omits `jobKind` (advisory, always overridable)

| Signal (all already available main-side) | Inferred kind |
| --- | --- |
| `needs` has no `write`, files preloaded | `digest` (or `review` if the prompt is a diff/review — caller hint preferred) |
| `needs: ['write']` + target path matches `*.test.ts` and file does not exist | `greenfield` |
| `needs: ['write']`, ≤ 2 files, files preloaded | `patch` |
| `needs: ['write']`, ≥ 3 files, **no** preload, prompt carries exact old→new pairs | `sweep` |
| Prompt marked as a rework (new `jobKind: 'rework'` or `reworkOf` jobId) | `rework` |

Inference only sets defaults. The plan preview (below) shows the resolution,
so a mis-inference is visible before any tokens burn.

### Policy table (Playbook v4, encoded)

| kind | toolless | shell | think | numPredict | Caps | Extra |
| --- | --- | --- | --- | --- | --- | --- |
| digest | **true** | off | off | 2048 | ≤ 4 files / ≤ 55 KB preload | "answer strictly from preloaded files; no tools/XML; < 800 words" |
| patch | false | off* | off | 3072 | ≤ 2 preloaded files (warn + split advice) | anchors required > 400 lines (warn); SFC > 3 sites → advise script/template split |
| sweep | false | off* | off | 2048 | ≤ 6 files, no preload | defer gates until sweep completes |
| greenfield | false | off* | off | 4096 | ≤ 130-line target guidance | write-first clause; `mount.ts` preload + 8-point test micro-spec when target is a test |
| rework | false | off* | **on** ("keep reasoning brief") | 6144 | 1 per target set (see budget) | exact gate output + anchors auto-attached |
| review | **true** | off | on | 6144 | ≤ 40 KB preload | "no tools/XML; < 350 words; concrete bugs only" |

\* shell only when `needs` includes the new `'shell'` value **and**
`agents.delegator.allowBash` is on (existing global gate); otherwise
`disallowBash: true` — this is card `01MA2JZZ…`, wave 1.

Constant `numCtx: 32768` for local Ollama models is a policy default (caller
`runtime.numCtx` still wins, already validated Ollama-only in
`kleron-tools/delegate.ts`). Non-Ollama brands ignore `runtime` entirely —
no leakage, same rule the tool enforces today.

### Enforcement points (in order, all in the existing call path)

1. **`kleron_delegate` handler** (`src/main/kleron-tools/delegate.ts`): add
   `jobKind?: enum`, `needs: ['shell']`. Resolve the plan after model
   resolution, merge: caller runtime > policy defaults; `needs` > policy
   flags. Pass `toolless`/`disallowBash` into `delegateJobService.start`
   (params already exist there).
2. **New diagnostic `kleron_delegate_plan`** — sibling of
   `kleron_delegate_route` (same gate pattern, `gateRoutePreview`):
   returns the `SteeringPlan` + warnings without starting a job. Neon did
   this accounting in its head; now it's inspectable and testable.
3. **`DelegateJobService`**: carry the plan on `DelegateJobParams.steering`;
   include it in `DelegateJobRecord` handed to `onFinished` (route log).
   Caps are **warn-mode by default** (returned in the start/preview payload,
   never a hard reject mid-task) — the tool surface (toolless/shell) is the
   only hard enforcement, because it is a safety property, not a style one.
4. **`promptBuilder.delegateSystemPrompt`**: append `plan.clauses` (≤ ~120
   tokens/kind) next to the existing writable/bash sentences. System-prompt
   placement matters: user-prompt bans leaked in 2/9 digests; the system
   prompt already owns "you cannot run shell commands — do not attempt it".
5. **Micro-spec injection**: the 8-point test spec lives **once** in
   `src/main/services/delegate/steering/testMicroSpec.ts` and is appended
   when `microSpec` is set (greenfield test targets; `mount.ts` auto-preloaded
   for `*.dom.test.ts` if the caller forgot it, with a warning). The wiki
   playbook section mirrors it by hand — same as `delegatorGuidance` today.

### Gates + one-rework budget (jobs 7–8, reusing CheckRunner)

After a `writable` job finishes, `DelegateJobService` (or its `onFinished`
consumer in `index.ts`) runs the project's configured checks scoped to
`writtenFiles` via the existing `CheckRunner`, and the `await` payload gains
`gates: { name, passed, summary }[]`. This is the kanban "Checks" machinery
pointed at delegate output — no new runner.

Failure anatomy is already structured (`perf.calls`, `perf.doneReason`,
`success`), so first-pass is computable, not self-reported:

- `firstPass = success && doneReason !== 'length' && calls < 8 && gates all pass`
- A `rework` plan for a target set that already consumed its one rework
  returns `escalation: { reason: 'rework-budget-spent' }` in the preview —
  the exact analogue of the router's escalation hop, and the steering model
  fixes it directly (Playbook Principle 7), now with the reason on record.

### Telemetry → playbook feedback (job 9)

Extend the route-log record with steering fields (`job_kind`, `warnings`,
`calls`, `cache_hit_rate`, `gates_passed`, `first_pass`) — one additive
migration in `router/sql/`. A read-only `kleron_delegate_stats` aggregation
(by kind × model: first-pass rate, median calls/duration, escalation count)
turns Run 4+ benchmarking into a query instead of a hand-kept wiki table.
The wiki benchmark history stays the narrative; the DB becomes the numbers.

### Settings + guidance

- `agents.delegator.steering.enabled` (bool, default **true** when delegator
  is on — it only adds defaults/clauses), `agents.delegator.steering.mode`:
  `'warn' | 'enforce'` (caps), tier `ungated` with reason comments per
  AGENTS.md. UI: new section in `SettingsDelegation.vue` via `settingModel`.
- `delegatorGuidance.ts`: append one sentence — pass `jobKind` (or omit it
  and let Kleron infer); call `kleron_delegate_plan` when unsure. The
  playbook pointer stays: the wiki remains the *why*, the engine is the *how*.
- `DelegateExecutor` (Familiars/headless) gets the same policy for free
  because it already routes through `DelegateJobService` — one more reason
  to put the logic below the tool handler, not inside it.

## What this buys over Neon-by-hand

1. **Can't be forgotten.** Constant `numCtx`, `think` discipline, write-first
   and shell-off stop depending on steering-model diligence per call.
2. **Better than the manual loop:** gates run in-process at job end (no
   separate steering shell turn), rework budget/escalation is recorded, and
   first-pass telemetry is computed from `perf` blocks at scale.
3. **Cheaper steering works.** A small steering model only supplies intent
   (`jobKind` optional); classification, packing checks, runtime and clauses
   are deterministic. This is the precondition for routing whole cards to
   local models (Familiars) without a frontier model in the loop.
4. **Playbook becomes executable.** v4 → v5 is a policy-table edit + tests,
   not a prompt ritual re-taught to every new session.

## Risks / non-goals

- Mis-inference: mitigated by caller override + plan preview; inference
  never grants tools, it only *withholds* (toolless/shell) or adds text.
- Clause bloat diluting the task prompt: cap per kind, keep the existing
  system-prompt sentences as the single home for bans.
- Non-goals: no auto-splitting jobs (plan *advises*, steering still
  dispatches — splitting is judgement about intent), no gate *authoring*
  (checks.json stays user/project-owned), no persistence changes to the
  live-only job registry philosophy.

## Proposed implementation waves (cards)

1. **Wave 1 — tool surface + plan preview** (= filed card
   `01MA2JZZQ14WSEE1G67WX5KBX0`): `jobKind`/`needs:['shell']` params,
   `resolveSteering` policy + inference, `kleron_delegate_plan`, wiring
   `toolless`/`disallowBash` through `delegate.ts`. Tests: policy table,
   tool-handler tests beside `delegateAwait.test.ts`.
2. **Wave 2 — prompt shaping**: clauses + test micro-spec injection in
   `promptBuilder.ts`, runtime defaults (constant `numCtx`, per-kind
   `think`/`numPredict`), `mount.ts` auto-preload. Tests: `promptBuilder`
   unit tests, greenfield delegate integration test with fake runner.
3. **Wave 3 — gates + rework budget + telemetry**: CheckRunner post-write
   gates in the await payload, one-rework budget + escalation reason,
   route-log steering columns + `kleron_delegate_stats`. Tests:
   `DelegateJobService` steering-record and rework-budget suites styled on
   `DelegateJobService.queued.test.ts`.
4. **Wave 4 — settings + guidance + playbook sync**: settings keys/UI/
   guidance sentence, modes-test compliance (`modes.test.ts`), playbook v5
   note pointing at the engine, Run 4 benchmark against the policy on.

Each wave is independently shippable and stays behind
`agents.delegator.enabled`; wave 1 alone reproduces most of Neon's
tool-surface discipline.

## Empirical evidence (own data, coalesced 2026-12-17)

Sources: Kleron wiki runs 1–3 + `windows-hide` ([[qwen4-benchmark-run-3]],
[[delegation-playbook]] v4) and the ollama-lab corpus — `blind/` (run A),
`rca/` (staged-pipeline attempts), `results/*.json` probe runs (8 tasks /
69 tests, seed 42, RTX 5080), `results/tune_results.jsonl` +
`qwen4_tune.jsonl` (88 placement rows), `kleron-run/` per-model delegated
runs, `probes/probe.py`, `docs/spec-ollama-runtime-controls.md`. Mechanical
parsing scripts and summaries: `.kleron/tmp/evidence/analyze*.py`,
`summary1–3.md` (corpus copy excludes `recovery/` disk-forensics data, the
`rca/kleron-src` snapshot, and `__pycache__`; duplicate JSONs deduped by
content hash; runs with `finished_at: null` excluded from paired stats).

### E1. `think: "off"` is the single largest lever — 3–13× tokens, more tasks (probe A/B)

Same 8 tasks, same seed, only the reasoning setting changes:

| Model | Reasoning on | Reasoning off/low | Tokens on → off | Wall on → off |
| --- | --- | --- | --- | --- |
| qwen3.6:35b | 3/8 tasks, 25/69 tests | **8/8, 69/69** | 43,640 → 3,381 (**12.9×**) | 424.6s → 31.6s |
| qwen3.6:27b @66 layers | 4/8, 35/69 | **8/8, 69/69** | 41,287 → 3,254 (**12.7×**) | 835.7s → 66.7s |
| qwen4:35b-a3b (6000 cap) | 6/8, 59/69 | **8/8, 69/69** | 15,596 → 2,216 (**7.0×**) | 231.9s → 31.5s |
| gpt-oss:20b | high: 5/8, 41/69 | low: **8/8, 69/69** | 24,080 → 3,609 (**6.7×**) | 140.3s → 21.0s |
| north-mini-code-1.0 | 5/8, 43/69 | 6/8, 59/69 | 25,764 → 8,355 (3.1×) | 259.1s → 85.2s |
| qwen3.8:27b @64 (exception) | **8/8**, 69/69 | 7/8, 62/69 | 10,455 → 2,939 (3.6×) | 130.6s → 36.2s |

Five of six reasoning models pass *more* tasks with reasoning off; the sole
exception (qwen3.8) loses exactly one task (`dijkstra`) while costing 3.6×
fewer tokens. Non-reasoning models (`qwen3-coder:30b` 7/8, `devstral` 6/8)
fail differently — complete-but-wrong code (`done_reason: stop`,
`not_truncated: true`), which is a capability/gate problem, not a runtime
one.

### E2. Mechanism, not just correlation: thinking eats the output cap

For every reasoning-model failure above, `generation.done_reason` is
`length`, `content_chars` is **0**, and `thinking_chars` is 18k–26k chars
(≈4.5–6.5k tokens) — the model reasons until `num_predict` is exhausted and
never emits code (ollama-lab README's "over-deliberation"). Passing runs on
the same tasks show median thinking of 1,008 chars (qwen4), 1,954
(gpt-oss-high passes), 3,970 (north). The qwen4 `roman` failure is the
exception that proves the split: `stop`, 2,575 content chars, 8/9 tests —
a genuine wrong answer, fixed by a gate, not by a runtime knob. Pooled task
difficulty (probe, all configs): `parse_csv_line` 53%, `eval_expr` 65%,
`dijkstra` 75%, `roman` 76%, `lru_cache` 83%, `bugfix_binary_search` 91%,
`merge_intervals`/`top_k_words` 100% — the tasks reasoning-on destroys are
the same hard tasks it was supposed to help.

### E3. Placement cliffs: never force `num_gpu`; `num_ctx` is not a speed knob

From the 88-row tune sweep: gpt-oss:20b (fits fully) generates a flat
~174.5 tok/s at ctx 8k→64k. Where forced placement saturates the 16 GB
VRAM, prompt processing collapses (qwen3.8 @66 layers: prompt_tps 90 vs
~1,400–1,570 at 62–64 layers; north/coder forced rows fall to
13–17 tok/s vs ~104 default). qwen4's best rows are Ollama's *default*
placement at every ctx (50.4–57.0 tok/s); forcing 13–19 layers halves it.
The Lab README's rule stands: "Do not force layers on this model" — and the
steering-engine corollary is that policy defaults must never emit
`num_gpu`, and constant `numCtx: 32768` is justified purely by avoiding
15–36s context-resize reloads (Run 3: 37/38 warm loads 6–93ms, one 36.2s
cold post-reboot load in `dlg-dg33-1`).

### E4. Rounds are the token multiplier on the Kleron side

Run 3's 38-job table parsed mechanically: median 2 calls overall (3 for
first-pass patches, 1 for digests); the 3 jobs at ≥8 calls have median
177,306 input tokens vs 14,127 for ≤3-call jobs (**12.5×**) — each extra
round resends the whole context, KV cache notwithstanding. `windows-hide`
shows the same shape from the other side: 5–6-file unpreloaded mechanical
sweeps finished in 2 calls / 4–15k in-tokens. Job-count-weighted, input
tokens are dominated by round count, not preload size.

### E5. Job "OK" ≠ correct: gates are load-bearing, not polish

`kleron-run/` (Kleron-delegated 8-task runs): gpt-oss reported OK 8/8 jobs
but only 5/8 tasks pass (stray `"""` EOF markers — reproduced against raw
Ollama at 6/12 write calls, 2/12 unparseable; a prompt hint drove it to
0/12); devstral OK 8/8, tasks 6/8. north-mini-code burned 46,027 output
tokens (~10× the others' 2,630–5,828) across 561s, and 3 jobs ended with no
reply — two after writing a *correct* file. Blind run A reached 3,005
passed / 1 failed (the survivor passes alone — a suite-order flake) through
gates at every stage; its steering model still hand-fixed 3 lines. RCA
attempts on one bug: whole-tree-with-tools **0/7**, 30KB preloaded
no-tools **2/7** (two reasoning models emitted 6,728/7,691 reasoning tokens
and no answer), staged extract→check→adjudicate → best model fully correct
including the secondary path.

### E6. Sampling is a steering variable too

Lab README: temperature 0 caused runaway reasoning; the tuned runs use each
model's default sampling at seed 42. Policy must leave sampling at model
defaults — a well-meant `temperature: 0` "determinism" default would
reintroduce E2's failure mode through the back door.

## External prior art (investigated 2026-12-17)

- **Aider — architect/editor split + repo map** ([modes docs](https://aider.chat/docs/usage/modes.html)).
  A strong model proposes, a second model emits edits in a dedicated edit
  format; Aider notes some models "aren't able to propose coding solutions
  *and* specify detailed file edits all in one go" — our steering/delegate
  split, shipping since 2023. Its repo map (tree-sitter symbols ranked by
  PageRank over the dependency graph, fitted to a ~1,024-token budget)
  is *selected context*, not dumped files; prompt-cache markers on stable
  prefixes (examples, repo map, editable files) plus a cache-warm keepalive
  are the cloud analogue of our constant-`numCtx` / KV-cache discipline.
  Secondary write-ups put architect-mode savings at roughly 30–50% vs the
  planner alone — directionally consistent with E1/E4, not load-bearing.
- **Anthropic — multi-agent research system** ([Jun 2025](https://www.anthropic.com/engineering/built-multi-agent-research-system)).
  Lead (Opus) + parallel subagents (Sonnet) beat a single strong agent by
  90.2% on internal breadth-first evals, at ~4× chat tokens (single agent)
  to **~15×** (multi-agent). Three factors explained 95% of BrowseComp
  variance — token usage (80%), tool-call count, model choice. Their
  transferable rules: teach the orchestrator to delegate (objective,
  output format, tool guidance, boundaries per subagent); **scale effort
  to the query** (simple fact-finding = 1 agent, 3–10 calls); the lead
  saves its plan to memory beyond the context window. Our inversion: on
  one local GPU, parallelism costs *time*, not tokens — so breadth-first
  parallelism is only worth it for read-only digest/review kinds.
- **Cognition — "Don't Build Multi-Agents"** ([Jun 2025](https://cognition.com/blog/dont-build-multi-agents),
  with an Apr 2026 follow-up on what works). Principles: (1) share
  context — full traces, not summaries; (2) **actions carry implicit
  decisions**, so conflicting decisions silently produce incoherent
  results. Default: a single-threaded linear agent; even Claude Code's
  subtasks answer questions rather than write in parallel. Their 2026
  refinement — multiple agents contribute *intelligence*, writes stay
  single-threaded — is exactly our synthesis: delegates draft, gates and
  the steering model own the decision to keep a write. This is the
  strongest external argument for keeping Kleron's exclusive-Ollama
  sequencing and reserving parallelism for read-only kinds.
- **SWE-agent — Agent-Computer Interface** (Princeton, 2024). Interface
  design (simple/compact actions, concise feedback, linter-guarded edits,
  a 100-line viewer) moved SWE-bench results more than model choice;
  ablations cost multiple points each (removing the syntax guardrail
  ≈ −7.7pp in secondary reporting). Supports our E4/E5 shape and one
  mechanical upgrade: error-line **windows** (SWE-agent's viewer) as the
  machine version of Neon's hand-quoted anchors for large files.
- **Routing/cascade literature.** RouteLLM (Berkeley/LMSYS, ICLR 2025)
  routes *before* generation: >85% cost cut on MT-Bench at 95% of GPT-4
  quality, 14–26% of calls sent strong. FrugalGPT (Stanford) cascades
  *after* generation, escalating on a scorer: up to 98% on narrow tasks.
  Later agentic-routing work finds naive per-step application of either
  captures only ~31–44%, vs ~72% for workflow-aware routing at 97.3%
  quality. Kleron's router is already the hybrid — pre-generation routing
  at job grain plus a failure-escalation hop — and the steering stats in
  wave 3 are the analogue of RouteLLM's preference data for tuning its
  thresholds. Caveat: the headline percentages are single-turn benchmarks;
  they validate the *shape*, not our expected savings.

## Amended policy rules (evidence-driven deltas to the design above)

- **A1. `think` is per (model family × jobKind), never global.** Default
  `off` for digest/patch/sweep/greenfield; `on` only for rework/review
  (E1/E2). Map intent through model capability: gpt-oss cannot switch off
  in Ollama — its floor is `low`, which E1 shows is as accurate as medium
  at 1/7 the tokens. Non-thinking models ignore the setting. The one
  observed counter-case (qwen3.8 `dijkstra`, E1) is handled by the
  one-rework-with-thinking escalation, not by thinking-first defaults.
- **A2. Size `numPredict` from measured answer lengths, with a thinking
  budget when thinking is on.** Bounded authoring passes at ~160–1,040
  eval tokens on the probe suite; policy caps (2k/3k/4k by kind) already
  carry 2–4× headroom. For `think: "on"` kinds, E2's 18–26k thinking
  chars mean the cap must buy thinking *and* answer: floor 6,144 (Run 3's
  reworks/reviews all completed inside it), never below.
- **A3. The steering layer never emits `num_gpu`**, and warns if a saved
  Ollama profile sets one (E3). Constant `numCtx` stays, justified by
  reload avoidance only. Temperature is never defaulted (E6).
- **A4. Budget rounds, not just bytes.** The plan preview estimates
  round-trip cost (`preloadBytes × expectedRounds[kind]`) and warns past
  ~60k input tokens; per-kind iteration ceilings ride the existing
  `agents.delegator.maxIterations` setting (digest 1 via toolless, patch
  ~4 expected, sweep 2/batch). E4: rounds, not preload, dominate spend.
- **A5. Gates move from "wave 3 polish" to the definition of done.**
  `firstPass` (wave 3) must not count job `success` — E5 shows OK≠correct
  in 2 of 7 `kleron-run` models, and `writtenFiles` must surface even when
  a job ends without a reply (north-mini silent-success case). The await
  payload's `gates` block is a wave-2 requirement in practice: without
  it, wave 1/2's telemetry mislabels failures as passes.
- **A6. Parallelism only for read-only kinds.** Synthesis of Anthropic
  (parallel breadth, 15× tokens) vs Cognition (single writer): digest and
  review jobs may fan out; anything with `writable` runs sequentially
  (already enforced for one Ollama server by the exclusive key; extend
  the advice to cloud delegates in the plan preview).
- **A7. Error-line windows as machine anchors (wave 2.5).** When a
  rework's gate output names `file:line`, the policy layer extracts a
  ±30-line window main-side and preloads that instead of the whole file —
  SWE-agent's viewer finding, and the mechanical form of Neon's quoted
  anchors. Whole-file preload remains the fallback under 400 lines.
- **A8. Staged pipelines are presets, not prompts (future wave 5).**
  RCA (E5) and Blind A both won by staging extract→check→adjudicate; a
  `pipeline` preset composing digest/check/review jobs with fixed-format
  file outputs encodes that shape the way `jobKind` encodes single jobs.
  Repo-map-style symbol preloads (Aider) are the other wave-5 candidate,
  via Kleron's existing LSP infrastructure.

## Honest gaps in our evidence

- Probe suite: 8 small tasks, **1 seed** (lab README Open item 2 flags
  this); treat E1's exact multipliers as order-of-magnitude, not precise
  effect sizes. The E2 mechanism (length-cap + 0 content chars) is
  seed-independent by construction, which is why A1/A2 rest on it.
- Kleron runs 1–2 survive only as summary tables in the wiki (no per-job
  rows); Run 3 is the only fully logged run (38 jobs). Nothing was
  randomized — steering improvements and task mix co-vary.
- All placement/timing numbers are one machine (RTX 5080 16GB, Ollama
  0.40.21/22). VRAM cliffs (E3) will sit elsewhere on other hardware; the
  *rule* "never force placement, measure per model" is the portable part.
- External percentages (routing, architect-mode, Anthropic internal
  evals) come from other workloads and vendors' own evaluations; cited
  for architecture shape, never as our expected gains.


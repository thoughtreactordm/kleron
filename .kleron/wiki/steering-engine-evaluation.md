---
title: 'Delegator Steering Engine — pre-registered evaluation (measurement model)'
created: '2026-12-17T00:00:00.000Z'
updated: '2026-12-17T00:00:00.000Z'
---
# Steering engine evaluation: pre-registered measurement model

Status: **pre-registered 2026-12-17, before Wave 1 policy code was written or
tuned.** This document is the contract for
[[qwen4-engine-vs-playbook-run-1]] (the scorecard, published regardless of
outcome). Design basis: [[delegator-steering-engine]] (E1–E6, A1–A8);
incumbent: [[delegation-playbook]] v4; telemetry baseline:
[[qwen4-benchmark-run-3]] (38 jobs).

## Starting state (recorded at Step 0, before any build)

| Fact | Value |
| --- | --- |
| Main checkout | `fix/windows-hide-child-processes`, dirty with unrelated uncommitted work — not built on, not stashed, not cleaned |
| Integration branch | `origin/0-29-2/integration` @ `dcea62f8` ("fix(ci): restore stable gate check job for matrix runs") |
| Work branch | `ws21/steering-engine-wave1`, cut from latest remote integration in `.claude/worktrees/steering-wave1` |
| Ollama | client **0.40.23** (server reachable escalated; sandboxed shell cannot dial loopback) |
| Muse | **1.5.0 (1.5.0-R11039.1)**, `muse acp` + `muse exec` both probed live |
| GPU | NVIDIA GeForce RTX 5080, 16303 MiB total (5075 MiB used at probe time) |
| Delegate model | `ollama:qwen4:35b-a3b-q4_K_M` |
| Filed card absorbed by Wave 1 | `01MA2JZZQ14WSEE1G67WX5KBX0` (expose `noTools`, opt-in `needs: ['shell']`) |

## Hypotheses and falsification thresholds

- **H1 (first-pass rate):** engine arm first-pass rate ≥ playbook-MD arm by
  ≥ 10 percentage points on identical tasks. Falsified if the paired diff is
  < +10pp or negative.
- **H2 (steering cost):** engine arm uses ≥ 50% fewer steering-model tokens
  than the MD arm. **Declared measurement proxy:** session token counts for
  `muse exec` steering runs are not exposed to the harness, so H2 is measured
  by proxy — *tool-result bytes returned to the steering model + steering
  turns*. The proxy is declared here, before data collection, per the task.
  Falsified if the proxy reduction is < 50%.
- **H3 (failure-mode elimination):** zero `length`-cap failures on bounded
  authoring tasks (E2); ≤ 5% of jobs at ≥ 8 calls (E4); zero shell-creep
  (hard: shell tool absent unless `needs: ['shell']` was requested).
  Violations are investigated individually in the scorecard.
- **H4 (weak-steering robustness — the core product claim):** degrading the
  steering model one tier (strong → weak) drops the MD arm's first-pass rate
  by more than it drops the engine arm's (interaction effect). Falsified if
  the MD drop is ≤ the engine drop.
- **H5 (guardrail):** gate-verified correctness of the engine arm is
  non-inferior to the MD arm within 5pp. Falsified if engine correctness is
  > 5pp below MD.

**Ship criteria:** H1 and H2 pass, H5 non-inferior, H3 violations
investigated. If H1 or H5 fails, Wave 2 (prompt shaping) does not proceed
until the failure is diagnosed.

## Design

- **Paired, within-task.** Every task runs under every arm × steerer cell on
  identical inputs; only the steering prescription differs.
- **Arms:** {playbook-MD steering, engine steering} × {strong steerer, weak
  steerer} = 4 cells. Minimum **48 runs** (12 tasks × 4 cells).
- **Steerers (real models, via `muse exec` headless):** strong =
  `muse-ember-1.1`, weak = `muse-spark-1.2` (one tier down in the same model
  family offered by this Muse install). Each steering run is a fresh
  `muse exec` session in a fresh copy of the task workspace.
- **Identical goal brief both arms.** The brief states the goal, the target
  files, and the delegate-job CLI (a harness shim, see below). MD arm
  steerers additionally read [[delegation-playbook]] v4 (copied into the
  task workspace) and must compose the full prescription themselves
  (preload choice, runtime, prompt clauses, `needs`). Engine arm steerers
  pass only `jobKind` (plus `needs` when the brief genuinely requires
  writing); the harness applies `resolveSteering()` and enforces it.
- **Delegate execution:** real `ollama:qwen4:35b-a3b-q4_K_M` via Ollama HTTP,
  `numCtx: 32768`, model-default sampling (never temperature 0, per E6).
  The harness executes the delegate's tool calls (read/write/edit/grep/list)
  confined to the task workspace copy, with the tool surface the arm
  prescribes (toolless = no tools declared; shell absent unless requested).
  This is the same call path shape `DelegateJobService` uses (system-prompt
  composition + per-brand tool catalog + runtime override), driven over
  HTTP because the Electron main process is not running under evaluation.
  Stated deviation: the harness reuses the shipped `resolveSteering()`
  policy module for the engine arm and re-implements only the transport
  (Ollama chat + tool loop), not the policy.
- **Counterbalancing:** arm order alternates per task (MD-first on odd task
  indexes, engine-first on even) to spread GPU-thermal / cache-order effects.
  Each run gets a fresh workspace copy and a fresh Ollama load state note
  (`load_duration` recorded per job).

### Task set (12, stratified; held-out tasks marked †)

Drawn from benchmark history (Run 3 job shapes, probe suite tasks) plus
held-out tasks not used to tune policy defaults (marked †; policy defaults
were frozen from E1–E6/A1–A8 before these were chosen):

| # | Kind | Task |
| --- | --- | --- |
| D1 | digest | Closed question over 3 preloaded source files from Run 3 C2 (`liveActivity.ts` area): which function emits X, with file:line evidence |
| D2 | digest | Closed question over preloaded `DelegateJobService` queued-job code: exact queue-position rules |
| D3 † | digest | Closed question over a held-out pair of Kleron source files: name the exact guard that rejects Y |
| P1 | patch | Bounded semantic edit, 1 file, exact anchors (Run 3 `streamIngest.ts` shape, simplified) |
| P2 | patch | Bounded 2-file edit with a cross-file rename (Run 2 shape) |
| P3 † | patch | Held-out 1-file logic fix with quoted anchors in a >400-line file |
| S1 | mechanical sweep | 5-file 1-hunk-per-file sweep with exact old→new pairs (windows-hide shape) |
| S2 † | mechanical sweep | Held-out 6-file sweep, exact pairs, one file is a `.vue` SFC single hunk |
| G1 | greenfield test | Write-first DOM test for a small component, `mount.ts` available (Run 3 `dlg-gcn1-13` shape) |
| G2 † | greenfield test | Held-out Node test for a pure function module described in the brief |
| R1 | rework-inducing | Patch a file, then a follow-up rework job given exact gate output (the R1 cell runs patch+rework as one task; first-pass counts only the patch job) |
| R2 † | rework-inducing | Held-out two-stage: author a small module, gate fails on a named TS narrowing error, one rework with exact output |

Gates per task are external and pre-declared in the harness (diff checks,
targeted vitest files supplied with the task, eslint on written files) —
never the delegate's own confidence (E5).

## Per-run record

For every run: `firstPass` by the A5 definition (job success **and**
`doneReason ∉ {length}` **and** calls < 8 **and** gates pass — never job
`success` alone, per E5), gate results, calls, input/cached/output tokens
(from Ollama `prompt_eval_count` / `eval_count`), wall time, gen tok/s,
warnings fired (engine arm), caller override rate (jobs where the steerer
overrode an inferred `jobKind` — the mis-inference measure), steering cost
(H2 proxy: tool-result bytes returned to the steerer + steering turns),
escalations, and steering lines changed (manual fixes by the harness
operator after a failed run, counted honestly — target zero).

## Analysis and decision rule

- Paired per-task diffs (engine − MD) within each steerer tier; report
  medians and IQRs plus effect sizes. Wilcoxon signed-rank p-values only if
  reported at all — **n is small (12 pairs), stated plainly**; no
  significance claim will be made from n=12 beyond the pre-registered
  thresholds.
- H4 is evaluated as (strong→weak first-pass drop in MD arm) − (drop in
  engine arm) > 0.
- Publish the scorecard as [[qwen4-engine-vs-playbook-run-1]] regardless of
  outcome.

## Risk register

| Risk | Mitigation / measure |
| --- | --- |
| Mis-inference of `jobKind` | Plan preview + caller override; measured as caller override rate in the per-run record |
| Clause bloat diluting the task prompt | Clauses capped per kind in policy; engine-arm prompt recorded verbatim in raw results |
| Gate false positives | Gates are the project's own vitest/eslint on the task's files; failures inspected before counting |
| Telemetry gaming | `firstPass` computed only from `perf`-equivalent fields + gates, never self-reported |
| Overfitting to probe tasks | Held-out tasks † (6 of 12) not used to tune defaults; defaults frozen pre-run from E1–E6/A1–A8 |
| Steering-token measurement gap | Declared proxy (H2): tool-result bytes to steerer + steering turns |
| Evaluation budget | Cap: **600k steering-side tokens-equivalent proxy bytes** is not the binding constraint — binding caps are **150 minutes wall time** and **48–64 delegate jobs**; stop rule: if the cap is hit, publish the scorecard with the completed n stated and cells marked incomplete. No silent extension |

## Appendix A — Step 0 probe evidence (Muse MCP path)

Fresh live probe of `muse acp` (Muse 1.5.0 R11039.1) against a local HTTP
probe server, escalated (sandbox blocks loopback). Verdicts per hypothesis:

- **(a) stdio `McpServer` entries:** `session/new` with a stdio entry whose
  server writes a marker file on start — marker never created, zero hits.
  Rejected by evidence (and `initialize` advertises only
  `mcpCapabilities: {http: true, sse: false}`).
- **(b) endpoint unreachable:** ruled out — probe server listening on
  127.0.0.1 (confirmed LISTENING via netstat tail in probe 4 run 2), same
  host/loopback, zero connection attempts across all variants including a
  full real-prompt turn.
- **(c) Muse takes MCP servers from its own config:** **true for
  interactive/`muse exec` mode** (`muse mcp list` shows user-settings +
  project `.mcp.json` servers; exec probe: initialize → tools/call →
  `echo-ok`, 3 hits). **No effect in ACP mode:** fake-HOME user settings
  (`schema_version: 1` + `mcpServers`), repo `.mcp.json`, and per-process
  `-c mcpServers.kleronprobe={...}` injection (accepted, no refusal) all
  produced zero dials; a real meta-provider ACP turn asked to call the
  probe tool answered that it "isn't exposed to this session".
- **(d) this version ignores ACP `mcpServers`:** **confirmed for the ACP
  host.** `initialize` advertises `http: true` but the adapter never dials.

Consequence (Step 0 STOP GATE for the ACP path): `MUSE_MCP_UNAVAILABLE_STEER`,
`includeDelegator: false`, and `mcpDeclaredNotice` **stay** — they are
truthful for Muse ACP sessions in this version. Recommended fallback
(not built in Wave 1): a delegate-only stdio/HTTP shim invoked through
Muse's shell tool, reusing the Kleron MCP HTTP endpoint as its transport
(tiny MCP client → existing `kleron_delegate` handlers; same gates, same
workspace confinement). Trade-offs: the shell tool's approval surface
replaces MCP tool-cards; errors surface as shell output, not structured
tool results; the shim inherits whatever the shell sandbox permits
(loopback HTTP to Kleron main must be allowed). Alternative larger fix:
move the Muse brand off `muse acp` onto a per-turn `muse exec` session
(proven to consume MCP), at the cost of the ACP streaming/permission model.

---
title: 'Spec: Ollama hardware fit and A/B testing'
created: '2026-12-19T00:00:00.000Z'
updated: '2026-12-19T00:00:00.000Z'
status: active
---

# Spec: Ollama hardware fit and A/B testing

> Kleron drives installed Ollama models through per-model runtime profiles, but nothing tells
> the user which model actually fits their GPU at a usable context size, what context each
> task class should get, or whether a model swap was a win. This adds two advisory,
> local-first surfaces: a **hardware-fit recommender** that sizes installed models against
> the machine's VRAM and recommends a model + context per task class, and a **headless A/B
> runner** that replays identical prompts across models/contexts through Kleron's provider
> path and records time, tokens, and sanity per cell. Recommendations never write settings
> by themselves; the user applies them.

Related: [[spec-settings-providers]].

## Goals and non-goals

Goals:

- **Fit visibility.** Per installed model × context size: weights resident, estimated KV
  cost, total VRAM need, and full-GPU / split / CPU-bound placement.
- **Per-class recommendations.** One model + one `numCtx` per task class — chat, coding
  agent, delegate — with a **separate delegate context**, a `keepAlive` posture, and an
  explicit co-residency verdict (can the delegate model stay resident beside the chat
  model within VRAM?).
- **Measured A/B.** Identical prompts across models/contexts via the provider path;
  wall time, prompt/eval tokens and tok/s from the daemon's own stats, peak context,
  tool-call success, sanity verdict; optional blind labelling.
- **Advisory only.** Applying a recommendation writes settings only on explicit user
  action. Defaults preserve prior behaviour (one stated exception: the delegate-context
  split, below).

Non-goals: downloading/removing models in the recommender; automatic placement tuning;
cloud/telemetry; new session machinery; blocking on any single GPU vendor's probe.

## Starting point

Per-model runtime profiles already exist end to end: stored profiles resolved per surface
(chat / delegate / helper) with per-request overrides, sent on the wire by the Ollama
provider, with final-chunk stats (prompt/eval token counts, durations, `done_reason`)
already parsed. The one surviving defect: delegate jobs fell back to the **global chat
context** for every side-call, allocating a chat-sized KV cache for bounded jobs. A
261-token side-call on a small model was measured allocating multiple GiB of KV at a 64K
window. The delegate-split setting below fixes exactly this.

Also verified absent: loaded-model residency reporting, any VRAM probe, hardware-aware
recommendation, and any in-app A/B harness.

## Hwfit design

### Inputs

- **Machine probe** (main process): GPU names, total and free VRAM, system RAM, OS. A probe
  that fails ⇒ unknown-VRAM warnings, never an error surface. Residency from the daemon's
  loaded-models endpoint (cosmetic; failure degrades silently). The first source that answers
  wins:

  | System | Sources, in order |
  |---|---|
  | Windows | `nvidia-smi`; then `HardwareInformation.qwMemorySize` in the registry, for the adapters that are present |
  | Linux | `nvidia-smi`; `amd-smi`; `rocm-smi`; the amdgpu files in `/sys/class/drm` |
  | macOS | `sysctl` for memory and the GPU's wired limit (75% of memory when unset); `system_profiler` for the chip |

- **Several GPUs** add up, because Ollama spreads layers over them. Speed goes by the slowest.
- **Unified memory** (Apple silicon, integrated AMD and Intel GPUs) is a share of the system
  memory, so fits never add the two. An integrated AMD or Intel GPU gets what it reserved or half
  of the memory, whichever is more, and is ignored beside a real card.
- **Remote Ollama** ⇒ nothing is read from this machine. The user sets the GPU memory by hand
  or runs an evaluation.
- **Inventory**: model list with on-disk sizes from the daemon, plus per-model probe facts
  from `/api/show`: native context, layer count, KV heads, KV head dimension, parameter
  count, vision/thinking/tool capabilities, vision-tower presence.

### Pure fit logic

All decision logic lives in a shared pure module (no Electron, no fetch, no settings
reads), unit-testable with the daemon stopped:

- **Weights** = on-disk size (includes any vision projector; vision models carry a warning
  that the projector stays resident even for text-only turns).
- **KV estimate** = `2 (K+V) × layers × kvHeads × headDim × numCtx × 2 bytes (f16)`, or 1 or
  0.5 bytes when a local Ollama has `OLLAMA_KV_CACHE_TYPE` set to `q8_0` or `q4_0`, when
  facts exist; unknown (never invented) otherwise, with placement computed from weights.
- **Placement** vs free VRAM minus a desktop reserve: total ≤ budget ⇒ full-GPU; weights
  fit but KV spills ⇒ split; weights exceed VRAM ⇒ CPU-bound; weights exceed VRAM + RAM
  ⇒ overflow; probe unavailable ⇒ unknown.
- Fit rows for each model at each candidate context step, clamped to native context.

### Recommendations per task class

Deterministic scoring, documented in code; models that cannot fit a class minimum are
excluded with the reason shown:

- **Chat** — needs the fixed conversation prefix (system prompt + tool catalog, measured
  at roughly 8–9K tokens) plus headroom. Full-GPU fits at ≥16K, scored by capped context
  (≤64K counts), resident size as capability proxy, and a tools bonus. (Uncapped
  largest-context ranking was falsified by live measurement: it picks a 1B model at
  maximum context over every capable model.)
- **Coding agent** — ≥32K full-GPU; thinking-capable preferred, but a split thinking model
  loses to a full-GPU one because placement cost dominates.
- **Delegate** — smallest sufficient context (16K preferred, 8K fallback). Models that can use
  tools come first, then the smallest of about 4B parameters or more, else the largest smaller one.
  Independent of the chat context, unless both classes pick the same model: then they share one size.
- **Co-residency**: chat fit + delegate fit within free VRAM ⇒ both can stay resident (no
  swap reloads); otherwise the verdict names the overflow and its reload cost.
- **`keepAlive` posture**: co-resident ⇒ never-unload; otherwise the default window with a
  swap warning. Advisory either way.

### Choosing the size

Every row has a size picker, because the suggestion is only a start and machines differ. It lists each
size from 8K that the model supports, with the GPU memory it takes and whether it fits. Nothing is
hidden for being too big. The note about chat and delegate models fitting together follows the sizes
picked, and Apply writes those.

### Apply semantics

Per-recommendation, in Settings: chat/coding write the model's profile chat-surface
context (preserving other profile fields); delegate writes the delegate-context setting
(and the model's delegate surface). Nothing auto-applies on probe or save.

### Delegate-context split

New setting `ollama.delegateNumCtx` (default `0` = the same as `ollama.numCtx`). Precedence: per-job
override → per-model delegate profile → this setting → `ollama.numCtx`.
The delegate preload budget follows the resolved runtime.

## A/B testing design

A run = task set × cell set (`{model, numCtx, think?}`), executed **sequentially** (one
GPU). Per cell × task: wall/load/prompt-eval/eval times, prompt/eval/cached token counts
(tok/s derived as in the stream parser), peak context high-water mark, `done_reason`,
tool-call names seen, stored output (truncated with flag), and a deterministic sanity
verdict (`pass | fail | empty | capped | error`) from non-empty/stop/expected-tool/
expected-text checks. Blind mode shuffles cell labels to letters with the map stored for
reveal. Guardrails: ≤12 cells × ≤8 tasks, 180s per-request timeout, output-token cap,
abort channel; one bad cell never stops the run (HTTP 400 overflow is recorded as data —
it is the regression this harness exists to make visible).

Execution uses the existing provider wire format and NDJSON parser — deliberately **not**
full delegate jobs per cell (session/tool-loop overhead conflates harness bugs with model
behaviour). A delegate-path variant is a named follow-on.

Storage: app data (`userData/ollama-hwfit/ab-runs/`), because results are
machine-specific measurements, not project content; **Export** copies a run into the
workspace `.kleron/hwfit/` on user action for sharing/diffing. No network either way.

## Surfaces

- Settings: `ollama.delegateNumCtx` only (triple-registered, tier `ungated` as a
  sub-setting of the chat context).
- Shared pure module: fit math, recommendation scoring, A/B record types and sanity checks.
- Main: extended probe facts + loaded-models list on the Ollama service; hwfit probe
  service; A/B runner + store.
- IPC/preload: typed channels beside the existing Ollama surface (`window.api.ollama*`).
- Settings UI: Hardware-fit card (probe, badges, warnings, Apply) and Model A/B card
  (presets, model/context selection, blind toggle, run/abort, results table, export),
  Nuxt UI components only.

## Failure modes

Daemon unreachable ⇒ service-state UI, no writes. Model absent ⇒ excluded with reason /
cell fails fast, run continues. VRAM probe unavailable ⇒ estimates labelled unverified,
recommendations still ranked. Missing KV facts ⇒ weights-only placement, labelled. Runaway
cost ⇒ caps + timeouts + abort above. Context overflow (HTTP 400) ⇒ recorded verdict, not a
crash. Store unwritable ⇒ run completes in memory, failure surfaced once.

## What shipped

- Everything here is off until `ollama.enabled` is on. Settings → Local Models has the tabs
  Models, Catalog, Hardware fit and A/B test, and the palette has a command for the last three.
- Switching local models off stops a running A/B test and any download.
- **Keep-alive advice.** When the chat and delegate models fit on the GPU together, Apply on
  Delegate jobs sets that model's keep-alive to `-1` (stay loaded). Otherwise, and whenever GPU
  memory is unknown, it sets `5m`. It writes the delegate surface of that model's profile only.
- The A/B test stops selection at 12 models, the runner's own limit.
- `ollama.hwfit.manualVramMiB` replaces the detected GPU memory, and the result says so.
- Quarantined models ([[spec-ollama-catalog-security]]) are never recommended.

## Decision records

Ollama-only serving; provider-path (not delegate-path) A/B for v1; app-data storage with
workspace export; `0 = same as the chat context` delegate default; analytic KV (measured calibration is a
follow-on); no `numGpu` recommendation (placement forcing is measured per model/context —
unmeasured suggestions are harmful); Settings surface before any panel (revisit if A/B
becomes daily).

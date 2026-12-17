// The steering policy: pure, deterministic, electron-free resolution of a
// delegate call's shape (design: [[delegator-steering-engine]], evidence
// E1–E6, amended rules A1–A4). The router picks *who* runs; this picks *how*:
// tool surface, Ollama runtime defaults, system-prompt clauses, cap warnings.
//
// Enforcement is deliberately narrow: the tool surface (toolless / shell) is
// hard, everything else is a default the caller's explicit `runtime`/`needs`
// still win over, and caps only warn. Inference never grants tools — it can
// only withhold them or add text — so a mis-inference costs quality, not safety.

import type { OllamaRuntimeOverride } from '../../../../shared/ollamaRuntime'
import type {
  DelegateJobKind,
  SteeringPlan,
  SteeringWarning
} from '../../../../shared/delegate/steering'

export interface SteeringManifestEntry {
  path: string
  bytes: number
}

export interface SteeringInput {
  /** Caller-supplied kind; always wins over inference. */
  jobKind?: DelegateJobKind
  /** The call's `needs` (now incl. opt-in `'shell'`), when supplied. */
  needs?: readonly string[]
  /** Caller `noTools: true` (the filed card's surface): forces toolless. */
  noTools?: boolean
  /** Job the caller is reworking (its failed gate output rides the prompt). */
  reworkOf?: string
  prompt: string
  /** Preloaded file paths (the call's `files`). */
  files?: readonly string[]
  /** Preload sizes, path + bytes only (never contents). */
  manifest?: readonly SteeringManifestEntry[]
  /** Resolved brand-qualified delegate id, e.g. `ollama:qwen4:35b-a3b-q4_K_M`. */
  model: string
  /** `agents.delegator.allowBash` — the global ceiling `needs: ['shell']` needs. */
  allowBash: boolean
  /** Whether a prompt-hinted target exists on disk; unset = unknown (no greenfield inference). */
  targetExists?: boolean
}

/** Constant for every Ollama job (A3): avoids 15–36s context-resize reloads (E3). */
const NUM_CTX = 32768

/** Output caps per kind (A2: think-on kinds floor at 6144 so reasoning + answer fit). */
const NUM_PREDICT: Record<DelegateJobKind, number> = {
  digest: 2048,
  patch: 3072,
  sweep: 2048,
  greenfield: 4096,
  rework: 6144,
  review: 6144
}

/** Expected tool rounds per kind, for the A4 round-cost estimate. */
const EXPECTED_ROUNDS: Record<DelegateJobKind, number> = {
  digest: 1,
  patch: 4,
  sweep: 2,
  greenfield: 2,
  rework: 2,
  review: 1
}

/** Bytes per token estimate for the round-cost warning (code ≈ 3.5–4). */
const BYTES_PER_TOKEN = 3.5
/** Parallel-frame input-token budget past which rounds dominate spend (A4, E4). */
const ROUND_COST_TOKEN_WARN = 60_000
/** A patched file past ~24 KB is probably >400 lines: anchors territory (playbook rule 11). */
const LARGE_FILE_BYTES = 24_000

const CLAUSES: Record<DelegateJobKind, string[]> = {
  digest: [
    'The full contents of the preloaded files are already in the request above. Do not call ' +
      'tools or emit XML tags. Answer strictly from the preloaded files, under 800 words, and stop.'
  ],
  patch: [
    'Do NOT run shell commands, vitest, eslint, or typecheck — the caller runs all verification ' +
      'gates. Do NOT call read_file. Apply the edit cleanly and stop immediately.'
  ],
  sweep: [
    'Apply exactly the listed old→new replacements, one per file. Do NOT run shell commands or ' +
      'verification gates — the caller checks the whole sweep afterwards. Stop when the list is done.'
  ],
  greenfield: [
    'Write-first: emit ONE write_file call as your FIRST tool call, then stop. Do NOT call ' +
      'read_file, grep, list_dir, or shell commands first.'
  ],
  rework: [
    'Keep your reasoning brief. Reply concisely in English. Do NOT run shell commands — the ' +
      'caller re-runs the gates.'
  ],
  review: [
    'The full contents of the preloaded files are already in the request above. Do not call ' +
      'tools or emit XML tags. Keep reasoning brief, reply under 350 words with concrete bugs only.'
  ]
}

/** Path-like tokens a prompt names (for target inference); relative paths only. */
export function promptPathHints(prompt: string): string[] {
  const found = prompt.match(/[\w][\w./-]*\.(?:dom\.test\.ts|test\.ts|tsx?|vue)/g) ?? []
  return [...new Set(found.map((p) => p.replace(/^\.\//, '')))]
}

function isTestPath(p: string): boolean {
  return /\.test\.ts$/.test(p)
}

/** The steering intent for `think`, mapped per model family (A1, E1). */
function thinkFor(model: string, intent: 'off' | 'on'): OllamaRuntimeOverride['think'] {
  const id = model.toLowerCase()
  // gpt-oss cannot switch reasoning off in Ollama; `low` measured as accurate as
  // medium at a seventh of the tokens (E1), and `medium` is its "on" (the
  // resolver maps on→medium for level models too; emitting it keeps the plan
  // honest without depending on runtime facts).
  if (id.includes('gpt-oss')) return intent === 'off' ? 'low' : 'medium'
  // Boolean-think reasoning families. Everything else (coders, gemma, llama…)
  // ignores the setting entirely, so omit it rather than sending dead weight.
  // The *-coder builds are the non-thinking line (E1) even under a qwen3 name.
  if (/(qwen3|qwen4|north-mini)/.test(id) && !id.includes('-coder')) return intent
  return undefined
}

/** Runtime defaults for one kind on the resolved model; Ollama brands only (A3). */
function runtimeFor(model: string, kind: DelegateJobKind): OllamaRuntimeOverride | undefined {
  if (!model.startsWith('ollama:')) return undefined
  const thinkIntent = kind === 'rework' || kind === 'review' ? 'on' : 'off'
  const think = thinkFor(model, thinkIntent)
  // Never num_gpu (E3 placement cliffs) and never temperature (E6: temp 0
  // reintroduces runaway reasoning) — by construction, not by filtering.
  return {
    numCtx: NUM_CTX,
    numPredict: NUM_PREDICT[kind],
    ...(think !== undefined && { think })
  }
}

/**
 * The deterministic inference table (design doc). Runs only when the caller
 * omitted `jobKind`; the plan preview shows the resolution so a mis-inference
 * is visible before any tokens burn.
 */
function inferKind(input: SteeringInput, writable: boolean): DelegateJobKind {
  if (input.reworkOf) return 'rework'
  const hints = promptPathHints(input.prompt)
  const preloaded = input.files ?? []
  if (writable) {
    // A new *.test.ts target the prompt names, confirmed absent by the caller.
    if (input.targetExists === false && hints.some(isTestPath)) return 'greenfield'
    // Unpreloaded write with exact old→new pairs spelled in the prompt: the sweep shape.
    const sweepShape = /→|->|old_string/.test(input.prompt)
    if (preloaded.length === 0 && sweepShape) return 'sweep'
    return 'patch'
  }
  // Read-only: a review-shaped prompt over preloaded material is a review.
  if (/\b(adversarial|review|edge[- ]case|blocking bugs)\b/i.test(input.prompt)) return 'review'
  return 'digest'
}

function warningsFor(
  input: SteeringInput,
  kind: DelegateJobKind,
  needsShell: boolean,
  warnings: SteeringWarning[]
): void {
  const manifest = input.manifest ?? []
  const preloadBytes = manifest.reduce((sum, e) => sum + e.bytes, 0)
  const fileCount = (input.files ?? []).length || manifest.length
  if (kind === 'digest' && (fileCount > 4 || preloadBytes > 55_000)) {
    warnings.push('digest-over-preload-budget')
  }
  if (kind === 'review' && preloadBytes > 40_000) warnings.push('review-over-preload-budget')
  if (kind === 'patch' && fileCount > 2) warnings.push('semantic-over-file-cap')
  if (kind === 'patch' && manifest.some((e) => e.bytes > LARGE_FILE_BYTES)) {
    warnings.push('large-file-needs-anchors')
  }
  if (kind === 'sweep') {
    const targets = promptPathHints(input.prompt).length
    if (targets > 6) warnings.push('sweep-over-file-cap')
  }
  if (kind === 'greenfield') {
    const hints = promptPathHints(input.prompt)
    const needsMount = hints.some((p) => p.endsWith('.dom.test.ts'))
    const preloaded = new Set([...(input.files ?? []), ...manifest.map((m) => m.path)])
    if (needsMount && ![...preloaded].some((p) => p.endsWith('mount.ts'))) {
      warnings.push('mount-not-preloaded')
    }
  }
  // A4: rounds, not preload, dominate spend (E4) — budget the round trips.
  const estTokens = (preloadBytes / BYTES_PER_TOKEN) * EXPECTED_ROUNDS[kind]
  if (estTokens > ROUND_COST_TOKEN_WARN) warnings.push('round-cost-high')
  if (needsShell && !input.allowBash) warnings.push('shell-not-allowed-globally')
}

/** Resolve the steering plan for one delegate call. Pure; caller values win. */
export function resolveSteering(input: SteeringInput): SteeringPlan {
  const needs = input.needs ?? []
  const writable = needs.includes('write')
  const needsShell = needs.includes('shell')
  const kind = input.jobKind ?? inferKind(input, writable)

  // Needs outrank the kind's defaults: a caller asking for writes (or shell)
  // on a digest-shaped call still gets a working surface, never a toolless one.
  const kindToolless = kind === 'digest' || kind === 'review'
  const toolless = !writable && !needsShell && (input.noTools === true || kindToolless)
  const disallowBash = !(needsShell && input.allowBash) || toolless

  const warnings: SteeringWarning[] = []
  warningsFor(input, kind, needsShell, warnings)

  const hints = promptPathHints(input.prompt)
  const microSpec =
    kind === 'greenfield' && hints.some(isTestPath) ? ('kleron-tests' as const) : undefined

  return {
    jobKind: kind,
    inferred: input.jobKind === undefined,
    toolless,
    disallowBash,
    writable,
    runtime: runtimeFor(input.model, kind),
    clauses: CLAUSES[kind],
    warnings,
    ...(microSpec && { microSpec })
  }
}

/**
 * The A5 first-pass definition, computed from perf + gates only (never job
 * `success` alone, E5). For writable jobs a gates block must have run and
 * passed; absent gates count as not-passed rather than silently passing.
 */
export function computeFirstPass(args: {
  success: boolean
  doneReason?: string
  calls: number
  writable: boolean
  gates?: readonly { passed: boolean }[]
}): boolean {
  if (!args.success) return false
  if (args.doneReason === 'length') return false
  if (args.calls >= 8) return false
  if (args.writable && (!args.gates || args.gates.length === 0)) return false
  return (args.gates ?? []).every((g) => g.passed)
}

// Pure, deterministic resolution of a delegate job's tool surface, runtime defaults, clauses,
// and advisory warnings. Only the tool surface (toolless / shell) is hard-enforced; caller
// runtime/needs always win, and inference can only withhold tools, never grant them.

import { posix } from 'node:path'
import { toPosixPath } from '../../../../shared/platform'
import { type OllamaRuntimeOverride } from '../../../../shared/ollamaRuntime'
import type { DelegateSteeringMode } from '../../../../shared/settings/types'
import type {
  DelegateJobKind,
  ReworkFile,
  SteeringDefaults,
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
  /** The call's `needs` (including opt-in `'shell'`), when supplied. */
  needs?: readonly string[]
  /** Forces toolless execution. */
  noTools?: boolean
  /** Job the caller is reworking (its failed gate output rides the prompt). */
  reworkOf?: string
  prompt: string
  /** Preloaded file paths (the call's `files`). */
  files?: readonly string[]
  /** Preloaded wiki docs (the call's `wikiDocs`). */
  wikiDocs?: readonly string[]
  /** The folder the job runs in, to read absolute paths against. */
  projectPath?: string
  /** Preload sizes, path + bytes only (never contents). */
  manifest?: readonly SteeringManifestEntry[]
  /** What the prompt's error output points into (`findReworkFiles`); used by reworks only. */
  reworkFiles?: readonly ReworkFile[]
  /** Resolved brand-qualified delegate id, e.g. `ollama:qwen4:35b-a3b-q4_K_M`. */
  model: string
  /** Probed `/api/show` thinking flags when available; beats the model-name heuristic. */
  modelThinking?: boolean
  modelThinkLevels?: boolean
  /** `agents.delegator.allowBash` — the global ceiling `needs: ['shell']` needs. */
  allowBash: boolean
  /** Whether a prompt-hinted target exists on disk; unset = unknown (no greenfield inference). */
  targetExists?: boolean
  /** Whether the job's project has Kleron's DOM-test mount helper; unset = unknown. */
  mountTsExists?: boolean
  /** Whether `reworkOf` already used its one rework (caller checks job records). */
  reworkBudgetSpent?: boolean
  /** The steering switch (`agents.delegator.steering.enabled`); unset = on. */
  steeringEnabled?: boolean
  /** `agents.delegator.steering.mode`; unset = enforce. */
  steeringMode?: DelegateSteeringMode
}

/** Output caps per kind: think-on kinds floor at 6144 so reasoning + answer both fit. */
const NUM_PREDICT: Record<DelegateJobKind, number> = {
  digest: 2048,
  patch: 3072,
  sweep: 2048,
  greenfield: 4096,
  rework: 6144,
  review: 6144
}

/** Expected tool rounds per kind for the round-cost warning estimate. */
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
/** Parallel-frame input-token budget past which tool rounds dominate spend. */
const ROUND_COST_TOKEN_WARN = 60_000
/** Past ~24 KB (~400 lines), patches should cite line anchors rather than whole-file context. */
const LARGE_FILE_BYTES = 24_000

const CLAUSES: Record<DelegateJobKind, string[]> = {
  digest: [
    'The full contents of the preloaded files are already in the request above. Do not call ' +
      'tools or emit XML tags. Answer strictly from the preloaded files, under 800 words, and stop.'
  ],
  patch: [
    'Do NOT run shell commands, tests, linters, or typecheckers — the caller runs all verification ' +
      'gates. Do NOT call read_file. Apply the edit cleanly and stop immediately.'
  ],
  sweep: [
    'Apply exactly the listed old→new replacements, one per file. Do NOT run shell commands, ' +
      'tests, linters, or typecheckers — the caller checks the whole sweep afterwards. Stop when the list is done.'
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

/** A quoted script handed to a shell, as in `bash -lc "..."`: it names what a command reads. */
const SHELL_SNIPPET = /(?<=\s)-(?:[a-z]*c|command)\s+(?:"(?:\\.|[^"\\])*"|'[^']*')/gi
const PATH_TOKEN =
  /(?<![\w@./\\~-])(?:[A-Za-z]:(?=[\\/]))?[\w@./\\~-]*\.(?:(?:test|spec)\.[cm]?[jt]sx?|tsx?|vue)(?!\w)/g

/** Project-relative paths a prompt names. One outside `projectPath`, or absolute without it, is no target. */
export function promptPathHints(prompt: string, projectPath?: string): string[] {
  const found = prompt.replace(SHELL_SNIPPET, ' ').match(PATH_TOKEN) ?? []
  return [...new Set(found.flatMap((p) => projectRelativePath(p, projectPath) ?? []))]
}

/** One spelling per project file: forward slashes, no `.` segments, relative. Purely textual. */
export function projectRelativePath(file: string, projectPath?: string): string | undefined {
  let path = posix.normalize(toPosixPath(file))
  if (/^(?:[A-Za-z]:)?\//.test(path)) {
    if (!projectPath) return undefined
    const root = `${posix.normalize(toPosixPath(projectPath)).replace(/\/$/, '')}/`
    const windows = /^[A-Za-z]:/.test(root)
    const inside = windows
      ? path.toLowerCase().startsWith(root.toLowerCase())
      : path.startsWith(root)
    if (!inside) return undefined
    path = path.slice(root.length)
  }
  return /^(?:\.\.|~)(?:\/|$)/.test(path) ? undefined : path
}

export function isTestPath(p: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(p)
}

export function isDomTestPath(p: string): boolean {
  return /\.dom\.(?:test|spec)\.ts$/.test(p)
}

/** Maps steering `think` intent per model family, trusting `/api/show` probe facts first. */
function thinkFor(
  model: string,
  intent: 'off' | 'on',
  probed?: { thinking?: boolean; thinkLevels?: boolean }
): OllamaRuntimeOverride['think'] {
  const id = model.toLowerCase()
  // gpt-oss cannot disable reasoning in Ollama: `low` matches `medium` accuracy at a seventh
  // of the tokens, and `medium` is its "on" level.
  if (probed?.thinkLevels || id.includes('gpt-oss')) return intent === 'off' ? 'low' : 'medium'
  if (probed?.thinking === true) return intent
  if (probed?.thinking === false) return undefined
  // Fallback when unprobed: boolean-think reasoning families; omit on non-thinking / *-coder models.
  if (/(qwen3|qwen4|gemma4|north-mini)/.test(id) && !id.includes('-coder')) return intent
  return undefined
}

/** Runtime defaults for one kind on the resolved model; Ollama brands only. */
function runtimeFor(
  { model, modelThinking, modelThinkLevels }: SteeringInput,
  kind: DelegateJobKind
): OllamaRuntimeOverride | undefined {
  if (!model.startsWith('ollama:')) return undefined
  const thinkIntent = kind === 'rework' || kind === 'review' ? 'on' : 'off'
  const think = thinkFor(model, thinkIntent, {
    thinking: modelThinking,
    thinkLevels: modelThinkLevels
  })
  // The context stays the user's own setting: a change makes Ollama reload the model.
  // Never set `num_gpu` (causes placement cliffs) or `temperature` (temp 0 triggers runaway
  // reasoning) — omitted by construction rather than filtered later.
  return {
    numPredict: NUM_PREDICT[kind],
    ...(think !== undefined && { think })
  }
}

/**
 * Deterministic kind fallback when the caller omits `jobKind`; exposed in `kleron_delegate_plan`
 * so a mis-inference is visible before spending tokens.
 */
function inferKind(input: SteeringInput, writable: boolean): DelegateJobKind {
  if (input.reworkOf) return 'rework'
  const hints = promptPathHints(input.prompt, input.projectPath)
  const preloaded = input.files ?? []
  if (writable) {
    // A new test file the prompt names, confirmed absent by the caller.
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

/** What the job preloads, with a rework's windows counted in place of the files they cut. */
function preloadSizes(
  input: SteeringInput,
  reworkFiles: readonly ReworkFile[]
): SteeringManifestEntry[] {
  const cut = new Set(reworkFiles.map((f) => f.path))
  const listed = (input.manifest ?? []).filter(
    (e) => !cut.has(projectRelativePath(e.path, input.projectPath) ?? e.path)
  )
  return [...listed, ...reworkFiles.map(({ path, bytes }) => ({ path, bytes }))]
}

function warningsFor(
  input: SteeringInput,
  kind: DelegateJobKind,
  needsShell: boolean,
  manifest: readonly SteeringManifestEntry[],
  warnings: SteeringWarning[]
): void {
  if (input.reworkOf && input.reworkBudgetSpent) {
    warnings.push('rework-budget-spent')
  }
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
    const targets = promptPathHints(input.prompt, input.projectPath).length
    if (targets > 6) warnings.push('sweep-over-file-cap')
  }
  if (kind === 'greenfield') {
    const hints = promptPathHints(input.prompt, input.projectPath)
    const needsMount = hints.some(isDomTestPath)
    const preloaded = new Set([...(input.files ?? []), ...manifest.map((m) => m.path)])
    if (
      needsMount &&
      input.mountTsExists === false &&
      ![...preloaded].some((p) => p.endsWith('mount.ts'))
    ) {
      warnings.push('mount-not-preloaded')
    }
  }
  // Rounds, not single-turn preload, dominate spend — budget the estimated round trips.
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

  const defaults = kindDefaults(input, kind, writable, needsShell)
  const steeringOn = input.steeringEnabled !== false
  const enforced = steeringOn && input.steeringMode !== 'warn'
  const applied: SteeringDefaults = enforced ? defaults : { toolless: false, clauses: [] }

  const toolless = applied.toolless || (!writable && !needsShell && input.noTools === true)
  const warnings: SteeringWarning[] = []
  warningsFor(input, kind, needsShell, preloadSizes(input, applied.reworkFiles ?? []), warnings)

  return {
    jobKind: kind,
    inferred: input.jobKind === undefined,
    ...applied,
    toolless,
    disallowBash: !(needsShell && input.allowBash) || toolless,
    writable,
    warnings,
    ...(steeringOn && !enforced && { recommended: defaults })
  }
}

/** What the kind adds to a job. Needs outrank it: a caller asking for writes or shell keeps its tools. */
function kindDefaults(
  input: SteeringInput,
  kind: DelegateJobKind,
  writable: boolean,
  needsShell: boolean
): SteeringDefaults {
  const newTest =
    writable &&
    input.targetExists === false &&
    input.mountTsExists === true &&
    promptPathHints(input.prompt, input.projectPath).some(isTestPath)
  const reworkFiles =
    kind === 'rework' || input.reworkOf !== undefined ? [...(input.reworkFiles ?? [])] : []
  const runtime = runtimeFor(input, kind)
  const closed = !writable && !needsShell && (kind === 'digest' || kind === 'review')
  // Nobody called it closed and nothing is preloaded, so it has to look things up itself.
  const mustLook = closed && !input.jobKind && !input.files?.length && !input.wikiDocs?.length
  return {
    toolless: closed && !mustLook,
    clauses: mustLook ? [] : CLAUSES[kind],
    ...(runtime && { runtime }),
    ...(newTest && { microSpec: 'kleron-tests' }),
    ...(reworkFiles.length > 0 && { reworkFiles })
  }
}

/**
 * Computed from perf + gates only (never job `success` alone). Writable jobs require a gate run
 * that passed; absent gates count as not-passed rather than silently passing.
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

// A delegate's system prompt and first message: the preload laid out inside its byte budget, then
// the prompt. Electron-free.
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST, governedShellSummary } from './commandPolicy'
import { DELEGATE_DEFAULTS, type PreloadDoc, type PreloadReport } from './runnerCore'
import { coreMarkerGrammarLines } from '../../adapters/http-agentic/tools/markerVerbTools'
import { KLERON_TEST_MICRO_SPEC } from './steering/testMicroSpec'

interface PreloadLayout {
  text: string
  truncated: string[]
  omitted: string[]
}

/**
 * Tokens of a fixed context window held back from the preload for the system prompt, tool catalog,
 * tool turns and the answer. 4096 leaves roughly 1,600 for the system prompt and tool catalog;
 * those figures are estimates, not measurements.
 */
const PRELOAD_RESERVE_TOKENS = 4096

/** Conservative bytes-per-token for code/markdown (real ratio ≈ 3.5–4), so we undershoot. */
const PRELOAD_BYTES_PER_TOKEN = 3

/**
 * Fixed headroom held back from a message's byte cap when sizing the preload,
 * covering `layoutPreload`'s wrapper lines, truncation marker, and omitted-doc
 * notice so preload + prompt stays within `maxBytes`.
 */
const PRELOAD_WRAPPER_MARGIN_BYTES = 1024

/**
 * The preload byte budget for a run. With a fixed context window (Ollama `num_ctx`), an
 * over-budget prompt is not rejected: Ollama silently drops its front, where the system prompt and
 * preload sit. So the budget shrinks to fit, and `layoutPreload` names what it dropped.
 */
export function preloadBudgetBytes(numCtx?: number): number {
  if (typeof numCtx !== 'number' || numCtx <= 0) return DELEGATE_DEFAULTS.maxPreloadBytes
  const fits = (numCtx - PRELOAD_RESERVE_TOKENS) * PRELOAD_BYTES_PER_TOKEN
  return Math.max(0, Math.min(DELEGATE_DEFAULTS.maxPreloadBytes, fits))
}

export function withSteeringClauses(
  base: string,
  clauses?: readonly string[],
  microSpec?: string
): string {
  const parts = [...(clauses ?? [])]
  if (microSpec === 'kleron-tests') parts.push(KLERON_TEST_MICRO_SPEC)
  if (parts.length === 0) return base
  return `${base} ${parts.join(' ')}`
}

/**
 * States file-write (`writable`) and shell (`allowBash`) limits up front so the model doesn't
 * burn rounds on refused tools; tool-less models (`useMarkers`) get the marker grammar.
 */
export function delegateSystemPrompt(
  allowBash: boolean,
  useMarkers = false,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  writable = false,
  steeringClauses?: readonly string[],
  microSpec?: string
): string {
  const files = writable
    ? 'You may read, create and edit files, but only inside the project directory — paths ' +
      'outside it are rejected. '
    : 'You are read-only. You may read files inside the project directory, but you cannot ' +
      "create or edit them — file writes are refused unless the caller passed needs: ['write']. "
  const closing = writable
    ? ' When the task asks for a file to be written, write it and then report what you did ' +
      'rather than pasting the whole file back.'
    : ' Report the answer in your reply. Do not try to write files.'
  const base =
    'You are a delegate sub-agent handling one bounded task for another agent. Use the ' +
    'tools to gather exactly what you need, then reply with a single concise, self-contained ' +
    'answer to the request. Do not ask clarifying questions — work with what is available. ' +
    files +
    (allowBash
      ? governedShellSummary(allowlist)
      : 'You cannot run shell commands — do not attempt it.') +
    closing
  const withClauses = withSteeringClauses(base, steeringClauses, microSpec)
  if (!useMarkers) return withClauses
  return [withClauses, '', ...coreMarkerGrammarLines({ bash: allowBash, writable })].join('\n')
}

/**
 * The system prompt for a `toolless` job: a plain completion over the text it
 * was handed (the Familiar brief's summary line).
 */
export const TOOLLESS_SYSTEM_PROMPT =
  'You are a delegate handling one bounded writing task for another agent. You have no ' +
  'tools: answer from the text in the request alone, as a single concise reply.'

/** System preamble for a delegate run: toolless completion or full tool-governed prompt. */
export function delegatePreamble(opts: {
  toolless: boolean
  allowBash: boolean
  useMarkers?: boolean
  allowlist: readonly string[]
  writable: boolean
  steeringClauses?: readonly string[]
  microSpec?: string
}): string {
  return opts.toolless
    ? withSteeringClauses(TOOLLESS_SYSTEM_PROMPT, opts.steeringClauses, opts.microSpec)
    : delegateSystemPrompt(
        opts.allowBash,
        opts.useMarkers ?? false,
        opts.allowlist,
        opts.writable,
        opts.steeringClauses,
        opts.microSpec
      )
}

/**
 * Formats preloaded docs into one leading block capped at `maxBytes`, naming any dropped docs
 * so the delegate can read them with its tools. Returns '' when empty; shared across runners.
 */
export function layoutPreload(docs: PreloadDoc[] | undefined, maxBytes: number): PreloadLayout {
  if (!docs || docs.length === 0) return { text: '', truncated: [], omitted: [] }
  const parts: string[] = []
  const dropped: string[] = []
  const truncated: string[] = []
  let budget = maxBytes
  for (const doc of docs) {
    const head = `--- ${doc.label} ---\n`
    const room = budget - head.length
    if (room <= 0) {
      dropped.push(doc.label)
      continue
    }
    if (doc.content.length > room) truncated.push(doc.label)
    const body =
      doc.content.length > room ? doc.content.slice(0, room) + '\n…(truncated)' : doc.content
    parts.push(head + body)
    budget -= head.length + body.length
  }
  const omitted =
    dropped.length > 0
      ? `(Not preloaded — over the context budget; read them with your tools if needed: ${dropped.join(', ')})\n\n`
      : ''
  return {
    truncated,
    omitted: dropped,
    text:
      parts.length === 0
        ? omitted
        : 'Reference material for the task below:\n\n' + parts.join('\n\n') + '\n\n' + omitted
  }
}

/**
 * Composes a delegate's user message from optional preloaded docs and the task prompt under one
 * total byte cap. The prompt is reserved first, plus a small margin for `layoutPreload`'s headers
 * and truncation notice, so a large preload never pushes the task past the transport's limit.
 */
export function composeDelegateMessage(
  docs: PreloadDoc[] | undefined,
  prompt: string,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): string {
  return composeDelegate(docs, prompt, maxBytes).message
}

/** `composeDelegateMessage`, plus a report of what the preload budget did to each doc. */
export function composeDelegate(
  docs: PreloadDoc[] | undefined,
  prompt: string,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): { message: string; preload?: PreloadReport } {
  if (!docs || docs.length === 0) return { message: prompt }
  const none: PreloadLayout = { text: '', truncated: [], omitted: docs.map((d) => d.label) }
  const promptBytes = Buffer.byteLength(prompt, 'utf8')
  const preloadBudget = Math.max(0, maxBytes - promptBytes - PRELOAD_WRAPPER_MARGIN_BYTES)
  let laid = layoutPreload(docs, preloadBudget)
  const overflow = Buffer.byteLength(laid.text, 'utf8') + promptBytes - maxBytes
  if (overflow > 0) {
    laid = preloadBudget > overflow ? layoutPreload(docs, preloadBudget - overflow) : none
    if (Buffer.byteLength(laid.text, 'utf8') + promptBytes > maxBytes) laid = none
  }
  return {
    message: laid.text + prompt,
    preload: {
      budgetBytes: preloadBudget,
      includedBytes: Buffer.byteLength(laid.text, 'utf8'),
      truncated: laid.truncated,
      omitted: laid.omitted
    }
  }
}

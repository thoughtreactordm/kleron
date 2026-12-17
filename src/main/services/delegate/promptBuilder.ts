// promptBuilder.ts — a delegate's system prompt and first message: the
// preload laid out inside its byte budget, then the prompt. Electron-free.
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST, governedShellSummary } from './commandPolicy'
import { DELEGATE_DEFAULTS, type PreloadDoc, type PreloadReport } from './runnerCore'

interface PreloadLayout {
  text: string
  truncated: string[]
  omitted: string[]
}
import { coreMarkerGrammarLines } from '../../adapters/http-agentic/tools/markerVerbTools'

/**
 * Tokens of a fixed context window held back from the preload for the system
 * prompt, tool catalog, a few tool turns and the answer itself. 4096 leaves
 * roughly 1,600 for the system prompt and tool catalog and the rest for tool
 * turns and the answer; those figures are estimates, not measurements.
 */
const PRELOAD_RESERVE_TOKENS = 4096

/** Conservative bytes-per-token for code/markdown (real ratio ≈ 3.5–4), so we undershoot. */
const PRELOAD_BYTES_PER_TOKEN = 3

/**
 * Fixed headroom held back from a message's byte cap when sizing the preload,
 * covering `formatPreload`'s wrapper lines, truncation marker, and omitted-doc
 * notice so preload + prompt stays within `maxBytes`.
 */
const PRELOAD_WRAPPER_MARGIN_BYTES = 1024

/**
 * The preload byte budget for a run. With a fixed context window (Ollama
 * `num_ctx`) an over-budget prompt isn't rejected — Ollama silently drops its
 * FRONT, which is exactly where the system prompt and preload sit. So the budget
 * shrinks to what fits; `formatPreload` then truncates and names what it dropped.
 */
export function preloadBudgetBytes(numCtx?: number): number {
  if (typeof numCtx !== 'number' || numCtx <= 0) return DELEGATE_DEFAULTS.maxPreloadBytes
  const fits = (numCtx - PRELOAD_RESERVE_TOKENS) * PRELOAD_BYTES_PER_TOKEN
  return Math.max(0, Math.min(DELEGATE_DEFAULTS.maxPreloadBytes, fits))
}

/**
 * The delegate's system prompt. File writes ride `writable` (off unless the call
 * passed `needs: ['write']`); shell access rides `allowBash` (off by default).
 * The prompt says so explicitly rather than letting the model burn iterations on
 * a refused tool. Tool-less models (`useMarkers`) are also taught the core marker
 * grammar — the only way they can act — with the write verbs omitted when read-only.
 */
/** Append steering clauses (the engine's per-kind rules) to a system prompt. */
export function withSteeringClauses(base: string, clauses?: readonly string[]): string {
  if (!clauses || clauses.length === 0) return base
  return `${base} ${clauses.join(' ')}`
}

export function delegateSystemPrompt(
  allowBash: boolean,
  useMarkers = false,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  writable = false,
  steeringClauses?: readonly string[]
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
  const withClauses = withSteeringClauses(base, steeringClauses)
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

/**
 * Format preloaded docs into one leading context block, capped at
 * `maxPreloadBytes` total (later docs are dropped / truncated once the budget is
 * spent). Dropped docs are named so the delegate can read them with its tools
 * instead of silently working without them. Returns '' when there is nothing to
 * preload. Pure — shared by both runners.
 */
export function formatPreload(
  docs: PreloadDoc[] | undefined,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): string {
  return layoutPreload(docs, maxBytes).text
}

/** `formatPreload`'s text, plus which docs were cut short or left out. */
function layoutPreload(docs: PreloadDoc[] | undefined, maxBytes: number): PreloadLayout {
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
 * Compose a delegate's user message from optional preloaded docs and the task
 * prompt under a single total byte cap. The prompt is reserved first (plus a
 * small fixed margin for `formatPreload`'s headers and truncation notice) so a
 * large preload never pushes the task itself past the transport's limit.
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

/**
 * Kleron marker-fallback grammar — typed SPEC ONLY in this phase.
 *
 * For models without tool-use (small local/Ollama models), parity directives
 * are emitted as inline text markers instead of MCP tool calls:
 *
 *   ⟦KLERON:ask_user {"questions":[{"question":"…","options":[{"label":"…"}]}]}⟧
 *
 * Rules:
 * - A directive occupies its own line, outside fenced code blocks.
 * - The payload is ONE-LINE JSON matching the corresponding `kleron_*` MCP
 *   tool input schema — the MCP schemas are the single source of truth.
 * - ASCII aliases `[[KLERON:` / `]]` are accepted for models that mangle the
 *   bracket glyphs.
 * - Responses flow back by injecting a synthetic user message of the form
 *   `⟦KLERON:result {"verb":"ask_user","payload":{…}}⟧` as the next turn
 *   (possible because the Ollama chat loop is in-process). Build it with
 *   `formatMarkerResult()`.
 *
 * The streaming scanner that parses these directives lives in
 * `src/main/adapters/markerFallbackParser.ts`.
 */

/**
 * Marker verbs. Two families:
 *   • interaction / PM verbs — mirror the curated `kleron_*` MCP tools, so a
 *     tool-less model can still drive the rich-UI surfaces; and
 *   • core-tool verbs (`read_file`…`bash`) — mirror `tools/coreTools.ts`, so a
 *     tool-less model can actually read/write/run, not just talk.
 */
export type MarkerVerb =
  | 'ask_user'
  | 'propose_plan'
  | 'task_create'
  | 'task_update'
  | 'progress'
  | 'read_file'
  | 'write_file'
  | 'edit_file'
  | 'list_dir'
  | 'bash'

export interface MarkerGrammarSpec {
  /** Directive opener. ASCII alias: `[[KLERON:`. */
  open: '⟦KLERON:'
  /** Directive closer. ASCII alias: `]]`. */
  close: '⟧'
  verbs: readonly MarkerVerb[]
}

/**
 * Per-verb payloads. The interaction/PM verbs mirror the `kleron_*` MCP tool
 * input schemas; the core-tool verbs mirror `tools/coreTools.ts` `parameters`.
 * Those schemas are the single source of truth — keep these in lockstep.
 */
export interface MarkerPayloadMap {
  ask_user: {
    questions: {
      question: string
      header?: string
      multiSelect?: boolean
      options: { label: string; description?: string }[]
    }[]
  }
  propose_plan: { plan: string }
  task_create: { subject: string; activeForm?: string }
  task_update: {
    taskId: string
    status?: 'pending' | 'in_progress' | 'completed'
    subject?: string
    activeForm?: string
  }
  progress: { message: string }
  // Core-tool verbs — payloads mirror `tools/coreTools.ts`.
  read_file: { path: string }
  write_file: { path: string; content: string }
  edit_file: { path: string; old_string: string; new_string: string; replace_all?: boolean }
  list_dir: { path?: string }
  bash: { command: string; timeout_ms?: number }
}

export interface MarkerDirective<V extends MarkerVerb = MarkerVerb> {
  verb: V
  payload: MarkerPayloadMap[V]
  /** The raw directive text as it appeared in the stream. */
  raw: string
  /** Char span in the cleaned stream — for stripping from displayed text. */
  start: number
  end: number
}

/** Carry-over state for a streaming scan (markers can split across chunks). */
export interface MarkerScanState {
  inFence: boolean
  carry: string
}

export interface MarkerScanResult {
  directives: MarkerDirective[]
  /** Chunk text with directives stripped — what the chat should display. */
  cleanedText: string
  state: MarkerScanState
}

export const KLERON_MARKER_GRAMMAR: MarkerGrammarSpec = {
  open: '⟦KLERON:',
  close: '⟧',
  verbs: [
    'ask_user',
    'propose_plan',
    'task_create',
    'task_update',
    'progress',
    'read_file',
    'write_file',
    'edit_file',
    'list_dir',
    'bash'
  ]
}

/** ASCII aliases for models that mangle the bracket glyphs. */
export const KLERON_MARKER_ALIAS = { open: '[[KLERON:', close: ']]' } as const

/** Set membership check that also narrows an arbitrary string to `MarkerVerb`. */
export function isMarkerVerb(value: string): value is MarkerVerb {
  return (KLERON_MARKER_GRAMMAR.verbs as readonly string[]).includes(value)
}

/**
 * Envelope for a directive's result, fed back to the model as the next turn's
 * synthetic user message. `verb` echoes the directive it answers.
 */
export interface MarkerResultEnvelope<V extends MarkerVerb = MarkerVerb> {
  verb: V
  payload: unknown
}

/**
 * Render the synthetic `⟦KLERON:result {"verb":…,"payload":…}⟧` user message
 * that carries a directive's result back into the in-process loop. Always emits
 * the canonical glyph form (the model reads it, we control it).
 */
export function formatMarkerResult(verb: MarkerVerb, payload: unknown): string {
  const envelope: MarkerResultEnvelope = { verb, payload }
  return `${KLERON_MARKER_GRAMMAR.open}result ${JSON.stringify(envelope)}${KLERON_MARKER_GRAMMAR.close}`
}

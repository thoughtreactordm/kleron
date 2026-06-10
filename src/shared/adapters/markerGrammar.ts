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
 *   (possible because the Ollama chat loop is in-process).
 *
 * The streaming scanner (`src/main/adapters/markerFallbackParser.ts`) ships
 * with the Ollama adapter phase; only its contract is typed here.
 */

export type MarkerVerb = 'ask_user' | 'propose_plan' | 'task_create' | 'task_update' | 'progress'

export interface MarkerGrammarSpec {
  /** Directive opener. ASCII alias: `[[KLERON:`. */
  open: '⟦KLERON:'
  /** Directive closer. ASCII alias: `]]`. */
  close: '⟧'
  verbs: readonly MarkerVerb[]
}

/** Per-verb payloads — mirror the kleron_* MCP tool input schemas. */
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
  verbs: ['ask_user', 'propose_plan', 'task_create', 'task_update', 'progress']
}

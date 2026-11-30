// familiar/directiveQuestions.ts — Jev's filing question (spec-familiar-sidekick
// §4.4 step 4), the state it is asked against, and the mapping from its answer
// to a directive. Built like delegate/router/profileQuestions.ts. The engine
// gets `decide` as a dep, so this stays Electron-free.

import type {
  DecisionAnswer,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult
} from '../../shared/decision/types'
import { DECISION_MAX_CHOICE_OPTIONS } from '../../shared/decision/types'
import { FILING_CONFIDENCE_MIN, type Directive } from '../../shared/familiar/types'
import {
  DECISION_STATE_TOKEN_BUDGET,
  estimateTokens,
  truncateState
} from '../services/decision/state'
import { DecisionError, DecisionUnavailableError } from '../services/decision/types'

/** The default's criterion when it has no purpose of its own. */
const DEFAULT_CRITERION = 'General requests that fit none of the other options'

/**
 * One `choice` question over the candidates, each keyed by its name (made
 * unique) with its purpose as the criterion. `keys` maps a key back to its id.
 */
export function directiveQuestion(candidates: Directive[]): {
  questions: Record<string, DecisionQuestion>
  keys: Map<string, string>
} {
  const keys = new Map<string, string>()
  const criteria: Record<string, string> = {}
  for (const d of candidates.slice(0, DECISION_MAX_CHOICE_OPTIONS)) {
    const base = d.name.trim() || d.id
    let key = base
    for (let n = 2; keys.has(key); n++) key = `${base} (${n})`
    keys.set(key, d.id)
    criteria[key] = d.purpose.trim() || (d.isDefault ? DEFAULT_CRITERION : base)
  }
  return {
    questions: {
      directive: {
        type: 'choice',
        instructions:
          'An owner asked their assistant for the request below. Which of its directives ' +
          'should take it?',
        criteria
      }
    },
    keys
  }
}

/**
 * The state Jev judges: the request text (truncated to fit) plus its pins'
 * titles and types, never their contents (the router's privacy rule).
 */
export function filingState(
  text: string,
  pins: Array<{ type: string; title: string }> = []
): string {
  const tail = pins.length
    ? `\n\nPinned to it (titles and types only):\n${pins.map((p) => `- ${p.type}: ${p.title}`).join('\n')}`
    : ''
  const head = 'The request:\n\n'
  const room = DECISION_STATE_TOKEN_BUDGET - estimateTokens(head + tail)
  return head + truncateState(text, Math.max(room, 0)) + tail
}

/** The picked directive and Jev's confidence; null on a missing or unknown answer. */
export function directiveFromAnswers(
  answers: Record<string, DecisionAnswer>,
  keys: Map<string, string>
): { directiveId: string; confidence: number } | null {
  const a = answers.directive
  if (a?.type !== 'choice') return null
  const directiveId = keys.get(a.choice)
  return directiveId ? { directiveId, confidence: a.confidence } : null
}

export type JevFiling =
  | { directiveId: string; confidence: number; transport: string }
  | { reason: string; confidence?: number; transport?: string }

/**
 * Ask Jev which candidate takes the request. It never throws but on abort:
 * an unavailable Jev, a failure or a pick under FILING_CONFIDENCE_MIN comes
 * back as a reason, and the caller files to the default.
 */
export async function fileByJev(
  decide: (req: DecisionRequest) => Promise<DecisionResult>,
  input: {
    text: string
    pins?: Array<{ type: string; title: string }>
    candidates: Directive[]
    timeoutMs: number
    signal?: AbortSignal
  }
): Promise<JevFiling> {
  const { questions, keys } = directiveQuestion(input.candidates)
  try {
    const result = await decide({
      state: filingState(input.text, input.pins),
      questions,
      timeoutMs: input.timeoutMs,
      ...(input.signal && { signal: input.signal })
    })
    const picked = directiveFromAnswers(result.answers, keys)
    if (!picked) return { reason: "Jev's answer named no directive", transport: result.transport }
    if (picked.confidence < FILING_CONFIDENCE_MIN) {
      return {
        reason: `Jev wasn't sure (${picked.confidence.toFixed(2)})`,
        confidence: picked.confidence,
        transport: result.transport
      }
    }
    return { ...picked, transport: result.transport }
  } catch (err) {
    // surfaced: returned to the caller as the `reason` the filing was declined
    if (err instanceof DecisionUnavailableError) return { reason: 'Jev is unavailable' }
    if (err instanceof DecisionError) {
      return { reason: err.code === 'aborted' ? 'Jev took too long' : `Jev failed (${err.code})` }
    }
    return { reason: `Jev failed: ${err instanceof Error ? err.message : String(err)}` }
  }
}

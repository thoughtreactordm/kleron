// familiar/squad/squadRouteJev.ts — asking Jev which Familiar takes a card or a
// message (spec-familiar-squad R9, U29). One `choice` over the candidates,
// each option a Familiar's outcome line, with your past routing answers as
// few-shot examples. `SquadRouting.ts` decides what to do with the answer:
// claim above the confidence threshold, else ask you. Electron-free.

import type {
  DecisionAnswer,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult
} from '../../../shared/decision/types'
import { DECISION_MAX_CHOICE_OPTIONS } from '../../../shared/decision/types'
import type { CardRoute, Familiar, FamiliarId } from '../../../shared/familiar/squad'
import {
  DECISION_STATE_TOKEN_BUDGET,
  estimateTokens,
  truncateState
} from '../../services/decision/state'
import { DecisionError, DecisionUnavailableError } from '../../services/decision/types'
import type { RoutingCard } from './SquadRouting'

/** One `choice` over the candidates, keyed by name (made unique), each criterion its outcome line. */
export function routeQuestion(
  candidates: Familiar[],
  subject: 'card' | 'message' = 'card'
): {
  questions: Record<string, DecisionQuestion>
  keys: Map<string, FamiliarId>
} {
  const keys = new Map<string, FamiliarId>()
  const criteria: Record<string, string> = {}
  for (const f of candidates.slice(0, DECISION_MAX_CHOICE_OPTIONS)) {
    const base = f.name.trim() || f.id
    let key = base
    for (let n = 2; keys.has(key); n++) key = `${base} (${n})`
    keys.set(key, f.id)
    criteria[key] = f.outcome.trim() || base
  }
  return {
    questions: {
      familiar: {
        type: 'choice',
        instructions:
          subject === 'card'
            ? 'A developer put the card below on their board for their agents. Each option is ' +
              'one agent and the outcome it owns. Which agent should work the card?'
            : 'A developer sent the message below to their agents. Each option is one agent ' +
              'and the outcome it owns. Which agent should answer it?',
        criteria
      }
    },
    keys
  }
}

/** How many of your routing answers Jev sees as examples (U29): newest first. */
export const ROUTING_EXAMPLES = 10

/**
 * Minimum per-attempt timeout for Squad Familiar routing (WS52-4): Jev's slow
 * mode runs 5–18 s, so the 1500 ms interactive default would spuriously time out
 * and raise manual `route` asks.
 */
export const SQUAD_ROUTE_MIN_TIMEOUT_MS = 15_000

/** A card's title, workstream and labels on one line, as Jev reads them. */
function cardLine(c: { title: string; workstream?: string; labels?: string[] }): string {
  return [
    `Title: ${c.title}`,
    c.workstream ? `Workstream: ${c.workstream}` : null,
    c.labels?.length ? `Labels: ${c.labels.join(', ')}` : null
  ]
    .filter(Boolean)
    .join(' | ')
}

/**
 * The card as Jev reads it: your past routing answers as few-shot examples
 * (U29), each mapped to the option you picked, then the card's title,
 * workstream and labels, then its body cut to fit.
 */
export function routeState(
  card: RoutingCard,
  examples: { title: string; workstream?: string; labels?: string[]; pick: string }[] = []
): string {
  const head = [
    `Title: ${card.title}`,
    card.ref || card.workstream ? `Workstream: ${card.ref ?? card.workstream}` : null,
    card.labels.length ? `Labels: ${card.labels.join(', ')}` : null
  ]
    .filter(Boolean)
    .join('\n')
  const memory = examples.length
    ? 'Cards the developer routed themselves, newest first. Route a similar card the same way.\n\n' +
      examples.map((e) => `- ${cardLine(e)} -> ${e.pick}`).join('\n') +
      '\n\nThe card to route:\n\n'
    : ''
  const lead = `${memory}${head}\n\nBody:\n\n`
  const room = DECISION_STATE_TOKEN_BUDGET - estimateTokens(lead)
  return lead + truncateState(card.body || '(empty)', Math.max(room, 0))
}

/** Every candidate, best first, with Jev's probability where it gave one. */
export function rankFromAnswers(
  answers: Record<string, DecisionAnswer>,
  keys: Map<string, FamiliarId>
): { ranked: FamiliarId[]; confidence: number } | null {
  const a = answers.familiar
  if (a?.type !== 'choice') return null
  const top = keys.get(a.choice)
  if (!top) return null
  const p = a.probabilities ?? {}
  const rest = [...keys.entries()]
    .filter(([, id]) => id !== top)
    .sort(([ka], [kb]) => (p[kb] ?? 0) - (p[ka] ?? 0))
    .map(([, id]) => id)
  return { ranked: [top, ...rest], confidence: a.confidence }
}

export type JevRoute =
  | { ranked: FamiliarId[]; confidence: number }
  | { error: string; confidence?: number; ranked?: FamiliarId[] }

/**
 * Ask Jev. A card comes with your past routing answers (`answered`, newest
 * first); those to a Familiar that isn't a candidate now are left out. Never
 * throws: an unavailable Jev or a failure comes back as `error`.
 */
export async function routeByJev(
  decide: (req: DecisionRequest) => Promise<DecisionResult>,
  subject: RoutingCard | { message: string },
  candidates: Familiar[],
  answered: CardRoute[] = [],
  opts?: { timeoutMs?: number }
): Promise<JevRoute> {
  const isMessage = 'message' in subject
  const { questions, keys } = routeQuestion(candidates, isMessage ? 'message' : 'card')
  const keyOf = new Map([...keys].map(([key, id]) => [id, key]))
  const examples = answered.flatMap((r) => {
    const pick = r.familiar && keyOf.get(r.familiar)
    return pick ? [{ title: r.title, workstream: r.workstream, labels: r.labels, pick }] : []
  })
  const state = isMessage
    ? truncateState(subject.message, DECISION_STATE_TOKEN_BUDGET)
    : routeState(subject, examples)
  const timeoutMs = Math.max(opts?.timeoutMs ?? 0, SQUAD_ROUTE_MIN_TIMEOUT_MS)
  try {
    const result = await decide({ state, questions, timeoutMs })
    return rankFromAnswers(result.answers, keys) ?? { error: "Jev's answer named no Familiar" }
  } catch (err) {
    // surfaced: returned to the caller as the JevRoute `error`
    if (err instanceof DecisionUnavailableError) return { error: 'Jev is unavailable' }
    if (err instanceof DecisionError) {
      return { error: err.code === 'aborted' ? 'Jev took too long' : `Jev failed (${err.code})` }
    }
    return { error: `Jev failed: ${err instanceof Error ? err.message : String(err)}` }
  }
}

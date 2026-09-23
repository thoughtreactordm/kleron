// transports/native.ts — the TypeSafe-native `/v1/systemone` wire shape, shared
// by TypeSafe direct and OpenRouter's `/api/alpha/decisions` (WS23-1 findings):
//   score input → `criteria: [desc, …]`; score answer → `{ score, confidence,
//   probabilities }`; yes/no answer → `{ noul: p }`; usage → snake_case.

import type { DecisionAnswer, DecisionQuestion } from '../../../../shared/decision/types'

/** Jev list price: $0.042 per million input tokens; output is free. */
export const JEV_INPUT_USD_PER_TOKEN = 0.042 / 1_000_000

export function serializeNativeQuestions(
  questions: Record<string, DecisionQuestion>
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [id, q] of Object.entries(questions)) {
    if (q.type === 'score') {
      out[id] = { type: 'score', instructions: q.instructions, criteria: q.levels }
    } else if (q.type === 'choice') {
      out[id] = { type: 'choice', instructions: q.instructions, criteria: q.criteria }
    } else {
      out[id] = {
        type: 'noul',
        instructions: q.instructions,
        ...(q.criteria ? { criteria: q.criteria } : {})
      }
    }
  }
  return out
}

/**
 * Map native answers onto DecisionAnswer, keyed by the question asked. This is
 * a shape mapping only — the service's validator rejects anything malformed,
 * so missing/odd fields pass through for it to catch.
 */
export function normalizeNativeAnswers(
  questions: Record<string, DecisionQuestion>,
  raw: unknown
): Record<string, DecisionAnswer> {
  const answers = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: Record<string, DecisionAnswer> = {}
  for (const [id, q] of Object.entries(questions)) {
    const a = answers[id]
    if (!a || typeof a !== 'object') continue
    const r = a as Record<string, unknown>
    const probabilities = r.probabilities as Record<string, number> | undefined
    if (q.type === 'choice') {
      out[id] = {
        type: 'choice',
        choice: r.choice as string,
        confidence: (r.confidence as number | undefined) ?? maxProbability(probabilities),
        ...(probabilities !== undefined ? { probabilities } : {})
      }
    } else if (q.type === 'score') {
      const score = r.score as number
      out[id] = {
        type: 'score',
        score,
        level: Math.round(score),
        ...(probabilities !== undefined ? { probabilities } : {}),
        ...(r.confidence !== undefined ? { confidence: r.confidence as number } : {})
      }
    } else {
      out[id] = { type: 'noul', probability: (r.noul ?? r.probability) as number }
    }
  }
  return out
}

export function nativeUsage(
  raw: unknown
): { inputTokens: number; outputTokens: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as Record<string, unknown>
  if (typeof u.input_tokens !== 'number') return undefined
  return {
    inputTokens: u.input_tokens,
    outputTokens: typeof u.output_tokens === 'number' ? u.output_tokens : 0
  }
}

function maxProbability(probabilities: Record<string, number> | undefined): number {
  const values = Object.values(probabilities ?? {}).filter((p) => typeof p === 'number')
  return values.length > 0 ? Math.max(...values) : Number.NaN
}

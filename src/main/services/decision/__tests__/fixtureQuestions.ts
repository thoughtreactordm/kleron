import { vi } from 'vitest'
import type { DecisionQuestion } from '../../../../shared/decision/types'

/**
 * Rebuild the WS23-1 probe's wire questions as DecisionQuestions (score
 * `criteria: [...]` → `levels`, Vercel `boolean` → `noul`) so a transport's
 * serialization must round-trip to the fixture exactly.
 */
export function questionsFromWire(
  wire: Record<string, Record<string, unknown>>
): Record<string, DecisionQuestion> {
  return Object.fromEntries(
    Object.entries(wire).map(([id, q]) => [
      id,
      q.type === 'score'
        ? { type: 'score', instructions: q.instructions as string, levels: q.criteria as string[] }
        : q.type === 'boolean'
          ? ({ ...q, type: 'noul' } as unknown as DecisionQuestion)
          : (q as unknown as DecisionQuestion)
    ])
  )
}

export function fetchReturning(status: number, body: unknown): ReturnType<typeof vi.fn> {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

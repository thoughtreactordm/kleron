// decision/validate.ts — pre-flight question guards and answer validation.
// A bad question is a programming error (throws RangeError before any network
// call). A bad answer is the model's/transport's fault → DecisionError
// ('invalid-answer'); we never guess or repair beyond float-epsilon clamping.

import {
  DECISION_MAX_CHOICE_OPTIONS,
  DECISION_MAX_SCORE_LEVELS,
  DECISION_MIN_SCORE_LEVELS,
  type DecisionAnswer,
  type DecisionQuestion,
  type DecisionTransportId
} from '../../../shared/decision/types'
import { DecisionError } from './types'

/** Float slack for probabilities/scores that land a hair outside their range. */
const EPSILON = 1e-6

export function assertValidQuestions(questions: Record<string, DecisionQuestion>): void {
  const ids = Object.keys(questions)
  if (ids.length === 0) throw new RangeError('DecisionRequest has no questions')
  for (const id of ids) {
    const q = questions[id]
    if (!q.instructions?.trim()) throw new RangeError(`Question "${id}" has no instructions`)
    if (q.type === 'choice') {
      const n = Object.keys(q.criteria).length
      if (n < 1 || n > DECISION_MAX_CHOICE_OPTIONS) {
        throw new RangeError(
          `Choice question "${id}" has ${n} options (allowed 1–${DECISION_MAX_CHOICE_OPTIONS})`
        )
      }
    } else if (q.type === 'score') {
      const n = q.levels.length
      if (n < DECISION_MIN_SCORE_LEVELS || n > DECISION_MAX_SCORE_LEVELS) {
        throw new RangeError(
          `Score question "${id}" has ${n} levels (allowed ${DECISION_MIN_SCORE_LEVELS}–${DECISION_MAX_SCORE_LEVELS})`
        )
      }
    }
  }
}

/**
 * Check every question has a well-formed answer of the right type and return
 * clean copies (unknown fields and extra answer keys dropped).
 */
export function validateAnswers(
  questions: Record<string, DecisionQuestion>,
  answers: Record<string, unknown>,
  transport?: DecisionTransportId
): Record<string, DecisionAnswer> {
  const out: Record<string, DecisionAnswer> = {}
  for (const [id, question] of Object.entries(questions)) {
    const fail = (why: string): never => {
      throw new DecisionError('invalid-answer', `Answer "${id}": ${why}`, { transport })
    }
    const raw = answers?.[id]
    if (!raw || typeof raw !== 'object') fail('missing')
    const a = raw as Record<string, unknown>
    if (a.type !== question.type) fail(`expected type ${question.type}, got ${String(a.type)}`)

    if (question.type === 'choice') {
      const keys = Object.keys(question.criteria)
      if (typeof a.choice !== 'string' || !keys.includes(a.choice)) {
        fail(`choice ${JSON.stringify(a.choice)} is not an offered option`)
      }
      const confidence = unit(a.confidence) ?? fail('confidence must be a number in [0,1]')
      const probabilities = probabilityMap(a.probabilities, keys, fail)
      out[id] = {
        type: 'choice',
        choice: a.choice as string,
        confidence,
        ...(probabilities ? { probabilities } : {})
      }
    } else if (question.type === 'score') {
      const max = question.levels.length - 1
      const score =
        inRange(a.score, 0, max) ?? fail(`score must be a number in [0,${max}], got ${a.score}`)
      if (
        typeof a.level !== 'number' ||
        !Number.isInteger(a.level) ||
        a.level < 0 ||
        a.level > max
      ) {
        fail(`level must be an integer in [0,${max}]`)
      }
      let confidence: number | undefined
      if (a.confidence !== undefined) {
        confidence = unit(a.confidence) ?? fail('confidence must be a number in [0,1]')
      }
      const levelKeys = question.levels.map((_, i) => String(i))
      const probabilities = probabilityMap(a.probabilities, levelKeys, fail)
      out[id] = {
        type: 'score',
        score,
        level: a.level as number,
        ...(probabilities ? { probabilities } : {}),
        ...(confidence !== undefined ? { confidence } : {})
      }
    } else {
      const probability = unit(a.probability) ?? fail('probability must be a number in [0,1]')
      out[id] = { type: 'noul', probability }
    }
  }
  return out
}

function inRange(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  if (value < min - EPSILON || value > max + EPSILON) return undefined
  return Math.min(max, Math.max(min, value))
}

function unit(value: unknown): number | undefined {
  return inRange(value, 0, 1)
}

function probabilityMap(
  value: unknown,
  allowedKeys: string[],
  fail: (why: string) => never
): Record<string, number> | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object') fail('probabilities must be an object')
  const out: Record<string, number> = {}
  for (const [key, p] of Object.entries(value as Record<string, unknown>)) {
    if (!allowedKeys.includes(key)) fail(`probabilities has unknown key ${JSON.stringify(key)}`)
    out[key] = unit(p) ?? fail(`probability for ${JSON.stringify(key)} must be in [0,1]`)
  }
  return out
}

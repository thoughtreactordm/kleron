import { describe, expect, it } from 'vitest'
import type { DecisionQuestion } from '../../../../shared/decision/types'
import { DecisionError } from '../types'
import { validateAnswers } from '../validate'

const choice: DecisionQuestion = {
  type: 'choice',
  instructions: 'Kind?',
  criteria: { a: 'A', b: 'B' }
}
const score: DecisionQuestion = {
  type: 'score',
  instructions: 'How hard?',
  levels: ['easy', 'medium', 'hard']
}
const noul: DecisionQuestion = { type: 'noul', instructions: 'Writes files.' }

function invalid(
  questions: Record<string, DecisionQuestion>,
  answers: Record<string, unknown>
): void {
  let caught: unknown
  try {
    validateAnswers(questions, answers, 'typesafe')
  } catch (err) {
    caught = err
  }
  expect(caught).toBeInstanceOf(DecisionError)
  expect((caught as DecisionError).code).toBe('invalid-answer')
  expect((caught as DecisionError).transport).toBe('typesafe')
}

describe('validateAnswers — choice', () => {
  it('accepts an offered option and strips unknown fields', () => {
    const out = validateAnswers(
      { q: choice },
      {
        q: { type: 'choice', choice: 'b', confidence: 0.8, probabilities: { a: 0.2, b: 0.8 }, x: 1 }
      }
    )
    expect(out.q).toEqual({
      type: 'choice',
      choice: 'b',
      confidence: 0.8,
      probabilities: { a: 0.2, b: 0.8 }
    })
  })

  it('rejects an option that was not offered', () => {
    invalid({ q: choice }, { q: { type: 'choice', choice: 'c', confidence: 1 } })
  })

  it('rejects missing / out-of-range confidence', () => {
    invalid({ q: choice }, { q: { type: 'choice', choice: 'a' } })
    invalid({ q: choice }, { q: { type: 'choice', choice: 'a', confidence: 1.5 } })
    invalid({ q: choice }, { q: { type: 'choice', choice: 'a', confidence: Number.NaN } })
  })

  it('rejects probabilities for unknown options or out of range', () => {
    invalid(
      { q: choice },
      { q: { type: 'choice', choice: 'a', confidence: 1, probabilities: { z: 1 } } }
    )
    invalid(
      { q: choice },
      { q: { type: 'choice', choice: 'a', confidence: 1, probabilities: { a: -0.2 } } }
    )
  })
})

describe('validateAnswers — score', () => {
  it('accepts a fractional score within the level range', () => {
    const out = validateAnswers(
      { q: score },
      {
        q: {
          type: 'score',
          score: 1.4,
          level: 1,
          confidence: 0.9,
          probabilities: { '0': 0.1, '1': 0.9 }
        }
      }
    )
    expect(out.q).toEqual({
      type: 'score',
      score: 1.4,
      level: 1,
      confidence: 0.9,
      probabilities: { '0': 0.1, '1': 0.9 }
    })
  })

  it('clamps float noise at the range edge', () => {
    const out = validateAnswers({ q: score }, { q: { type: 'score', score: 2.0000001, level: 2 } })
    expect(out.q).toMatchObject({ score: 2, level: 2 })
  })

  it('rejects a score or level outside the levels', () => {
    invalid({ q: score }, { q: { type: 'score', score: 3, level: 3 } })
    invalid({ q: score }, { q: { type: 'score', score: -1, level: 0 } })
    invalid({ q: score }, { q: { type: 'score', score: 1, level: 1.5 } })
    invalid({ q: score }, { q: { type: 'score', score: 1 } })
  })

  it('rejects probabilities for levels that do not exist', () => {
    invalid({ q: score }, { q: { type: 'score', score: 1, level: 1, probabilities: { '3': 0.5 } } })
  })
})

describe('validateAnswers — noul', () => {
  it('accepts a probability in [0,1]', () => {
    expect(validateAnswers({ q: noul }, { q: { type: 'noul', probability: 0.03 } }).q).toEqual({
      type: 'noul',
      probability: 0.03
    })
  })

  it('rejects a missing or out-of-range probability', () => {
    invalid({ q: noul }, { q: { type: 'noul' } })
    invalid({ q: noul }, { q: { type: 'noul', probability: 2 } })
    invalid({ q: noul }, { q: { type: 'noul', probability: '0.5' } })
  })
})

describe('validateAnswers — shape', () => {
  it('rejects a missing answer', () => {
    invalid({ q: noul, r: noul }, { q: { type: 'noul', probability: 0.5 } })
  })

  it('rejects an answer of the wrong type', () => {
    invalid({ q: noul }, { q: { type: 'choice', choice: 'a', confidence: 1 } })
  })

  it('drops answers to questions that were not asked', () => {
    const out = validateAnswers(
      { q: noul },
      { q: { type: 'noul', probability: 0.5 }, extra: { type: 'noul', probability: 1 } }
    )
    expect(Object.keys(out)).toEqual(['q'])
  })
})

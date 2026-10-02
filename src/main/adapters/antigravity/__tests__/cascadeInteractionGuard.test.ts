// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  checkWaitingStep,
  isInputNotRegisteredError,
  stableStringify
} from '../cascadeInteractionGuard'
import type { CascadeStep } from '../AntigravityCascadeClient'

const ask = { permission: { resource: { action: 'run', target: 'npm test' } } }
const waiting = (interaction: unknown = ask, generation?: number): CascadeStep =>
  ({
    type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
    status: 'CORTEX_STEP_STATUS_WAITING',
    requestedInteraction: interaction,
    ...(generation === undefined ? {} : { metadata: { stepGenerationVersion: generation } })
  }) as CascadeStep
const withStatus = (status: string): CascadeStep => ({ ...waiting(), status }) as CascadeStep

describe('checkWaitingStep (steps read from stepIndex)', () => {
  it('is current when the step still waits on the same request', () => {
    expect(checkWaitingStep({ steps: [waiting()], stepIndex: 5, original: waiting() })).toEqual({
      kind: 'current'
    })
  })

  it('compares requests regardless of key order', () => {
    const reordered = { permission: { resource: { target: 'npm test', action: 'run' } } }
    expect(
      checkWaitingStep({ steps: [waiting(reordered)], stepIndex: 5, original: waiting() })
    ).toEqual({ kind: 'current' })
  })

  it('ignores the generation version when either side lacks it (the live case)', () => {
    expect(
      checkWaitingStep({ steps: [waiting(ask, 3)], stepIndex: 5, original: waiting() })
    ).toEqual({ kind: 'current' })
  })

  it('is stale when the step still waits but was regenerated', () => {
    expect(
      checkWaitingStep({ steps: [waiting(ask, 4)], stepIndex: 5, original: waiting(ask, 3) })
    ).toEqual({ kind: 'stale', reason: 'step regenerated' })
  })

  it('is stale, not moved, when the step still waits on a different request even if a later step asks the original', () => {
    // Moving the answer here would leave the changed question at this index
    // marked answered and never shown to the user.
    const other = { permission: { resource: { action: 'run', target: 'rm -rf build' } } }
    expect(
      checkWaitingStep({ steps: [waiting(other), waiting()], stepIndex: 5, original: waiting() })
    ).toEqual({ kind: 'stale', reason: 'interaction changed' })
  })

  it('moves to a later retry once the step has stopped waiting', () => {
    expect(
      checkWaitingStep({
        steps: [
          withStatus('CORTEX_STEP_STATUS_ERROR'),
          withStatus('CORTEX_STEP_STATUS_DONE'),
          waiting()
        ],
        stepIndex: 5,
        original: waiting()
      })
    ).toEqual({ kind: 'moved', stepIndex: 7 })
  })

  it('is stale when the step stopped waiting and nothing asks the same thing again', () => {
    const other = { permission: { resource: { action: 'run', target: 'ls' } } }
    expect(
      checkWaitingStep({
        steps: [withStatus('CORTEX_STEP_STATUS_ERROR'), waiting(other)],
        stepIndex: 5,
        original: waiting()
      })
    ).toEqual({ kind: 'stale', reason: 'step no longer waiting (CORTEX_STEP_STATUS_ERROR)' })
  })

  it('is stale when the read returned nothing', () => {
    expect(checkWaitingStep({ steps: [], stepIndex: 5, original: waiting() })).toEqual({
      kind: 'stale',
      reason: 'step not found'
    })
  })
})

describe('isInputNotRegisteredError', () => {
  it('matches the live rejection for a step that moved on', () => {
    expect(
      isInputNotRegisteredError(
        new Error(
          'Antigravity HandleCascadeUserInteraction HTTP 500: {"code":"unknown","message":"input not registered for step 2 (error ID: d158)"}'
        )
      )
    ).toBe(true)
  })

  it('does not match other failures', () => {
    expect(isInputNotRegisteredError(new Error('ECONNRESET'))).toBe(false)
    expect(isInputNotRegisteredError(undefined)).toBe(false)
  })
})

describe('stableStringify', () => {
  it('sorts keys and treats undefined like null', () => {
    expect(stableStringify({ b: 1, a: [undefined, { d: 2, c: 3 }] })).toBe(
      '{"a":[null,{"c":3,"d":2}],"b":1}'
    )
  })
})

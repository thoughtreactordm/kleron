// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { CascadeStep } from '../AntigravityCascadeClient'
import {
  accumulateCascadeUsage,
  beginCascadeUsageTurn,
  newCascadeUsageTotals,
  readCascadeContextWindow,
  readCascadeStepUsage,
  setCascadeContextWindow,
  type CascadeStepUsage
} from '../cascadeUsage'

const step = (modelUsage: Record<string, unknown> | undefined): CascadeStep =>
  ({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { modelUsage } }) as CascadeStep

describe('readCascadeStepUsage', () => {
  it('parses the int64 strings and does not add the thinking/response split again', () => {
    expect(
      readCascadeStepUsage(
        step({
          model: 'MODEL_PLACEHOLDER_M318',
          inputTokens: '4718',
          outputTokens: '553',
          thinkingOutputTokens: '407',
          responseOutputTokens: '146',
          cacheReadTokens: '12195',
          messageId: 'bot-1'
        })
      )
    ).toEqual({
      messageId: 'bot-1',
      model: 'MODEL_PLACEHOLDER_M318',
      inputTokens: 4718,
      outputTokens: 553,
      cacheReadTokens: 12195
    })
  })

  it('treats a dropped proto3 zero as 0, and a step with no counts as no usage', () => {
    expect(readCascadeStepUsage(step({ inputTokens: '10' }))).toMatchObject({
      inputTokens: 10,
      outputTokens: 0,
      cacheReadTokens: 0
    })
    expect(readCascadeStepUsage(step({ model: 'X' }))).toBeNull()
    expect(readCascadeStepUsage(step(undefined))).toBeNull()
    expect(readCascadeStepUsage(step({ inputTokens: 'garbage' }))).toBeNull()
  })
})

describe('accumulateCascadeUsage', () => {
  const u = (
    messageId: string | undefined,
    inputTokens: number,
    outputTokens: number
  ): CascadeStepUsage => ({
    ...(messageId ? { messageId } : {}),
    inputTokens,
    outputTokens,
    cacheReadTokens: 0
  })

  it('keeps session totals across turns and resets only the turn share', () => {
    const totals = newCascadeUsageTotals()
    accumulateCascadeUsage(totals, u('a', 100, 10), undefined)
    beginCascadeUsageTurn(totals)
    expect(accumulateCascadeUsage(totals, u('b', 200, 20), undefined)).toEqual({
      inputTokens: 300,
      outputTokens: 30,
      cacheReadTokens: 0,
      turnInputTokens: 200,
      turnOutputTokens: 20,
      turnCacheReadTokens: 0,
      contextUsedTokens: 220
    })
  })

  it('counts a model call once, however often its step is read', () => {
    const totals = newCascadeUsageTotals()
    expect(accumulateCascadeUsage(totals, u('a', 100, 10), 1000)).not.toBeNull()
    expect(accumulateCascadeUsage(totals, u('a', 100, 10), 1000)).toBeNull()
    expect(totals.inputTokens).toBe(100)
    // No messageId means nothing to dedupe on: counted every time.
    accumulateCascadeUsage(totals, u(undefined, 5, 1), 1000)
    accumulateCascadeUsage(totals, u(undefined, 5, 1), 1000)
    expect(totals.inputTokens).toBe(110)
  })
})

describe('server-reported context window', () => {
  const call = (
    messageId: string,
    inputTokens: number,
    outputTokens: number
  ): CascadeStepUsage => ({
    messageId,
    inputTokens,
    outputTokens,
    cacheReadTokens: 0
  })

  it('reads a frame and ignores one that names no budget', () => {
    expect(
      readCascadeContextWindow({ estimatedTokensUsed: 20152, maxContextTokens: 256000 })
    ).toEqual({ usedTokens: 20152, maxTokens: 256000 })
    expect(readCascadeContextWindow({ maxContextTokens: 256000 })).toEqual({
      usedTokens: 0,
      maxTokens: 256000
    })
    expect(readCascadeContextWindow({ estimatedTokensUsed: 5 })).toBeNull()
    expect(readCascadeContextWindow(undefined)).toBeNull()
  })

  it('replaces the catalog limit and the per-call estimate once the server reports', () => {
    const totals = newCascadeUsageTotals()
    expect(accumulateCascadeUsage(totals, call('a', 100, 10), 1_048_576)).toMatchObject({
      contextUsedTokens: 110,
      contextLimit: 1_048_576
    })
    expect(setCascadeContextWindow(totals, { usedTokens: 20152, maxTokens: 256000 })).toMatchObject(
      {
        inputTokens: 100,
        outputTokens: 10,
        contextUsedTokens: 20152,
        contextLimit: 256000
      }
    )
    // A later model call adds to the totals but leaves the context figures to the server.
    expect(accumulateCascadeUsage(totals, call('b', 200, 20), 1_048_576)).toMatchObject({
      inputTokens: 300,
      contextUsedTokens: 20152,
      contextLimit: 256000
    })
  })

  // A turn on the polling feed gets no readings. The last turn's figure used
  // to stay on the meter for the rest of the session.
  it("starts a turn without the last turn's reading, but keeps the server's limit", () => {
    const totals = newCascadeUsageTotals()
    setCascadeContextWindow(totals, { usedTokens: 20152, maxTokens: 256000 })
    beginCascadeUsageTurn(totals)
    expect(accumulateCascadeUsage(totals, call('c', 30000, 500), 1_048_576)).toMatchObject({
      contextUsedTokens: 30500,
      contextLimit: 256000
    })
  })
})

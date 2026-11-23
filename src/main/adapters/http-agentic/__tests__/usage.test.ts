import { describe, expect, it } from 'vitest'
import { createStreamState, parseOpenAiCompatChunk } from '../stream'
import { accumulateUsage, type UsageTotals } from '../usage'

function usageOf(chunk: string): NonNullable<ReturnType<typeof parseOpenAiCompatChunk>['usage']> {
  const usage = parseOpenAiCompatChunk(chunk, createStreamState()).usage
  if (!usage) throw new Error('chunk carried no usage')
  return usage
}

describe('accumulateUsage', () => {
  it('emits session and turn cost from an OpenRouter usage.cost chunk', () => {
    const totals: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    const first = accumulateUsage(
      totals,
      usageOf('data: {"usage":{"prompt_tokens":100,"completion_tokens":20,"cost":0.0012}}\n')
    )
    expect(first).toMatchObject({ turnCostUsd: 0.0012, costUsd: 0.0012, inputTokens: 100 })

    const second = accumulateUsage(
      totals,
      usageOf('data: {"usage":{"prompt_tokens":150,"completion_tokens":30,"cost":0.002}}\n')
    )
    expect(second.turnCostUsd).toBe(0.002)
    expect(second.costUsd).toBeCloseTo(0.0032)
    expect(second.inputTokens).toBe(250)
    expect(second.outputTokens).toBe(50)
  })

  it('emits cost from a Vercel gateway providerMetadata chunk', () => {
    const totals: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    const fields = accumulateUsage(
      totals,
      usageOf(
        'data: {"usage":{"prompt_tokens":10,"completion_tokens":5},' +
          '"providerMetadata":{"gateway":{"cost":"0.0005"}}}\n'
      )
    )
    expect(fields.costUsd).toBe(0.0005)
  })

  it('omits cost entirely when the provider reports none (Ollama, Kimi)', () => {
    const totals: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    const fields = accumulateUsage(totals, { inputTokens: 40, outputTokens: 8 })
    expect(fields).not.toHaveProperty('costUsd')
    expect(fields).not.toHaveProperty('turnCostUsd')
    expect(totals.costUsd).toBeUndefined()
  })

  it("sums a turn's tool rounds into the turn fields", () => {
    const totals: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    const turn: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    accumulateUsage(totals, { inputTokens: 100, outputTokens: 10, costUsd: 0.001 }, turn)
    const second = accumulateUsage(
      totals,
      { inputTokens: 150, outputTokens: 20, costUsd: 0.002 },
      turn
    )
    expect(second).toMatchObject({ turnInputTokens: 250, turnOutputTokens: 30 })
    expect(second.turnCostUsd).toBeCloseTo(0.003)

    const next: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    const third = accumulateUsage(totals, { inputTokens: 40, outputTokens: 4 }, next)
    expect(third).toMatchObject({ turnInputTokens: 40, inputTokens: 290 })
    expect(third).not.toHaveProperty('turnCostUsd')
    expect(third.costUsd).toBeCloseTo(0.003)
  })

  it('keeps the running cost on a later call that reports none', () => {
    const totals: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    accumulateUsage(totals, { inputTokens: 1, outputTokens: 1, costUsd: 0.01 })
    const fields = accumulateUsage(totals, { inputTokens: 1, outputTokens: 1 })
    expect(fields.costUsd).toBe(0.01)
    expect(fields).not.toHaveProperty('turnCostUsd')
  })

  it('accumulates cachedInputTokens across tool rounds when reported', () => {
    const totals: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    const turn: UsageTotals = { inputTokens: 0, outputTokens: 0 }
    accumulateUsage(totals, { inputTokens: 800, outputTokens: 50, cachedInputTokens: 720 }, turn)
    accumulateUsage(totals, { inputTokens: 860, outputTokens: 61, cachedInputTokens: 843 }, turn)
    expect(turn.cachedInputTokens).toBe(1563)
    expect(totals.cachedInputTokens).toBe(1563)
  })
})

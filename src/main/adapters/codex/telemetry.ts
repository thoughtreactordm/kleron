import { EFFORT_ORDER } from '@shared/agents/chatBounds'
import type { StreamEvent } from '@shared/streamEvents'
import { makeUsageSnapshot } from '@shared/providerUsage'
import { parseCodexRateLimits } from '../../services/usage/codexUsage'
import { record } from './activity'
import type { AppServerRpc } from './appServerRpc'

export async function discoverModels(
  rpc: Pick<AppServerRpc, 'request'>
): Promise<NonNullable<StreamEvent['codexModels']>> {
  const models: NonNullable<StreamEvent['codexModels']> = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = record(await rpc.request('model/list', { cursor }))
    if (!Array.isArray(page.data)) return []
    for (const raw of page.data) {
      const m = record(raw)
      if (m.hidden || typeof m.model !== 'string' || !m.model) continue
      const options = Array.isArray(m.supportedReasoningEfforts)
        ? m.supportedReasoningEfforts.map((o) => record(o).reasoningEffort)
        : []
      models.push({
        model: m.model,
        label: typeof m.displayName === 'string' ? m.displayName : m.model,
        efforts: EFFORT_ORDER.filter(
          (e) => e !== 'max' && e !== 'ultracode' && options.includes(e)
        ),
        default: m.isDefault === true
      })
    }
    cursor = typeof page.nextCursor === 'string' ? page.nextCursor : undefined
    if (cursor && seen.has(cursor)) return []
    if (cursor) seen.add(cursor)
  } while (cursor)
  return models
}

export function accountSnapshot(
  auth: string | null,
  raw?: unknown,
  plan?: unknown
): ReturnType<typeof makeUsageSnapshot> {
  const limits = record(raw)
  function window(value: unknown): Record<string, unknown> {
    const w = record(value)
    return {
      used_percent: w.usedPercent,
      window_minutes: w.windowDurationMins,
      resets_at: w.resetsAt
    }
  }
  const api = auth === 'apiKey'
  const parsed = parseCodexRateLimits(
    auth && !api
      ? {
          plan_type: limits.planType ?? plan,
          rate_limits: { primary: window(limits.primary), secondary: window(limits.secondary) },
          credits: {
            has_credits: record(limits.credits).hasCredits,
            unlimited: record(limits.credits).unlimited,
            balance: record(limits.credits).balance
          }
        }
      : null,
    Date.now()
  )
  return makeUsageSnapshot('openai', {
    ...parsed,
    updatedAt: Date.now(),
    available: !!auth,
    signedOut: !auth,
    limitsAvailable: parsed.windows.length > 0,
    source: api ? 'api-key' : 'cli-command'
  })
}

type Counts = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  totalTokens: number
}
function counters(value: unknown): Counts | undefined {
  const { inputTokens, outputTokens, cachedInputTokens, totalTokens } = record(value)
  if (
    typeof inputTokens !== 'number' ||
    typeof outputTokens !== 'number' ||
    typeof cachedInputTokens !== 'number' ||
    typeof totalTokens !== 'number' ||
    ![inputTokens, outputTokens, cachedInputTokens, totalTokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0
    )
  )
    return
  return { inputTokens, outputTokens, cacheReadTokens: cachedInputTokens, totalTokens }
}

// Thread totals include cached input and reasoning output. "last" is one
// model request, which may be only a fraction of a tool-heavy turn.
export class CodexUsage {
  private previous?: Counts
  private baseline?: Counts
  private context?: number
  constructor(private resumed: boolean) {}
  /** The context size at the last model request: a compaction's `preTokens`. */
  get contextTokens(): number | undefined {
    return this.context
  }
  begin(): void {
    this.baseline = this.previous
  }
  update(raw: unknown): Partial<StreamEvent> | undefined {
    const usage = record(raw)
    const total = counters(usage.total),
      last = counters(usage.last)
    if (!total || !last) return
    this.previous = total
    this.context = last.totalTokens
    const base = this.baseline
    const delta = (key: 'inputTokens' | 'outputTokens' | 'cacheReadTokens'): number | undefined =>
      base ? Math.max(0, total[key] - base[key]) : this.resumed ? undefined : total[key]
    return {
      usageSource: 'codex',
      inputTokens: total.inputTokens,
      outputTokens: total.outputTokens,
      cacheReadTokens: total.cacheReadTokens,
      turnInputTokens: delta('inputTokens'),
      turnOutputTokens: delta('outputTokens'),
      turnCacheReadTokens: delta('cacheReadTokens'),
      contextUsedTokens: last.totalTokens,
      contextLimit:
        typeof usage.modelContextWindow === 'number' ? usage.modelContextWindow : undefined
    }
  }
}

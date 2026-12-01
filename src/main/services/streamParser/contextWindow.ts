/**
 * Context-window bookkeeping for the Claude-dialect stream parsers: the
 * fallback limit used until a turn's `result` reports the real window, and the
 * windows learned from `result.modelUsage`. Electron-free.
 */

// Model families whose *native* context window is 1M even without the `[1m]`
// beta marker. The stream echoes the bare API name (e.g. "claude-opus-4-8"),
// and the configured id for these carries no marker either, so they must be
// recognized by name — otherwise they'd be scored against the 200k fallback
// until the end-of-turn `result` event arrives, inflating the HUD past 100% on
// turn 1. Opus 4.6 is deliberately absent: it is 200k unless the explicit
// `claude-opus-4-6[1m]` variant is selected.
const NATIVE_1M_MODEL = /opus-5|opus-4-8|opus-4-7|sonnet-5|haiku-5|fable/

/** `message.model` the CLI stamps on lines it wrote itself (not a model that replied). */
export const SYNTHETIC_MODEL = '<synthetic>'

// Bare Claude CLI aliases (`--model haiku`). The CLI resolves them, and from
// 2.1.294 all three point at 1M-window models (Opus 5.5 / Sonnet 5.5 / Haiku
// 5.5). An older CLI still on a 200k model is corrected by the `result` event.
const NATIVE_1M_ALIAS = /^(opus|sonnet|haiku)$/

// Context windows learned from authoritative `result.modelUsage`. Keyed by the
// id the CLI reports, its `canonicalModel`, and Kleron's configured id (the
// value the fallback is looked up with), so a model's true window seeds the
// fallback from turn 1 of later sessions. Persists across parser instances for
// this process; re-learned after an app restart, with no on-disk state.
const learnedContextWindows = new Map<string, number>()

export type ModelUsageEntry = { contextWindow?: number; canonicalModel?: string }

/**
 * The parent model's context window from `result.modelUsage`. Subagent models
 * are listed there too, so taking the largest window would let a subagent on a
 * bigger-window model shrink the parent's ctx bar. Matches the session's model
 * (the `system/init` name) by id or `canonicalModel`; falls back to the only
 * entry, then to the largest when nothing matches.
 */
export function parentContextWindow(
  modelUsage: Record<string, ModelUsageEntry>,
  model: string | undefined
): number | undefined {
  const entries = Object.entries(modelUsage).filter(
    ([, e]) => typeof e?.contextWindow === 'number' && e.contextWindow > 0
  )
  if (!entries.length) return undefined
  if (model) {
    const bare = model.replace(/\[1m\]$/i, '')
    const hit = entries.find(
      ([id, e]) =>
        id.replace(/\[1m\]$/i, '') === bare || e.canonicalModel === bare || id.startsWith(bare)
    )
    if (hit) return hit[1].contextWindow
  }
  if (entries.length === 1) return entries[0][1].contextWindow
  return Math.max(...entries.map(([, e]) => e.contextWindow as number))
}

// Fallback context-window limit per model. Used until the CLI's `result` event
// reports an authoritative `modelUsage.<model>.contextWindow`.
//
// Resolution order: (1) a window already learned from a prior `result` this
// process; (2) the `[1m]` beta marker, which only survives on the *configured*
// model id (the value passed to `--model`, e.g. "claude-opus-4-6[1m]"); (3) a
// known natively-1M family or bare CLI alias. The model name echoed in the stream's `system/init`
// / `assistant` events is the bare API name with any marker stripped, so prefer
// the configured id when known.
export function fallbackContextLimit(model: string | undefined): number {
  if (!model) return 200_000
  const learned = learnedContextWindows.get(model)
  if (learned) return learned
  if (/\[1m\]/.test(model)) return 1_000_000
  if (NATIVE_1M_MODEL.test(model) || NATIVE_1M_ALIAS.test(model)) return 1_000_000
  return 200_000
}

/**
 * Remember every window `result.modelUsage` reports, under the reported id
 * and its `canonicalModel`, plus the parent's under the configured id, so later
 * sessions seed their fallback from turn 1. Returns the parent's window.
 */
export function learnContextWindows(
  modelUsage: Record<string, ModelUsageEntry>,
  model: string | undefined,
  configuredModel: string | undefined
): number | undefined {
  for (const [modelId, entry] of Object.entries(modelUsage)) {
    if (entry?.contextWindow && entry.contextWindow > 0) {
      learnedContextWindows.set(modelId, entry.contextWindow)
      if (entry.canonicalModel) {
        learnedContextWindows.set(entry.canonicalModel, entry.contextWindow)
      }
    }
  }
  const parentLimit = parentContextWindow(modelUsage, model)
  if (parentLimit && configuredModel) learnedContextWindows.set(configuredModel, parentLimit)
  return parentLimit
}

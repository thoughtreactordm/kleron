/**
 * Context-window bookkeeping for the Claude-dialect stream parsers: the
 * fallback limit used until a turn's `result` reports the real window, and the
 * windows learned from `result.modelUsage`. Electron-free.
 */

import { contextWindowFor } from '../../../shared/modelCapabilities'

/** `message.model` the CLI stamps on lines it wrote itself (not a model that replied). */
export const SYNTHETIC_MODEL = '<synthetic>'

// Windows learned from authoritative `result.modelUsage`, keyed by the reported id, its
// `canonicalModel` and Kleron's configured id, so later sessions seed the fallback from turn 1.
// Kept per process; re-learned after restart, nothing on disk.
const learnedContextWindows = new Map<string, number>()

export type ModelUsageEntry = { contextWindow?: number; canonicalModel?: string }

/**
 * The parent's window from `result.modelUsage`. Subagents appear there too; taking the largest
 * would let a bigger-window subagent shrink the parent's ctx bar. Matches the `system/init` model
 * by id or `canonicalModel`; else the only entry, else the largest.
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

// Fallback limit until `result.modelUsage` reports the real window, in order: a window learned
// this process; the `[1m]` marker, which survives only on the configured id (e.g.
// claude-opus-4-6[1m]); the shared table. Stream names have the marker stripped.
export function fallbackContextLimit(model: string | undefined): number {
  if (!model) return 200_000
  const learned = learnedContextWindows.get(model)
  if (learned) return learned
  if (/\[1m\]/.test(model)) return 1_000_000
  return contextWindowFor('claude', model) ?? 200_000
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

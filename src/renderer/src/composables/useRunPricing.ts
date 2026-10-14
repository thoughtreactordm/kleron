// Catalog prices for the Agents table's estimated cost (WS9-26). Fetched over
// IPC once per (usage source, model), never persisted. Each mount asks again,
// so a catalog price change shows up the next time the table opens.

import { reactive, watch } from 'vue'
import type { AgentRun } from '@shared/agents/run'
import {
  isPricedSource,
  runPricingKey,
  type RunPricing,
  type RunPricingRequest
} from '@shared/agents/runCost'
import { swallowTransient } from '@shared/errorStrategy'

/** Resolved prices by `runPricingKey`; null = no confident catalog match. */
const prices = reactive(new Map<string, RunPricing | null>())
/** Keys asked for since the last mount, so each is fetched once. */
const requested = new Set<string>()

/** The pricing request for a run that has tokens but no reported cost, else undefined. */
function requestOf(run: AgentRun): RunPricingRequest | undefined {
  if (run.costUsd > 0 || !run.model || !isPricedSource(run.usageSource)) return undefined
  if (run.inputTokens == null && run.outputTokens == null) return undefined
  return { source: run.usageSource, model: run.model }
}

async function fetchPrices(reqs: RunPricingRequest[]): Promise<void> {
  for (const req of reqs) requested.add(runPricingKey(req))
  const result = await window.api
    .httpAgenticRunPricing(reqs)
    .catch(swallowTransient(null, 'run pricing'))
  if (!result) {
    // Unrequest, so a later change or mount tries again.
    for (const req of reqs) requested.delete(runPricingKey(req))
    return
  }
  for (const [key, price] of Object.entries(result)) prices.set(key, price)
}

/**
 * Keeps prices loaded for `runs` and returns the lookup. undefined means not
 * priceable or still loading; null means no catalog match.
 */
export function useRunPricing(
  runs: () => readonly AgentRun[]
): (run: AgentRun) => RunPricing | null | undefined {
  requested.clear()
  watch(
    () => {
      const missing = new Map<string, RunPricingRequest>()
      for (const run of runs()) {
        const req = requestOf(run)
        const key = req && runPricingKey(req)
        if (req && key && !requested.has(key)) missing.set(key, req)
      }
      return [...missing.values()]
    },
    (missing) => {
      if (missing.length) void fetchPrices(missing)
    },
    { immediate: true }
  )
  return (run) => {
    const req = requestOf(run)
    return req && prices.get(runPricingKey(req))
  }
}

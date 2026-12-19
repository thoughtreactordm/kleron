import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'
import type { StreamEvent, UsageSource } from '@shared/streamEvents'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { useChatRoutingStore } from './chat/routing'
import { notifyError } from '@renderer/utils/notifyError'
import { agentBrandLabel } from '@shared/agentBrands'

export interface AgentUsageSnapshot {
  usageSource?: UsageSource
  inputTokens?: number
  outputTokens?: number
  cacheCreateTokens?: number
  cacheReadTokens?: number
  turnInputTokens?: number
  turnOutputTokens?: number
  turnCacheCreateTokens?: number
  turnCacheReadTokens?: number
  costUsd?: number
  turnCostUsd?: number
  creditsUsed?: number
  turnCreditsUsed?: number
  creditUnit?: string
  contextUsedTokens?: number
  contextLimit?: number
  contextPercentUsed?: number
  fiveHourResetsAt?: number
  fiveHourPercentUsed?: number
  sevenDayResetsAt?: number
  sevenDayPercentUsed?: number
  isUsingOverage?: boolean
  model?: string
  turnCount?: number
  sessionStartedAt?: number
  rateLimitStatus?: string
  cacheMissReason?: string
  updatedAt: number
}

/** Cost accumulated during a history-replay pass (E2). Keyed by conversation ID. */
export interface ReplayCostSummary {
  /** Session-level cumulative cost across all replayed turns (USD). */
  costUsd: number
  /** Number of replay turns that have completed (turn:end events). */
  turnCount: number
  /** The replay terminal ID this summary was built from. */
  terminalId: string
  updatedAt: number
}

function convIdFromTerminal(terminalId: string): string {
  return terminalId.startsWith('stream:') ? terminalId.slice('stream:'.length) : terminalId
}

/**
 * Per-terminal usage state derived from `agent:usage` stream events. Drives
 * the chat HUD bars beneath the prompt — context window % and 5h reset
 * countdown. Keyed by terminal tab id (`event.agentId`).
 */
export const useUsageStore = defineStore('usage', () => {
  const byTerminalId = ref<Record<string, AgentUsageSnapshot>>({})

  function ingest(event: StreamEvent): void {
    if (event.type !== 'agent:usage') return
    const prev: AgentUsageSnapshot = { ...(byTerminalId.value[event.agentId] ?? { updatedAt: 0 }) }
    if (event.contextCompacted) {
      delete prev.contextUsedTokens
      delete prev.contextPercentUsed
    }
    if (event.usageSource === 'codex' && event.contextUsedTokens != null) {
      delete prev.costUsd
      delete prev.turnCostUsd
      delete prev.turnInputTokens
      delete prev.turnOutputTokens
      delete prev.turnCacheReadTokens
      delete prev.contextPercentUsed
      delete prev.contextLimit
    }
    byTerminalId.value[event.agentId] = {
      usageSource: event.usageSource ?? prev.usageSource,
      inputTokens: event.inputTokens ?? prev.inputTokens,
      outputTokens: event.outputTokens ?? prev.outputTokens,
      cacheCreateTokens: event.cacheCreateTokens ?? prev.cacheCreateTokens,
      cacheReadTokens: event.cacheReadTokens ?? prev.cacheReadTokens,
      turnInputTokens: event.turnInputTokens ?? prev.turnInputTokens,
      turnOutputTokens: event.turnOutputTokens ?? prev.turnOutputTokens,
      turnCacheCreateTokens: event.turnCacheCreateTokens ?? prev.turnCacheCreateTokens,
      turnCacheReadTokens: event.turnCacheReadTokens ?? prev.turnCacheReadTokens,
      costUsd: event.costUsd ?? prev.costUsd,
      turnCostUsd: event.turnCostUsd ?? prev.turnCostUsd,
      creditsUsed: event.creditsUsed ?? prev.creditsUsed,
      turnCreditsUsed: event.turnCreditsUsed ?? prev.turnCreditsUsed,
      creditUnit: event.creditUnit ?? prev.creditUnit,
      contextUsedTokens: event.contextUsedTokens ?? prev.contextUsedTokens,
      contextLimit: event.contextLimit ?? prev.contextLimit,
      contextPercentUsed: event.contextPercentUsed ?? prev.contextPercentUsed,
      fiveHourResetsAt: event.fiveHourResetsAt ?? prev.fiveHourResetsAt,
      fiveHourPercentUsed: event.fiveHourPercentUsed ?? prev.fiveHourPercentUsed,
      sevenDayResetsAt: event.sevenDayResetsAt ?? prev.sevenDayResetsAt,
      sevenDayPercentUsed: event.sevenDayPercentUsed ?? prev.sevenDayPercentUsed,
      isUsingOverage: event.isUsingOverage ?? prev.isUsingOverage,
      model: event.model ?? prev.model,
      turnCount: event.turnCount ?? prev.turnCount,
      sessionStartedAt: event.sessionStartedAt ?? prev.sessionStartedAt,
      rateLimitStatus: event.rateLimitStatus ?? prev.rateLimitStatus,
      cacheMissReason: event.cacheMissReason ?? prev.cacheMissReason,
      updatedAt: event.timestamp
    }
  }

  function get(terminalId: string | null): AgentUsageSnapshot | null {
    if (!terminalId) return null
    return byTerminalId.value[terminalId] ?? null
  }

  /**
   * Drop the usage snapshot(s) for a conversation. Called when a conversation is
   * deleted or its live state is cleared — otherwise `sessionStartedAt` (and the
   * rest of the snapshot) lives forever under `stream:{convId}`, so the HUD
   * "session lifetime" timer keeps counting from a dead session even after the
   * chat is gone. Clears both the stream key and any one-shot terminal key.
   */
  function clearForConversation(convId: string | null): void {
    if (!convId) return
    delete byTerminalId.value[`stream:${convId}`]
    delete byTerminalId.value[convId]
    delete replayCosts.value[convId]
  }

  /** Drop the usage snapshot for a single terminal id. */
  function clear(terminalId: string | null): void {
    if (!terminalId) return
    delete byTerminalId.value[terminalId]
  }

  /**
   * Stop the HUD "session lifetime" timer for a terminal whose session has ended
   * (error, idle timeout, process exit) without discarding the final token/cost
   * summary. `sessionLifetime` is `now - sessionStartedAt` with a live clock, so
   * a dead session keeps ticking up forever unless we drop its start time here.
   * The next session on this terminal re-stamps `sessionStartedAt` from turn 1.
   */
  function endSessionTimer(terminalId: string | null): void {
    if (!terminalId) return
    const snap = byTerminalId.value[terminalId]
    if (snap?.sessionStartedAt == null) return
    byTerminalId.value[terminalId] = { ...snap, sessionStartedAt: undefined }
  }

  // ── Replay cost tracking (E2) ────────────────────────────────────────────
  const replayCosts = ref<Record<string, ReplayCostSummary>>({})

  /**
   * Record the latest session-level cost for a replay terminal. Called on
   * parser:cost and agent:usage events while isReplayingHistory is true.
   */
  function ingestReplayCost(terminalId: string, costUsd?: number, turnCount?: number): void {
    const convId = convIdFromTerminal(terminalId)
    const prev = replayCosts.value[convId]
    const sameSession = prev?.terminalId === terminalId
    replayCosts.value[convId] = {
      costUsd: costUsd ?? (sameSession ? (prev.costUsd ?? 0) : 0),
      terminalId,
      updatedAt: Date.now(),
      turnCount: turnCount ?? (sameSession ? (prev.turnCount ?? 0) : 0)
    }
  }

  /** Increment the replayed-turn counter. Called on each `turn:end` during replay. */
  function incrementReplayTurnCount(terminalId: string): void {
    const convId = convIdFromTerminal(terminalId)
    const prev = replayCosts.value[convId] ?? {
      costUsd: 0,
      terminalId,
      updatedAt: Date.now(),
      turnCount: 0
    }
    replayCosts.value[convId] = { ...prev, turnCount: prev.turnCount + 1, updatedAt: Date.now() }
  }

  /** Reset replay cost for a terminal — called when a fresh replay session starts. */
  function resetReplayCost(terminalId: string): void {
    const convId = convIdFromTerminal(terminalId)
    delete replayCosts.value[convId]
  }

  /** Return the replay cost summary for the given conversation, or null if none. */
  function getReplayCost(convId: string | null): ReplayCostSummary | null {
    if (!convId) return null
    return replayCosts.value[convId] ?? null
  }

  // ── Provider plan usage (session / weekly windows, credits) ─────────────
  //
  // Account-level, not per-terminal: one snapshot per brand, pushed from
  // main's ProviderUsageService on `usage:update`. Survives project close —
  // the plan is the user's, not the project's.
  const providerByBrand = ref<Partial<Record<AgentBrand, ProviderUsageSnapshot>>>({})
  const requestedBrands = new Set<AgentBrand>()
  let unsubscribeUsage: (() => void) | null = null

  function setProvider(snapshot: ProviderUsageSnapshot): void {
    providerByBrand.value = { ...providerByBrand.value, [snapshot.brand]: snapshot }
  }

  /**
   * Subscribe to main's pushes, hydrate whatever is already cached, and run the
   * cheap startup sign-in check (its signed-out results arrive as pushes). Idempotent.
   */
  function init(): void {
    if (unsubscribeUsage) return
    unsubscribeUsage = window.api.onUsageUpdate(setProvider)
    window.api
      .usageGetAll()
      .then((all) => all.forEach(setProvider))
      .catch((err: unknown) => {
        console.warn('[usage] could not load cached plan usage', err)
      })
    window.api.usageProbeSignIn().catch((err: unknown) => {
      console.warn('[usage] startup sign-in check failed', err)
    })
  }

  /**
   * Snapshot for a brand, or null while the first fetch is in flight. The first
   * call for a brand asks main for its cached value (fetching once if empty).
   */
  function providerFor(brand: AgentBrand | null | undefined): ProviderUsageSnapshot | null {
    if (!brand) return null
    const cached = providerByBrand.value[brand]
    if (cached) return cached
    if (!requestedBrands.has(brand)) {
      requestedBrands.add(brand)
      // A failed request frees the brand so the next render asks again.
      void window.api
        .usageGet(brand)
        .then((snap) => snap && setProvider(snap))
        .catch(() => requestedBrands.delete(brand))
    }
    return null
  }

  async function refreshProvider(brand: AgentBrand): Promise<ProviderUsageSnapshot> {
    const snap = await window.api.usageRefresh(brand)
    setProvider(snap)
    return snap
  }

  /** Refresh every brand that has been loaded (a user ask, so failures toast); returns those brands. */
  function refreshAll(): AgentBrand[] {
    const brands = Object.keys(providerByBrand.value) as AgentBrand[]
    for (const brand of brands) {
      refreshProvider(brand).catch((error: unknown) => {
        notifyError({ title: `Couldn't refresh ${agentBrandLabel(brand)} plan usage`, error })
      })
    }
    return brands
  }

  /**
   * A turn started or finished on this brand — wake its poller in main. A
   * background nudge, so a failed IPC call only warns: the next turn or the
   * poll retries it.
   */
  function recordActivity(brand: AgentBrand): void {
    // Promise.resolve: a ping that returns nothing (test mocks) must not abort the caller.
    Promise.resolve(window.api.usageActivity(brand)).catch((err: unknown) => {
      console.warn('[usage] activity ping failed', err)
    })
  }

  // Register project lifecycle cleanup
  // Keyed by terminal and conversation, so a switch keeps every space's
  // snapshots (WS35-11); a space's close drops its own conversations'.
  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceClose((spaceId) => {
    const routing = useChatRoutingStore()
    const ownedBy = (convId: string | null): boolean =>
      !!convId && routing.spaceOfConversation(convId) === spaceId
    byTerminalId.value = Object.fromEntries(
      Object.entries(byTerminalId.value).filter(([term]) => !ownedBy(convIdFromTerminal(term)))
    )
    replayCosts.value = Object.fromEntries(
      Object.entries(replayCosts.value).filter(([convId]) => !ownedBy(convId))
    )
  })

  return {
    byTerminalId,
    ingest,
    get,
    clear,
    clearForConversation,
    endSessionTimer,
    ingestReplayCost,
    incrementReplayTurnCount,
    resetReplayCost,
    getReplayCost,
    providerByBrand,
    init,
    providerFor,
    refreshProvider,
    refreshAll,
    recordActivity
  }
})

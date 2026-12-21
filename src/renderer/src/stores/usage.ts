import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'
import type { CompactionTrigger, StreamEvent, UsageSource } from '@shared/streamEvents'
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

/** A conversation's compaction state for the HUD and the live pill (spec-chat-compaction CC3). */
export interface CompactionState {
  /** Compactions recorded on the conversation, persisted ones included once hydrated. */
  count: number
  /** A compaction has started and not yet finished. */
  isCompacting: boolean
  /** When the last compaction finished (epoch ms), when known this run or from its divider. */
  lastCompactedAt?: number
  lastTrigger?: CompactionTrigger
  lastPreTokens?: number
  lastPostTokens?: number
}

/**
 * Usage-drop fallback (CC9): a silent compaction is inferred when the context
 * shrinks by at least this share AND this many tokens between two usage reports
 * on the same session.
 */
export const USAGE_DROP_MIN_RATIO = 0.35
export const USAGE_DROP_MIN_TOKENS = 15_000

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

  /**
   * Terminals that reported a native compaction whose usage drop has not shown
   * yet. That drop is the compaction's, not a silent one (CC9).
   */
  const nativeCompactionSeen = new Set<string>()

  /**
   * A silent compaction inferred from a usage drop (CC9), or null. Same session
   * means the same terminal and, when the event says, the same session start.
   */
  function detectUsageDrop(prev: AgentUsageSnapshot, event: StreamEvent): StreamEvent | null {
    const before = prev.contextUsedTokens
    const after = event.contextUsedTokens
    if (before == null || after == null || event.contextCompacted) return null
    if (event.sessionStartedAt != null && event.sessionStartedAt !== prev.sessionStartedAt) {
      return null
    }
    const dropped = before - after
    if (dropped < USAGE_DROP_MIN_TOKENS || dropped < before * USAGE_DROP_MIN_RATIO) return null
    return {
      type: 'agent:compaction',
      agentId: event.agentId,
      agentLabel: event.agentLabel,
      timestamp: event.timestamp,
      message: 'Context compacted (detected)',
      compactionPhase: 'completed',
      compactionTrigger: 'detected',
      compactionPreTokens: before,
      compactionPostTokens: after
    }
  }

  /**
   * Fold an `agent:usage` event into its terminal's snapshot. Returns a
   * synthesized `agent:compaction` (`trigger: 'detected'`) when the context
   * dropped sharply with no native compaction reported first (CC9); the caller
   * routes it like a native one.
   */
  function ingest(event: StreamEvent): StreamEvent | null {
    if (event.type !== 'agent:usage') return null
    const prev: AgentUsageSnapshot = { ...(byTerminalId.value[event.agentId] ?? { updatedAt: 0 }) }
    let detected: StreamEvent | null = null
    if (event.contextCompacted) {
      nativeCompactionSeen.add(event.agentId)
    } else if (!isCompactingTerminal(event.agentId)) {
      const shrank =
        prev.contextUsedTokens != null &&
        event.contextUsedTokens != null &&
        event.contextUsedTokens < prev.contextUsedTokens
      // The first drop after a native compaction is that compaction's.
      if (shrank && !nativeCompactionSeen.delete(event.agentId)) {
        detected = detectUsageDrop(prev, event)
      }
    }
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
    return detected
  }

  // ── Compaction (spec-chat-compaction CC3, CC9) ───────────────────────────
  // Keyed by conversation: the count is the chat's, across sessions.
  const compactionByConv = ref<Record<string, CompactionState>>({})

  function compactionStateOf(convId: string): CompactionState {
    return (compactionByConv.value[convId] ??= { count: 0, isCompacting: false })
  }

  /**
   * Apply an `agent:compaction` event to its conversation's state. Returns the
   * conversation id, or null when the terminal belongs to no conversation.
   * The count goes up here at once; `setCompactionCount` settles it to the
   * persisted total.
   */
  function ingestCompaction(event: StreamEvent): string | null {
    if (event.type !== 'agent:compaction') return null
    if (event.compactionPhase === 'completed' && event.compactionTrigger !== 'detected') {
      nativeCompactionSeen.add(event.agentId)
    }
    const convId = useChatRoutingStore().convIdForTerminal(event.agentId)
    if (!convId) return null
    const state = compactionStateOf(convId)
    switch (event.compactionPhase) {
      case 'started':
        state.isCompacting = true
        break
      case 'completed':
        state.isCompacting = false
        state.count += 1
        state.lastCompactedAt = event.timestamp
        state.lastTrigger = event.compactionTrigger ?? 'auto'
        state.lastPreTokens = event.compactionPreTokens
        state.lastPostTokens = event.compactionPostTokens
        break
      case 'failed':
        state.isCompacting = false
        break
    }
    return convId
  }

  /** The turn ended: a compaction that never reported its end is over. */
  function settleCompaction(convId: string | null): void {
    const state = convId ? compactionByConv.value[convId] : undefined
    if (state?.isCompacting) state.isCompacting = false
  }

  /** The persisted total after a recorded compaction. */
  function setCompactionCount(convId: string, count: number): void {
    compactionStateOf(convId).count = count
  }

  /**
   * Seed from a hydrated conversation: its persisted count and, when its loaded
   * page holds a divider, when the last compaction happened. Never lowers a
   * count already raised live.
   */
  function seedCompaction(
    convId: string,
    count: number,
    last?: { at: number; trigger: CompactionTrigger; preTokens?: number; postTokens?: number }
  ): void {
    if (count <= 0 && !last) return
    const state = compactionStateOf(convId)
    state.count = Math.max(state.count, count)
    if (last && (state.lastCompactedAt ?? 0) < last.at) {
      state.lastCompactedAt = last.at
      state.lastTrigger = last.trigger
      state.lastPreTokens = last.preTokens
      state.lastPostTokens = last.postTokens
    }
  }

  function compactionFor(convId: string | null): CompactionState | null {
    return convId ? (compactionByConv.value[convId] ?? null) : null
  }

  /** Whether the conversation owning this terminal is compacting now. */
  function isCompactingTerminal(terminalId: string | undefined): boolean {
    if (!terminalId) return false
    const convId = useChatRoutingStore().convIdForTerminal(terminalId)
    return !!convId && !!compactionByConv.value[convId]?.isCompacting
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
    delete compactionByConv.value[convId]
    nativeCompactionSeen.delete(`stream:${convId}`)
  }

  /** Drop the usage snapshot for a single terminal id. */
  function clear(terminalId: string | null): void {
    if (!terminalId) return
    delete byTerminalId.value[terminalId]
    nativeCompactionSeen.delete(terminalId)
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
    compactionByConv.value = Object.fromEntries(
      Object.entries(compactionByConv.value).filter(([convId]) => !ownedBy(convId))
    )
  })

  return {
    byTerminalId,
    ingest,
    get,
    compactionByConv,
    ingestCompaction,
    settleCompaction,
    setCompactionCount,
    seedCompaction,
    compactionFor,
    isCompactingTerminal,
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

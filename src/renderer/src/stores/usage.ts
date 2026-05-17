import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { StreamEvent } from '@shared/streamEvents'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export interface AgentUsageSnapshot {
  contextUsedTokens?: number
  contextLimit?: number
  fiveHourResetsAt?: number
  fiveHourPercentUsed?: number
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
    const prev = byTerminalId.value[event.agentId] ?? { updatedAt: 0 }
    byTerminalId.value[event.agentId] = {
      contextUsedTokens: event.contextUsedTokens ?? prev.contextUsedTokens,
      contextLimit: event.contextLimit ?? prev.contextLimit,
      fiveHourResetsAt: event.fiveHourResetsAt ?? prev.fiveHourResetsAt,
      fiveHourPercentUsed: event.fiveHourPercentUsed ?? prev.fiveHourPercentUsed,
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

  // ── Replay cost tracking (E2) ────────────────────────────────────────────
  const replayCosts = ref<Record<string, ReplayCostSummary>>({})

  /**
   * Record the latest session-level cost for a replay terminal. Called on
   * every `parser:cost` event while `isReplayingHistory` is true.
   */
  function ingestReplayCost(terminalId: string, costUsd: number): void {
    const convId = convIdFromTerminal(terminalId)
    const prev = replayCosts.value[convId]
    replayCosts.value[convId] = {
      costUsd,
      terminalId,
      updatedAt: Date.now(),
      // Preserve turn count unless this is a fresh session for the same convId
      turnCount: prev?.terminalId === terminalId ? (prev.turnCount ?? 0) : 0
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

  // Register project lifecycle cleanup
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    byTerminalId.value = {}
    replayCosts.value = {}
  })

  return {
    byTerminalId,
    ingest,
    get,
    ingestReplayCost,
    incrementReplayTurnCount,
    resetReplayCost,
    getReplayCost
  }
})

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { StreamEvent } from '@shared/streamEvents'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export interface AgentUsageSnapshot {
  contextUsedTokens?: number
  contextLimit?: number
  fiveHourResetsAt?: number
  isUsingOverage?: boolean
  model?: string
  updatedAt: number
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
      isUsingOverage: event.isUsingOverage ?? prev.isUsingOverage,
      model: event.model ?? prev.model,
      updatedAt: event.timestamp
    }
  }

  function get(terminalId: string | null): AgentUsageSnapshot | null {
    if (!terminalId) return null
    return byTerminalId.value[terminalId] ?? null
  }

  // Register project lifecycle cleanup
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    byTerminalId.value = {}
  })

  return { byTerminalId, ingest, get }
})

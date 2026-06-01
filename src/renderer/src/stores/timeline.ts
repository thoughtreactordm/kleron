import { defineStore } from 'pinia'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import type { AgentCostData, HandoffData } from '@shared/streamEvents'
import type {
  TimelineEvent,
  TimelineEventType,
  TimelineFilter,
  TimelineSortOrder
} from '../types/timeline'

const RUNNING_TYPES: TimelineEventType[] = [
  'agent:started',
  'agent:output',
  'agent:reasoning',
  'agent:tool-use',
  'agent:tool-result',
  'agent:thinking',
  'agent:file-edit',
  'agent:shell-cmd',
  'agent:cost-update',
  'terminal:opened'
]

const COMPLETE_TYPES: TimelineEventType[] = [
  'agent:complete',
  'agent:handoff',
  'terminal:closed',
  'review:ready'
]

const ERROR_TYPES: TimelineEventType[] = ['agent:error']

/**
 * Convert a project path to the legacy electron-store key the timeline used to
 * persist history under. Kept only to *clear* stale data on first launch — the
 * store no longer writes here (run history now lives in SQLite via agentRuns,
 * per D-PERSIST). Retained so users with old persisted data get no
 * corrupted-read errors and don't carry dead data forever.
 */
function timelineKey(projectPath: string): string {
  const safeKey = projectPath.replace(/[\\/.]/g, '_')
  return `timeline_${safeKey}`
}

/**
 * Timeline is LIVE in-memory until card C5 retires it. It renders the current
 * session's stream events, but no longer persists them — run history is now
 * persisted as `AgentRun` aggregates in SQLite (D-PERSIST). The only persistence
 * concern left here is gracefully discarding the legacy electron-store key.
 */
export const useTimelineStore = defineStore('timeline', {
  state: () => ({
    events: [] as TimelineEvent[],
    sortOrder: 'desc' as TimelineSortOrder,
    filter: 'all' as TimelineFilter,
    /** When set, overrides the type filter to show only events with matching worktreeId. */
    activeWorktreeFilter: null as string | null,
    /** Current project path — needed for stale-key cleanup scoping. */
    currentProjectPath: null as string | null,
    /** Per-agent accumulated cost data, keyed by terminal tab ID. */
    agentCosts: {} as Record<string, AgentCostData>,
    /** Per-agent handoff data, keyed by terminal tab ID. */
    agentHandoffs: {} as Record<string, HandoffData>
  }),

  getters: {
    filteredEvents(state): TimelineEvent[] {
      let list: TimelineEvent[]

      // Worktree filter overrides type filter when active
      if (state.activeWorktreeFilter) {
        list = state.events.filter((e) => e.worktreeId === state.activeWorktreeFilter)
      } else {
        list = [...state.events]

        if (state.filter === 'all') {
          // no type filter
        } else if (state.filter === 'running') {
          list = list.filter((e) => RUNNING_TYPES.includes(e.type))
        } else if (state.filter === 'complete') {
          list = list.filter((e) => COMPLETE_TYPES.includes(e.type))
        } else if (state.filter === 'error') {
          list = list.filter((e) => ERROR_TYPES.includes(e.type))
        }
      }

      list.sort((a, b) => {
        const cmp = a.timestamp.localeCompare(b.timestamp)
        return state.sortOrder === 'desc' ? -cmp : cmp
      })

      return list
    }
  },

  actions: {
    addEvent(event: Omit<TimelineEvent, 'id' | 'timestamp'>): void {
      const e: TimelineEvent = {
        ...event,
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString()
      }
      this.events.push(e)
    },

    /** Update accumulated cost data for an agent. */
    updateAgentCost(cost: AgentCostData): void {
      this.agentCosts[cost.agentId] = { ...cost }
    },

    /** Store structured handoff data for an agent. */
    storeHandoff(handoff: HandoffData): void {
      this.agentHandoffs[handoff.agentId] = { ...handoff }
    },

    clearEvents(): void {
      this.events = []
    },

    setSortOrder(order: TimelineSortOrder): void {
      this.sortOrder = order
    },

    setFilter(filter: TimelineFilter): void {
      this.filter = filter
    },

    /** Set worktreeId filter — overrides type filter. Pass null to clear. */
    setActiveWorktreeFilter(worktreeId: string | null): void {
      this.activeWorktreeFilter = worktreeId
    },

    /**
     * Reset live in-memory state for a project, and clear any stale electron-store
     * timeline history left over from before the SQLite cutover (D-PERSIST). The
     * clear is best-effort and never throws on legacy/garbage data.
     */
    async onProjectOpen(projectPath: string): Promise<void> {
      this.events = []
      this.agentCosts = {}
      this.agentHandoffs = {}
      this.activeWorktreeFilter = null
      this.currentProjectPath = projectPath
      await this.clearStaleTimelineKey(projectPath)
    },

    /** Delete the legacy persisted timeline key for a project (best-effort). */
    async clearStaleTimelineKey(projectPath: string): Promise<void> {
      const key = timelineKey(projectPath)
      try {
        const existing = await window.api.storeGet(key)
        if (existing != null) {
          await window.api.storeSet(key, null)
        }
      } catch {
        // Legacy/corrupted data — ignore. Nothing to read or migrate.
      }
    },

    /** Clear all events and reset filters/metadata (e.g. on project close). */
    clearPersistedHistory(): void {
      this.events = []
      this.activeWorktreeFilter = null
      this.agentCosts = {}
      this.agentHandoffs = {}
    },

    /** Clear all events from memory (alias kept for callers/UI). */
    clearAll(): void {
      this.events = []
      this.agentCosts = {}
      this.agentHandoffs = {}
      this.activeWorktreeFilter = null
    }
  }
})

// Register project lifecycle hooks
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useTimelineStore()
  store.clearPersistedHistory()
  store.currentProjectPath = null
})
lifecycle.onProjectOpen((project) => {
  const store = useTimelineStore()
  return store.onProjectOpen(project.path)
})

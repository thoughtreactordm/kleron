import { defineStore } from 'pinia'
import type {
  TimelineEvent,
  TimelineEventType,
  TimelineFilter,
  TimelineSortOrder
} from '../types/timeline'

const RUNNING_TYPES: TimelineEventType[] = [
  'agent:started',
  'agent:output',
  'agent:tool-use',
  'agent:thinking',
  'agent:file-edit',
  'agent:shell-cmd',
  'terminal:opened'
]

const COMPLETE_TYPES: TimelineEventType[] = ['agent:complete', 'terminal:closed', 'review:ready']

const ERROR_TYPES: TimelineEventType[] = ['agent:error']

const MAX_PERSISTED_RUNS = 50

interface TimelineRunSession {
  runId: string
  terminalId: string
  worktreeId?: string
  agentLabel: string
  startedAt: string
  completedAt?: string
  events: TimelineEvent[]
}

export const useTimelineStore = defineStore('timeline', {
  state: () => ({
    events: [] as TimelineEvent[],
    sortOrder: 'desc' as TimelineSortOrder,
    filter: 'all' as TimelineFilter,
    /** When set, overrides the type filter to show only events with matching worktreeId. */
    activeWorktreeFilter: null as string | null,
    /** Current project path — needed for persistence key scoping. */
    currentProjectPath: null as string | null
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

    /** Load persisted timeline history for a project on project open. */
    async loadPersistedHistory(projectPath: string): Promise<void> {
      this.currentProjectPath = projectPath
      const key = `timeline.${projectPath}`
      try {
        const sessions = (await window.api.storeGet(key)) as TimelineRunSession[] | null
        if (!sessions || !Array.isArray(sessions)) return
        const events: TimelineEvent[] = sessions.flatMap((s) => s.events)
        this.events = events
      } catch {
        // Silently handle corrupted data — start fresh
        this.events = []
      }
    },

    /** Persist a completed agent run session to electron-store. Capped at MAX_PERSISTED_RUNS. */
    async persistCurrentRun(
      terminalId: string,
      agentLabel: string,
      worktreeId?: string
    ): Promise<void> {
      if (!this.currentProjectPath) return
      const key = `timeline.${this.currentProjectPath}`

      // Collect events for this terminal
      const runEvents = this.events.filter((e) => e.terminalId === terminalId)
      if (runEvents.length === 0) return

      const session: TimelineRunSession = {
        runId: crypto.randomUUID(),
        terminalId,
        worktreeId,
        agentLabel,
        startedAt: runEvents[0].timestamp,
        completedAt: runEvents[runEvents.length - 1].timestamp,
        events: runEvents
      }

      try {
        const existing = ((await window.api.storeGet(key)) as TimelineRunSession[] | null) ?? []
        const sessions = Array.isArray(existing) ? existing : []
        sessions.push(session)

        // Cap at MAX_PERSISTED_RUNS — remove oldest
        while (sessions.length > MAX_PERSISTED_RUNS) {
          sessions.shift()
        }

        await window.api.storeSet(key, sessions)
      } catch {
        // Persistence failure is non-fatal
      }
    },

    /** Clear all events and reset worktree filter (e.g. on project close). */
    clearPersistedHistory(): void {
      this.events = []
      this.activeWorktreeFilter = null
    }
  }
})

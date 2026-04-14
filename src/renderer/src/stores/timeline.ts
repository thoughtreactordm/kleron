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

const MAX_PERSISTED_RUNS = 50
const PERSIST_DEBOUNCE_MS = 3000

interface TimelineRunSession {
  runId: string
  terminalId: string
  worktreeId?: string
  agentLabel: string
  startedAt: string
  completedAt?: string
  events: TimelineEvent[]
}

/** Convert a project path to a safe electron-store key (no dots or backslashes). */
function timelineKey(projectPath: string): string {
  // Replace dots and backslashes/forward slashes with underscores to avoid
  // electron-store dot-notation key splitting which corrupts path-based keys.
  const safeKey = projectPath.replace(/[\\/.]/g, '_')
  return `timeline_${safeKey}`
}

// Module-level debounce timer — lives outside the store to survive reactivity
let persistTimer: ReturnType<typeof setTimeout> | null = null

export const useTimelineStore = defineStore('timeline', {
  state: () => ({
    events: [] as TimelineEvent[],
    sortOrder: 'desc' as TimelineSortOrder,
    filter: 'all' as TimelineFilter,
    /** When set, overrides the type filter to show only events with matching worktreeId. */
    activeWorktreeFilter: null as string | null,
    /** Current project path — needed for persistence key scoping. */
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
      // Eagerly schedule a debounced persist so events survive app close
      this.schedulePersist()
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

    /** Schedule a debounced persistAll call (3s after last event). */
    schedulePersist(): void {
      if (persistTimer) clearTimeout(persistTimer)
      persistTimer = setTimeout(() => {
        persistTimer = null
        this.persistAll()
      }, PERSIST_DEBOUNCE_MS)
    },

    /** Persist ALL current events grouped by terminalId into sessions. */
    async persistAll(): Promise<void> {
      if (!this.currentProjectPath) return
      const key = timelineKey(this.currentProjectPath)

      // Group events by terminalId into sessions (spread to strip reactive proxies)
      const sessionMap = new Map<string, TimelineEvent[]>()
      for (const evt of this.events) {
        const tid = evt.terminalId ?? '__global__'
        if (!sessionMap.has(tid)) sessionMap.set(tid, [])
        sessionMap.get(tid)!.push({ ...evt })
      }

      const sessions: TimelineRunSession[] = [...sessionMap.entries()].map(([tid, events]) => ({
        runId: tid,
        terminalId: tid,
        agentLabel: events[0].agentLabel ?? '',
        worktreeId: events[0].worktreeId,
        startedAt: events[0].timestamp,
        completedAt: events[events.length - 1].timestamp,
        events
      }))

      // Cap at MAX_PERSISTED_RUNS — remove oldest
      while (sessions.length > MAX_PERSISTED_RUNS) {
        sessions.shift()
      }

      try {
        await window.api.storeSet(key, sessions)
      } catch {
        // Persistence failure is non-fatal
      }
    },

    /** Immediately flush pending persist — call before app/window close.
     *  Uses synchronous IPC (sendSync) to guarantee data reaches disk before teardown. */
    flushPersist(): void {
      if (persistTimer) {
        clearTimeout(persistTimer)
        persistTimer = null
      }
      if (!this.currentProjectPath) return
      const key = timelineKey(this.currentProjectPath)

      // Build sessions from in-memory events (same logic as persistAll)
      const sessionMap = new Map<string, TimelineEvent[]>()
      for (const evt of this.events) {
        const tid = evt.terminalId ?? '__global__'
        if (!sessionMap.has(tid)) sessionMap.set(tid, [])
        sessionMap.get(tid)!.push({ ...evt })
      }

      const sessions: TimelineRunSession[] = [...sessionMap.entries()].map(([tid, events]) => ({
        runId: tid,
        terminalId: tid,
        agentLabel: events[0].agentLabel ?? '',
        worktreeId: events[0].worktreeId,
        startedAt: events[0].timestamp,
        completedAt: events[events.length - 1].timestamp,
        events
      }))

      while (sessions.length > MAX_PERSISTED_RUNS) {
        sessions.shift()
      }

      // Synchronous IPC — blocks until electron-store writes to disk
      try {
        window.api.storeSetSync(key, sessions)
      } catch {
        // Best-effort
      }
    },

    /** Load persisted timeline history for a project on project open.
     *  Flushes any pending persist for the previous project first, then
     *  clears in-memory state and loads the new project's history. */
    async loadPersistedHistory(projectPath: string): Promise<void> {
      // Flush pending writes for the previous project before switching
      if (this.currentProjectPath && this.currentProjectPath !== projectPath) {
        this.flushPersist()
      }

      // Clear all in-memory state for a clean slate
      this.events = []
      this.agentCosts = {}
      this.agentHandoffs = {}
      this.activeWorktreeFilter = null
      this.currentProjectPath = projectPath

      const key = timelineKey(projectPath)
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

    /** Persist a completed agent run session to electron-store.
     *  @deprecated Eager persistAll (called via schedulePersist from addEvent) now handles
     *  persistence. This method is kept for backward compatibility but is effectively a no-op
     *  since persistAll already covers all events including this terminal's events. */
    async persistCurrentRun(
      terminalId: string,
      agentLabel: string,
      worktreeId?: string
    ): Promise<void> {
      if (!this.currentProjectPath) return
      const key = timelineKey(this.currentProjectPath)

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

    /** Clear all events and reset filters/metadata (e.g. on project close). */
    clearPersistedHistory(): void {
      this.events = []
      this.activeWorktreeFilter = null
      this.agentCosts = {}
      this.agentHandoffs = {}
    },

    /** Clear all events from memory AND delete persisted data for the current project. */
    async clearAll(): Promise<void> {
      // Cancel any pending debounced persist
      if (persistTimer) {
        clearTimeout(persistTimer)
        persistTimer = null
      }

      this.events = []
      this.agentCosts = {}
      this.agentHandoffs = {}
      this.activeWorktreeFilter = null

      // Remove persisted data for current project
      if (this.currentProjectPath) {
        const key = timelineKey(this.currentProjectPath)
        try {
          await window.api.storeSet(key, null)
        } catch {
          // Non-fatal
        }
      }
    }
  }
})

// Register project lifecycle hooks
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useTimelineStore()
  store.flushPersist()
  store.clearPersistedHistory()
  store.currentProjectPath = null
})
lifecycle.onProjectOpen((project) => {
  const store = useTimelineStore()
  store.loadPersistedHistory(project.path)
})

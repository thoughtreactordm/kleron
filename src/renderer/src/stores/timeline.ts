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
  'terminal:opened'
]

const COMPLETE_TYPES: TimelineEventType[] = ['agent:complete', 'terminal:closed', 'review:ready']

const ERROR_TYPES: TimelineEventType[] = ['agent:error']

export const useTimelineStore = defineStore('timeline', {
  state: () => ({
    events: [] as TimelineEvent[],
    sortOrder: 'desc' as TimelineSortOrder,
    filter: 'all' as TimelineFilter
  }),

  getters: {
    filteredEvents(state): TimelineEvent[] {
      let list = [...state.events]

      if (state.filter === 'all') {
        // no type filter
      } else if (state.filter === 'running') {
        list = list.filter((e) => RUNNING_TYPES.includes(e.type))
      } else if (state.filter === 'complete') {
        list = list.filter((e) => COMPLETE_TYPES.includes(e.type))
      } else if (state.filter === 'error') {
        list = list.filter((e) => ERROR_TYPES.includes(e.type))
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
    }
  }
})

import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { useSettingsStore } from './settings'

// ── Dockview API ref ──────────────────────────────────────────────────────
// Stored outside Pinia state (class instance, not serializable).
// PanelHost sets this on dockview ready; consumers read it for direct API calls.
export const dockviewApi = shallowRef<DockviewApi | null>(null)

// ── Types ─────────────────────────────────────────────────────────────────

export type LayoutPresetName = 'Planning' | 'Building' | 'Debugging' | 'Review'

const STORAGE_KEY = 'layout-state-v1'
const PRESET_SETTINGS_KEY = 'layout.activePreset'

// ── Helpers ───────────────────────────────────────────────────────────────

function lockChatGroup(api: DockviewApi): void {
  const chat = api.getPanel('chat')
  if (!chat) return
  chat.group.header.hidden = true
}

// ── Preset builders ───────────────────────────────────────────────────────

function buildPreset(api: DockviewApi, preset: LayoutPresetName): void {
  api.clear()

  api.addPanel({
    id: 'explorer',
    component: 'explorerPanel',
    title: 'Explorer',
    tabComponent: 'panelTab'
  })
  api.addPanel({
    id: 'chat',
    component: 'chatPanel',
    title: 'Chat',
    tabComponent: 'panelTab',
    position: { direction: 'right', referencePanel: 'explorer' }
  })

  switch (preset) {
    case 'Planning':
      api.addPanel({
        id: 'markdown',
        component: 'markdownPanel',
        title: 'Markdown',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'timeline',
        component: 'timelinePanel',
        title: 'Timeline',
        tabComponent: 'panelTab',
        position: { referencePanel: 'markdown' },
        inactive: true
      })
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'below', referencePanel: 'chat' }
      })
      break

    case 'Building':
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'timeline',
        component: 'timelinePanel',
        title: 'Timeline',
        tabComponent: 'panelTab',
        position: { referencePanel: 'terminal' },
        inactive: true
      })
      break

    case 'Debugging':
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'timeline',
        component: 'timelinePanel',
        title: 'Timeline',
        tabComponent: 'panelTab',
        position: { direction: 'below', referencePanel: 'chat' }
      })
      break

    case 'Review':
      api.addPanel({
        id: 'git',
        component: 'gitPanel',
        title: 'Git',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'timeline',
        component: 'timelinePanel',
        title: 'Timeline',
        tabComponent: 'panelTab',
        position: { referencePanel: 'git' },
        inactive: true
      })
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'below', referencePanel: 'chat' }
      })
      break
  }

  lockChatGroup(api)
}

// ── Store ─────────────────────────────────────────────────────────────────

export const useLayoutStore = defineStore('layout', {
  state: () => ({
    activePreset: 'Building' as LayoutPresetName,
    savedState: null as SerializedDockview | null
  }),

  actions: {
    async hydrate(): Promise<void> {
      const settings = useSettingsStore()
      const preset = settings.get(PRESET_SETTINGS_KEY) as string
      if (preset && ['Planning', 'Building', 'Debugging', 'Review'].includes(preset)) {
        this.activePreset = preset as LayoutPresetName
      }
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        try {
          this.savedState = JSON.parse(raw) as SerializedDockview
        } catch {
          localStorage.removeItem(STORAGE_KEY)
        }
      }
    },

    buildDefaultLayout(api: DockviewApi): void {
      buildPreset(api, this.activePreset)
    },

    async applyPreset(name: LayoutPresetName): Promise<void> {
      const api = dockviewApi.value
      if (!api) return
      this.activePreset = name
      buildPreset(api, name)
      this.persistLayout()
      const settings = useSettingsStore()
      await settings.set(PRESET_SETTINGS_KEY, name)
    },

    persistLayout(): void {
      const api = dockviewApi.value
      if (!api) return
      const state = api.toJSON()
      this.savedState = state
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    }
  }
})

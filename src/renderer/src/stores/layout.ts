import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { useSettingsStore } from './settings'
import { PANEL_METADATA } from '@shared/panels'

// ── Dockview API ref ──────────────────────────────────────────────────────
// Stored outside Pinia state (class instance, not serializable).
// PanelHost sets this on dockview ready; consumers read it for direct API calls.
export const dockviewApi = shallowRef<DockviewApi | null>(null)

// ── Panel drag state ────────────────────────────────────────────────────
// Set by PanelHost during Dockview drag operations. Read by
// useWebviewScreenSwap to hide native WebContentsViews during drag.
export const isPanelDragging = ref(false)

// ── Types ─────────────────────────────────────────────────────────────────

export type LayoutPresetName = 'Planning' | 'Building' | 'Debugging' | 'Review'
export const BUILT_IN_PRESETS: LayoutPresetName[] = ['Planning', 'Building', 'Debugging', 'Review']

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
        id: 'wellbeing',
        component: 'wellbeingPanel',
        title: 'Wellbeing',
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
      api.addPanel({
        id: 'preview',
        component: 'previewPanel',
        title: 'Preview',
        tabComponent: 'panelTab',
        position: { referencePanel: 'terminal' },
        inactive: true
      })
      api.addPanel({
        id: 'insights',
        component: 'insightsPanel',
        title: 'Insights',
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
      api.addPanel({
        id: 'insights',
        component: 'insightsPanel',
        title: 'Insights',
        tabComponent: 'panelTab',
        position: { referencePanel: 'timeline' },
        inactive: true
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
        id: 'editor',
        component: 'editorPanel',
        title: 'Editor',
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
    activePreset: 'Building' as string,
    savedState: null as SerializedDockview | null
  }),

  getters: {
    isBuiltInPreset(): boolean {
      return BUILT_IN_PRESETS.includes(this.activePreset as LayoutPresetName)
    },

    customPresetNames(): string[] {
      const settings = useSettingsStore()
      const customs = settings.get('layout.customLayouts') as Record<string, unknown>
      return Object.keys(customs ?? {})
    }
  },

  actions: {
    async hydrate(): Promise<void> {
      const settings = useSettingsStore()
      const preset = settings.get(PRESET_SETTINGS_KEY) as string
      if (preset) {
        this.activePreset = preset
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
      if (BUILT_IN_PRESETS.includes(this.activePreset as LayoutPresetName)) {
        buildPreset(api, this.activePreset as LayoutPresetName)
      } else {
        this.applyCustomPreset(this.activePreset)
      }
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

    async applyCustomPreset(name: string): Promise<void> {
      const api = dockviewApi.value
      if (!api) return
      const settings = useSettingsStore()
      const customs = settings.get('layout.customLayouts') as Record<string, SerializedDockview>
      const layout = customs?.[name]
      if (!layout) return
      this.activePreset = name
      api.fromJSON(layout)
      lockChatGroup(api)
      this.persistLayout()
      await settings.set(PRESET_SETTINGS_KEY, name)
    },

    async saveCustomPreset(name: string): Promise<void> {
      const api = dockviewApi.value
      if (!api) return
      const settings = useSettingsStore()
      const existing = settings.get('layout.customLayouts') as Record<string, SerializedDockview>
      const customs = JSON.parse(
        JSON.stringify({ ...(existing ?? {}), [name]: api.toJSON() })
      ) as Record<string, SerializedDockview>
      await settings.set('layout.customLayouts', customs)
      this.activePreset = name
      await settings.set(PRESET_SETTINGS_KEY, name)
    },

    async deleteCustomPreset(name: string): Promise<void> {
      const settings = useSettingsStore()
      const customs = {
        ...((settings.get('layout.customLayouts') as Record<string, SerializedDockview>) ?? {})
      }
      delete customs[name]
      await settings.set('layout.customLayouts', customs)
      if (this.activePreset === name) {
        await this.applyPreset('Building')
      }
    },

    togglePanel(panelId: string): void {
      const api = dockviewApi.value
      if (!api) return
      const existing = api.getPanel(panelId)
      if (existing) {
        api.removePanel(existing)
      } else {
        const meta = PANEL_METADATA[panelId]
        if (meta) {
          api.addPanel({
            id: panelId,
            component: panelId + 'Panel',
            title: meta.title,
            tabComponent: 'panelTab'
          })
        }
      }
    },

    focusPanel(panelId: string): void {
      const api = dockviewApi.value
      if (!api) return
      const panel = api.getPanel(panelId)
      if (panel) {
        panel.api.setActive()
      }
    },

    ensurePanel(panelId: string): void {
      const api = dockviewApi.value
      if (!api) return
      const existing = api.getPanel(panelId)
      if (existing) {
        existing.api.setActive()
      } else {
        const meta = PANEL_METADATA[panelId]
        if (meta) {
          api.addPanel({
            id: panelId,
            component: panelId + 'Panel',
            title: meta.title,
            tabComponent: 'panelTab'
          })
        }
      }
    },

    isPanelOpen(panelId: string): boolean {
      return !!dockviewApi.value?.getPanel(panelId)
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

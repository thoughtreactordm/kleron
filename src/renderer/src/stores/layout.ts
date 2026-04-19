import { defineStore } from 'pinia'
import type { PanelSlot } from '@shared/panels'
import { useSettingsStore } from './settings'

// ── Types ──────────────────────────────────────────────────────────────────

export type LayoutPresetName = 'Planning' | 'Building' | 'Debugging' | 'Review'

export interface SlotState {
  panels: string[]
  activePanel: string | null
  collapsed: boolean
}

export type SlotMap = Record<PanelSlot, SlotState>

// ── Preset definitions ─────────────────────────────────────────────────────

function makeSlot(panels: string[], collapsed = false): SlotState {
  return { panels, activePanel: panels[0] ?? null, collapsed }
}

function makePreset(left: string[], right: string[], bottom: string[], bottomCollapsed = false): SlotMap {
  return {
    center: { panels: ['chat'], activePanel: 'chat', collapsed: false },
    left: makeSlot(left),
    right: makeSlot(right),
    bottom: makeSlot(bottom, bottomCollapsed)
  }
}

export const LAYOUT_PRESETS: Record<LayoutPresetName, SlotMap> = {
  Planning: makePreset(['explorer'], ['markdown', 'timeline'], ['terminal'], true),
  Building: makePreset(['explorer'], ['terminal', 'timeline'], []),
  Debugging: makePreset(['explorer'], ['terminal'], ['timeline']),
  Review: makePreset(['explorer'], ['git', 'timeline'], ['terminal'], true)
}

// ── Store ──────────────────────────────────────────────────────────────────

type LayoutStoreState = {
  activePreset: LayoutPresetName
  slots: SlotMap
}

export const useLayoutStore = defineStore('layout', {
  state: (): LayoutStoreState => ({
    activePreset: 'Building',
    slots: structuredClone(LAYOUT_PRESETS['Building'])
  }),

  getters: {
    panelsInSlot: (state) => (slot: PanelSlot) => state.slots[slot].panels,
    activeTabInSlot: (state) => (slot: PanelSlot) => state.slots[slot].activePanel,
    isSlotCollapsed: (state) => (slot: PanelSlot) => state.slots[slot].collapsed,
    isPanelOpen: (state) => (panelId: string) =>
      Object.values(state.slots).some((s) => s.panels.includes(panelId))
  },

  actions: {
    /** Hydrate active preset from persisted settings on app init. */
    async hydrate(): Promise<void> {
      const settings = useSettingsStore()
      const saved = settings.get('layout.activePreset') as string
      const name = saved as LayoutPresetName
      if (name in LAYOUT_PRESETS) {
        this.activePreset = name
        this.slots = structuredClone(LAYOUT_PRESETS[name])
      }
    },

    /** Switch to a named preset, resetting slot state to match. */
    async applyPreset(name: LayoutPresetName): Promise<void> {
      this.activePreset = name
      this.slots = structuredClone(LAYOUT_PRESETS[name])
      const settings = useSettingsStore()
      await settings.set('layout.activePreset', name)
    },

    /** Switch the active tab within a slot. */
    setActiveTab(slot: PanelSlot, panelId: string): void {
      if (this.slots[slot].panels.includes(panelId)) {
        this.slots[slot].activePanel = panelId
      }
    },

    /**
     * Open or close a panel in a given slot.
     * Chat (center) cannot be closed.
     */
    setPanelOpen(slot: PanelSlot, panelId: string, open: boolean): void {
      if (slot === 'center') return
      const s = this.slots[slot]
      if (open && !s.panels.includes(panelId)) {
        s.panels.push(panelId)
        s.activePanel = panelId
      } else if (!open) {
        s.panels = s.panels.filter((id) => id !== panelId)
        if (s.activePanel === panelId) {
          s.activePanel = s.panels[0] ?? null
        }
      }
    },

    /** Collapse or expand a slot (used for bottom slot in Planning/Review presets). */
    setSlotCollapsed(slot: PanelSlot, collapsed: boolean): void {
      this.slots[slot].collapsed = collapsed
    },

    /** Move a panel from one slot to another. Center slot is immutable. */
    movePanel(fromSlot: PanelSlot, toSlot: PanelSlot, panelId: string): void {
      if (fromSlot === 'center' || toSlot === 'center') return
      if (fromSlot === toSlot) return
      this.setPanelOpen(fromSlot, panelId, false)
      this.setPanelOpen(toSlot, panelId, true)
    }
  }
})

import { defineStore } from 'pinia'

export interface InsightView {
  name: string
  showOnly: string[]
  highlight: string[]
}

export const useInsightsStore = defineStore('insights', {
  state: () => ({
    activeView: null as InsightView | null,
    savedViews: [] as InsightView[],
    loading: false
  }),

  actions: {
    async init(): Promise<void> {
      const saved = await window.api.storeGet('insights.savedViews')
      if (Array.isArray(saved)) {
        this.savedViews = saved as InsightView[]
      }
    },

    activate(view: InsightView): void {
      this.activeView = view
    },

    deactivate(): void {
      this.activeView = null
    },

    async saveView(view: InsightView): Promise<void> {
      // Avoid duplicates by name
      const idx = this.savedViews.findIndex((v) => v.name === view.name)
      if (idx >= 0) {
        this.savedViews[idx] = view
      } else {
        this.savedViews.push(view)
      }
      await window.api.storeSet('insights.savedViews', this.savedViews)
    },

    async deleteView(name: string): Promise<void> {
      this.savedViews = this.savedViews.filter((v) => v.name !== name)
      await window.api.storeSet('insights.savedViews', this.savedViews)
      if (this.activeView?.name === name) {
        this.activeView = null
      }
    }
  }
})

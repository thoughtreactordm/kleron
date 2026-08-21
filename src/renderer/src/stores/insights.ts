import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface InsightView {
  name: string
  showOnly: string[]
  highlight: string[]
}

// APP-SCOPED — no project-close reset. `savedViews` is a user's global library
// of filter presets, persisted under the app-level `insights.savedViews` store
// key and meant to be available in every project. The project-scoped insight
// *data* lives in `insightsFeed`, which registers its own teardown; `activeView`
// is a transient pointer into the global library and safe to keep across a switch.
export const useInsightsStore = defineStore('insights', () => {
  const activeView = ref<InsightView | null>(null)
  const savedViews = ref<InsightView[]>([])
  const loading = ref(false)

  async function init(): Promise<void> {
    const saved = await window.api.storeGet('insights.savedViews')
    if (Array.isArray(saved)) {
      savedViews.value = saved as InsightView[]
    }
  }

  function activate(view: InsightView): void {
    activeView.value = view
  }

  function deactivate(): void {
    activeView.value = null
  }

  async function saveView(view: InsightView): Promise<void> {
    // Avoid duplicates by name
    const idx = savedViews.value.findIndex((v) => v.name === view.name)
    if (idx >= 0) {
      savedViews.value[idx] = view
    } else {
      savedViews.value.push(view)
    }
    await window.api.storeSet('insights.savedViews', savedViews.value)
  }

  async function deleteView(name: string): Promise<void> {
    savedViews.value = savedViews.value.filter((v) => v.name !== name)
    await window.api.storeSet('insights.savedViews', savedViews.value)
    if (activeView.value?.name === name) {
      activeView.value = null
    }
  }

  return {
    activeView,
    savedViews,
    loading,
    init,
    activate,
    deactivate,
    saveView,
    deleteView
  }
})

import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import type { ReviewTab } from '@renderer/types/review'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useReviewStore = defineStore('review', () => {
  const tabs = ref<ReviewTab[]>([])
  const activeTabId = ref<string | null>(null)

  const activeTab = computed(() => tabs.value.find((t) => t.id === activeTabId.value) ?? null)

  const unreviewedCount = computed(() => tabs.value.filter((t) => !t.isReviewed).length)

  function normalizePath(p: string): string {
    return p.replace(/\\/g, '/')
  }

  function hasDiff(filepath: string): boolean {
    return findTabByPath(filepath) != null
  }

  function findTabByPath(filepath: string): ReviewTab | undefined {
    const normalized = normalizePath(filepath)
    return tabs.value.find((t) => normalizePath(t.filepath) === normalized)
  }

  function openDiff(params: Omit<ReviewTab, 'id' | 'isReviewed'>): void {
    const existing = tabs.value.find((t) => t.filepath === params.filepath)
    if (existing) {
      existing.originalContent = params.originalContent
      existing.modifiedContent = params.modifiedContent
      existing.isReviewed = false
      activeTabId.value = existing.id
      return
    }
    const tab: ReviewTab = { ...params, id: crypto.randomUUID(), isReviewed: false }
    tabs.value.push(tab)
    activeTabId.value = tab.id
  }

  function closeTab(id: string): void {
    const idx = tabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return
    tabs.value.splice(idx, 1)
    if (activeTabId.value === id) {
      activeTabId.value = tabs.value[Math.max(0, idx - 1)]?.id ?? null
    }
  }

  function setActive(id: string): void {
    activeTabId.value = id
    const tab = tabs.value.find((t) => t.id === id)
    if (tab) tab.isReviewed = true
  }

  function markAllReviewed(): void {
    tabs.value.forEach((t) => (t.isReviewed = true))
  }

  /** Remove all tabs whose filepath is NOT in the keep set (normalized forward-slash paths). */
  function pruneExcept(keepPaths: Set<string>): void {
    const before = tabs.value.length
    tabs.value = tabs.value.filter((t) => keepPaths.has(normalizePath(t.filepath)))
    if (tabs.value.length !== before && activeTabId.value) {
      if (!tabs.value.find((t) => t.id === activeTabId.value)) {
        activeTabId.value = tabs.value[0]?.id ?? null
      }
    }
  }

  function clearAll(): void {
    tabs.value = []
    activeTabId.value = null
  }

  // Register project lifecycle cleanup
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    clearAll()
  })

  return {
    tabs,
    activeTabId,
    activeTab,
    unreviewedCount,
    hasDiff,
    findTabByPath,
    openDiff,
    closeTab,
    setActive,
    markAllReviewed,
    pruneExcept,
    clearAll
  }
})

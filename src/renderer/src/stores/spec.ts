import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { SpecDoc } from '../types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useSpecStore = defineStore('spec', () => {
  const tabs = ref<SpecDoc[]>([])
  const activeTabId = ref<string | null>(null)

  const activeTab = computed<SpecDoc | null>(() => {
    if (!activeTabId.value) return null
    return tabs.value.find((t) => t.id === activeTabId.value) ?? null
  })

  function getTab(id: string): SpecDoc | null {
    return tabs.value.find((t) => t.id === id) ?? null
  }

  function newDoc(): void {
    const id = crypto.randomUUID()
    const doc: SpecDoc = {
      id,
      filename: '',
      filepath: '',
      title: 'Untitled',
      isDirty: false,
      content: ''
    }
    tabs.value.push(doc)
    activeTabId.value = id
  }

  function openTab(doc: SpecDoc): void {
    // If filepath already open, just focus it
    if (doc.filepath) {
      const existing = tabs.value.find((t) => t.filepath === doc.filepath)
      if (existing) {
        activeTabId.value = existing.id
        return
      }
    }
    tabs.value.push(doc)
    activeTabId.value = doc.id
  }

  function setActive(id: string): void {
    if (tabs.value.some((t) => t.id === id)) {
      activeTabId.value = id
    }
  }

  function updateContent(id: string, content: string): void {
    const tab = tabs.value.find((t) => t.id === id)
    if (!tab) return
    tab.content = content
    tab.isDirty = true
  }

  function markSaved(id: string, filename: string, filepath: string, title: string): void {
    const tab = tabs.value.find((t) => t.id === id)
    if (!tab) return
    tab.filename = filename
    tab.filepath = filepath
    tab.title = title
    tab.isDirty = false
  }

  function closeTab(id: string): void {
    const idx = tabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return

    tabs.value.splice(idx, 1)

    if (activeTabId.value === id) {
      const next = tabs.value[idx] ?? tabs.value[idx - 1] ?? null
      activeTabId.value = next ? next.id : null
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

  return { tabs, activeTabId, activeTab, getTab, newDoc, openTab, setActive, updateContent, markSaved, closeTab, clearAll }
})

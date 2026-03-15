import { defineStore } from 'pinia'
import type * as Monaco from 'monaco-editor'
import type { CodeTab } from '../types/code'

// Editor instance registry — lives outside Pinia state to avoid Vue reactivity on DOM objects
const editorRefs = new Map<string, Monaco.editor.IStandaloneCodeEditor>()

function generateId(): string {
  return crypto.randomUUID()
}

function getTitle(filepath: string): string {
  const segments = filepath.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? filepath
}

export const useCodeStore = defineStore('code', {
  state: () => ({
    tabs: [] as CodeTab[],
    activeTabId: null as string | null
  }),

  getters: {
    activeTab(state): CodeTab | null {
      if (!state.activeTabId) return null
      return state.tabs.find((t) => t.id === state.activeTabId) ?? null
    },

    getTab: (state) => (id: string) => state.tabs.find((t) => t.id === id) ?? null
  },

  actions: {
    openFile(
      filepath: string,
      content: string,
      language: string,
      options?: { preview?: boolean }
    ): string {
      const preview = options?.preview ?? false

      // Already open as a pinned tab → just activate
      const pinnedTab = this.tabs.find((t) => t.filepath === filepath && !t.preview)
      if (pinnedTab) {
        this.activeTabId = pinnedTab.id
        return pinnedTab.id
      }

      // Already open as a preview tab
      const existingPreview = this.tabs.find((t) => t.filepath === filepath && t.preview)
      if (existingPreview) {
        if (!preview) existingPreview.preview = false
        this.activeTabId = existingPreview.id
        return existingPreview.id
      }

      // Opening as preview: replace any existing preview tab at the same position
      if (preview) {
        const idx = this.tabs.findIndex((t) => t.preview)
        if (idx !== -1) {
          const id = generateId()
          const tab: CodeTab = {
            id,
            filepath,
            title: getTitle(filepath),
            language,
            content,
            savedContent: content,
            isDirty: false,
            preview: true
          }
          this.tabs.splice(idx, 1, tab)
          this.activeTabId = id
          return id
        }
      }

      const title = getTitle(filepath)
      const id = generateId()

      const tab: CodeTab = {
        id,
        filepath,
        title,
        language,
        content,
        savedContent: content,
        isDirty: false,
        preview
      }

      this.tabs.push(tab)
      this.activeTabId = id
      return id
    },

    pinTab(tabId: string): void {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab) return
      tab.preview = false
    },

    closeTab(id: string): void {
      const idx = this.tabs.findIndex((t) => t.id === id)
      if (idx === -1) return

      this.tabs.splice(idx, 1)

      if (this.activeTabId === id) {
        const next = this.tabs[idx] ?? this.tabs[idx - 1] ?? null
        this.activeTabId = next ? next.id : null
      }
    },

    setActive(id: string): void {
      if (this.tabs.some((t) => t.id === id)) {
        this.activeTabId = id
      }
    },

    markDirty(id: string, content: string): void {
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      tab.content = content
      tab.isDirty = content !== tab.savedContent
    },

    markSaved(id: string): void {
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      tab.savedContent = tab.content
      tab.isDirty = false
    },

    registerEditor(id: string, editor: Monaco.editor.IStandaloneCodeEditor): void {
      editorRefs.set(id, editor)
    },

    unregisterEditor(id: string): void {
      editorRefs.delete(id)
    },

    applyFontOptions(fontFamily: string, fontSize: number): void {
      editorRefs.forEach((editor) => {
        editor.updateOptions({ fontFamily, fontSize })
      })
    }
  }
})

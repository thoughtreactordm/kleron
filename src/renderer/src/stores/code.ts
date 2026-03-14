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
    openFile(filepath: string, content: string, language: string): string {
      const existing = this.tabs.find((t) => t.filepath === filepath)
      if (existing) {
        this.activeTabId = existing.id
        return existing.id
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
        isDirty: false
      }

      this.tabs.push(tab)
      this.activeTabId = id
      return id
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

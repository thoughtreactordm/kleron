import { defineStore } from 'pinia'
import type * as Monaco from 'monaco-editor'
import type { CodeTab } from '../types/code'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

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
      options?: { preview?: boolean; reveal?: { line: number; column: number } }
    ): string {
      const preview = options?.preview ?? false
      const reveal = options?.reveal ?? null

      // Already open as a pinned tab → just activate
      const pinnedTab = this.tabs.find((t) => t.filepath === filepath && !t.preview)
      if (pinnedTab) {
        this.activeTabId = pinnedTab.id
        if (reveal) this.revealIn(pinnedTab.id, reveal.line, reveal.column)
        return pinnedTab.id
      }

      // Already open as a preview tab
      const existingPreview = this.tabs.find((t) => t.filepath === filepath && t.preview)
      if (existingPreview) {
        if (!preview) existingPreview.preview = false
        this.activeTabId = existingPreview.id
        if (reveal) this.revealIn(existingPreview.id, reveal.line, reveal.column)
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
            preview: true,
            pendingReveal: reveal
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
        preview,
        pendingReveal: reveal
      }

      this.tabs.push(tab)
      this.activeTabId = id
      return id
    },

    /**
     * Reveal a 1-based (line, column) position in a tab. If Monaco is already
     * registered for the tab, the reveal is applied immediately; otherwise
     * the position is stashed on `pendingReveal` and consumed by
     * `onEditorMount` when the editor mounts.
     *
     * Used by the source-jump path from Builder Mode (WS-C) so clicking an
     * editable target in the picker lands the cursor on the right line.
     */
    revealIn(tabId: string, line: number, column: number): void {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab) return
      const editor = editorRefs.get(tabId)
      if (editor) {
        editor.revealPositionInCenter({ lineNumber: line, column })
        editor.setPosition({ lineNumber: line, column })
        editor.focus()
        tab.pendingReveal = null
      } else {
        tab.pendingReveal = { line, column }
      }
    },

    /**
     * Apply and clear a tab's `pendingReveal`, if any. Called from
     * `onEditorMount` once Monaco is ready for the tab.
     *
     * The reveal is deferred to the next animation frame because Monaco
     * has not finished its initial layout pass when `onEditorMount` fires
     * — calling `revealPositionInCenter` synchronously against a zero-
     * height viewport lands the target line at the top of the editor
     * instead of the vertical center. One RAF is enough to let Monaco
     * measure; we also call `editor.layout()` first as a belt-and-
     * suspenders guarantee for cases where the container measurement
     * hasn't propagated yet.
     */
    consumePendingReveal(tabId: string): void {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab || !tab.pendingReveal) return
      const editor = editorRefs.get(tabId)
      if (!editor) return
      const { line, column } = tab.pendingReveal
      tab.pendingReveal = null
      requestAnimationFrame(() => {
        // Re-check: the editor may have been torn down between RAF schedule
        // and dispatch (tab closed, view unmounted).
        const e = editorRefs.get(tabId)
        if (!e) return
        e.layout()
        e.revealPositionInCenter({ lineNumber: line, column })
        e.setPosition({ lineNumber: line, column })
        e.focus()
      })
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
    },

    clearAll(): void {
      this.tabs = []
      this.activeTabId = null
      editorRefs.clear()
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useCodeStore()
  store.clearAll()
})

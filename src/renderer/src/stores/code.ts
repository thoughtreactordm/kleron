import { defineStore } from 'pinia'
import type * as Monaco from 'monaco-editor'
import type { CodeTab, DiffTab } from '../types/code'
import type { ContextCard } from '@shared/contextCards'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { languageFromExt } from '../utils/languageFromExt'

// Editor instance registry — lives outside Pinia state to avoid Vue reactivity on DOM objects
const editorRefs = new Map<string, Monaco.editor.IStandaloneCodeEditor>()

// Diff editor instance registry — parallel map for Monaco diff editors
const diffEditorRefs = new Map<string, Monaco.editor.IStandaloneDiffEditor>()

// Save function registry — each CodeTab registers its save callback so the menu can trigger saves
const saveFnRefs = new Map<string, () => Promise<void>>()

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
    diffTabs: [] as DiffTab[],
    activeTabId: null as string | null,
    /** 'editor' | 'diff' — which pool the active tab lives in */
    activeTabKind: 'editor' as 'editor' | 'diff'
  }),

  getters: {
    activeTab(state): CodeTab | null {
      if (!state.activeTabId || state.activeTabKind !== 'editor') return null
      return state.tabs.find((t) => t.id === state.activeTabId) ?? null
    },

    activeDiffTab(state): DiffTab | null {
      if (!state.activeTabId || state.activeTabKind !== 'diff') return null
      return state.diffTabs.find((t) => t.id === state.activeTabId) ?? null
    },

    getTab: (state) => (id: string) => state.tabs.find((t) => t.id === id) ?? null,

    getDiffTab: (state) => (id: string) => state.diffTabs.find((t) => t.id === id) ?? null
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
        this.activeTabKind = 'editor'
        if (reveal) this.revealIn(pinnedTab.id, reveal.line, reveal.column)
        return pinnedTab.id
      }

      // Already open as a preview tab
      const existingPreview = this.tabs.find((t) => t.filepath === filepath && t.preview)
      if (existingPreview) {
        if (!preview) existingPreview.preview = false
        this.activeTabId = existingPreview.id
        this.activeTabKind = 'editor'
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
          this.activeTabKind = 'editor'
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
      this.activeTabKind = 'editor'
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
        if (next) {
          this.activeTabId = next.id
          this.activeTabKind = 'editor'
        } else {
          const lastDiff = this.diffTabs[this.diffTabs.length - 1] ?? null
          this.activeTabId = lastDiff ? lastDiff.id : null
          this.activeTabKind = lastDiff ? 'diff' : 'editor'
        }
      }
    },

    setActive(id: string): void {
      if (this.tabs.some((t) => t.id === id)) {
        this.activeTabId = id
        this.activeTabKind = 'editor'
      }
    },

    markDirty(id: string, content: string): void {
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      const wasDirty = tab.isDirty
      tab.content = content
      tab.isDirty = content !== tab.savedContent
      if (tab.isDirty !== wasDirty) {
        console.log(
          `[codeStore:markDirty] id=${id} isDirty changed ${wasDirty} → ${tab.isDirty} contentLen=${content.length} savedLen=${tab.savedContent.length}`
        )
      }
    },

    markSaved(id: string, savedContent?: string): void {
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      const nextSavedContent = savedContent ?? tab.content
      const wasDirty = tab.isDirty
      tab.savedContent = nextSavedContent
      tab.isDirty = tab.content !== nextSavedContent
      console.log(
        `[codeStore:markSaved] id=${id} isDirty ${wasDirty} → ${tab.isDirty} contentMatch=${tab.content === nextSavedContent} contentLen=${tab.content.length} savedLen=${nextSavedContent.length}`
      )
    },

    registerEditor(id: string, editor: Monaco.editor.IStandaloneCodeEditor): void {
      editorRefs.set(id, editor)
    },

    unregisterEditor(id: string): void {
      editorRefs.delete(id)
    },

    registerSaveFn(id: string, fn: () => Promise<void>): void {
      saveFnRefs.set(id, fn)
    },

    unregisterSaveFn(id: string): void {
      saveFnRefs.delete(id)
    },

    async saveActiveTab(): Promise<void> {
      console.log(
        `[codeStore:saveActiveTab] activeTabId=${this.activeTabId} kind=${this.activeTabKind} hasSaveFn=${this.activeTabId ? saveFnRefs.has(this.activeTabId) : false}`
      )
      if (!this.activeTabId || this.activeTabKind !== 'editor') return
      const fn = saveFnRefs.get(this.activeTabId)
      if (fn) await fn()
    },

    async saveAllDirty(): Promise<void> {
      const dirtyIds = this.tabs.filter((t) => t.isDirty).map((t) => t.id)
      await Promise.all(
        dirtyIds.map((id) => {
          const fn = saveFnRefs.get(id)
          return fn ? fn() : Promise.resolve()
        })
      )
    },

    applyFontOptions(fontFamily: string, fontSize: number): void {
      editorRefs.forEach((editor) => {
        editor.updateOptions({ fontFamily, fontSize })
      })
    },

    /**
     * Open a diff tab showing `original` vs `modified` content for `filepath`.
     * If a diff tab for the same filepath already exists it is reused (content
     * updated in-place). Pass `readOnly: false` for agent-proposed-change flows
     * where the user can edit the modified side.
     */
    openDiff(
      filepath: string,
      original: string,
      modified: string,
      options?: { readOnly?: boolean }
    ): string {
      const readOnly = options?.readOnly ?? true
      const existing = this.diffTabs.find((t) => t.filepath === filepath)
      if (existing) {
        existing.original = original
        existing.modified = modified
        existing.readOnly = readOnly
        this.activeTabId = existing.id
        this.activeTabKind = 'diff'
        return existing.id
      }

      const id = generateId()
      const tab: DiffTab = {
        id,
        kind: 'diff',
        filepath,
        title: getTitle(filepath),
        language: languageFromExt(filepath),
        original,
        modified,
        readOnly
      }
      this.diffTabs.push(tab)
      this.activeTabId = id
      this.activeTabKind = 'diff'
      return id
    },

    closeDiffTab(id: string): void {
      const idx = this.diffTabs.findIndex((t) => t.id === id)
      if (idx === -1) return
      this.diffTabs.splice(idx, 1)
      diffEditorRefs.delete(id)

      if (this.activeTabId === id) {
        // Fall back to the adjacent diff tab, then to the last regular editor tab
        const nextDiff = this.diffTabs[idx] ?? this.diffTabs[idx - 1]
        if (nextDiff) {
          this.activeTabId = nextDiff.id
          this.activeTabKind = 'diff'
        } else {
          const lastEditor = this.tabs[this.tabs.length - 1] ?? null
          this.activeTabId = lastEditor ? lastEditor.id : null
          this.activeTabKind = 'editor'
        }
      }
    },

    setActiveDiff(id: string): void {
      if (this.diffTabs.some((t) => t.id === id)) {
        this.activeTabId = id
        this.activeTabKind = 'diff'
      }
    },

    registerDiffEditor(id: string, editor: Monaco.editor.IStandaloneDiffEditor): void {
      diffEditorRefs.set(id, editor)
    },

    unregisterDiffEditor(id: string): void {
      diffEditorRefs.delete(id)
    },

    getActiveEditorInstance(): Monaco.editor.IStandaloneCodeEditor | null {
      if (!this.activeTabId || this.activeTabKind !== 'editor') return null
      return editorRefs.get(this.activeTabId) ?? null
    },

    getActiveSelectionCard(): ContextCard | null {
      if (!this.activeTabId || this.activeTabKind !== 'editor') return null
      const tab = this.tabs.find((t) => t.id === this.activeTabId)
      if (!tab) return null
      const editor = editorRefs.get(this.activeTabId)
      if (!editor) return null
      const selection = editor.getSelection()
      const model = editor.getModel()
      if (!selection || selection.isEmpty() || !model) return null
      const text = model.getValueInRange(selection)
      if (!text) return null
      const fileName = tab.filepath.split(/[/\\]/).pop() ?? tab.filepath
      return {
        id: crypto.randomUUID(),
        type: 'code-selection',
        title: `${fileName}:${selection.startLineNumber}–${selection.endLineNumber}`,
        summary: text.slice(0, 100),
        content: text,
        preview: text.slice(0, 300),
        source: {
          panelId: 'editor',
          metadata: {
            filePath: tab.filepath,
            startLine: selection.startLineNumber,
            endLine: selection.endLineNumber,
            language: tab.language
          }
        },
        pinned: true,
        createdAt: Date.now()
      }
    },

    clearAll(): void {
      this.tabs = []
      this.diffTabs = []
      this.activeTabId = null
      this.activeTabKind = 'editor'
      editorRefs.clear()
      diffEditorRefs.clear()
      saveFnRefs.clear()
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useCodeStore()
  store.clearAll()
})

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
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

export const useCodeStore = defineStore('code', () => {
  const tabs = ref<CodeTab[]>([])
  const diffTabs = ref<DiffTab[]>([])
  const activeTabId = ref<string | null>(null)
  /** 'editor' | 'diff' — which pool the active tab lives in */
  const activeTabKind = ref<'editor' | 'diff'>('editor')

  const activeTab = computed<CodeTab | null>(() => {
    if (!activeTabId.value || activeTabKind.value !== 'editor') return null
    return tabs.value.find((t) => t.id === activeTabId.value) ?? null
  })

  const activeDiffTab = computed<DiffTab | null>(() => {
    if (!activeTabId.value || activeTabKind.value !== 'diff') return null
    return diffTabs.value.find((t) => t.id === activeTabId.value) ?? null
  })

  function getTab(id: string): CodeTab | null {
    return tabs.value.find((t) => t.id === id) ?? null
  }

  function getDiffTab(id: string): DiffTab | null {
    return diffTabs.value.find((t) => t.id === id) ?? null
  }

  function openFile(
    filepath: string,
    content: string,
    language: string,
    options?: { preview?: boolean; reveal?: { line: number; column: number } }
  ): string {
    const preview = options?.preview ?? false
    const reveal = options?.reveal ?? null

    // Already open as a pinned tab → just activate
    const pinnedTab = tabs.value.find((t) => t.filepath === filepath && !t.preview)
    if (pinnedTab) {
      activeTabId.value = pinnedTab.id
      activeTabKind.value = 'editor'
      if (reveal) revealIn(pinnedTab.id, reveal.line, reveal.column)
      return pinnedTab.id
    }

    // Already open as a preview tab
    const existingPreview = tabs.value.find((t) => t.filepath === filepath && t.preview)
    if (existingPreview) {
      if (!preview) existingPreview.preview = false
      activeTabId.value = existingPreview.id
      activeTabKind.value = 'editor'
      if (reveal) revealIn(existingPreview.id, reveal.line, reveal.column)
      return existingPreview.id
    }

    // Opening as preview: replace any existing preview tab at the same position
    if (preview) {
      const idx = tabs.value.findIndex((t) => t.preview)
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
        tabs.value.splice(idx, 1, tab)
        activeTabId.value = id
        activeTabKind.value = 'editor'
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

    tabs.value.push(tab)
    activeTabId.value = id
    activeTabKind.value = 'editor'
    return id
  }

  /**
   * Reveal a 1-based (line, column) position in a tab. If Monaco is already
   * registered for the tab, the reveal is applied immediately; otherwise
   * the position is stashed on `pendingReveal` and consumed by
   * `onEditorMount` when the editor mounts.
   *
   * Used by the source-jump path from Preview Mode (WS-C) so clicking an
   * editable target in the picker lands the cursor on the right line.
   */
  function revealIn(tabId: string, line: number, column: number): void {
    const tab = tabs.value.find((t) => t.id === tabId)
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
  }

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
  function consumePendingReveal(tabId: string): void {
    const tab = tabs.value.find((t) => t.id === tabId)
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
  }

  function pinTab(tabId: string): void {
    const tab = tabs.value.find((t) => t.id === tabId)
    if (!tab) return
    tab.preview = false
  }

  function closeTab(id: string): void {
    const idx = tabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return

    tabs.value.splice(idx, 1)

    if (activeTabId.value === id) {
      const next = tabs.value[idx] ?? tabs.value[idx - 1] ?? null
      if (next) {
        activeTabId.value = next.id
        activeTabKind.value = 'editor'
      } else {
        const lastDiff = diffTabs.value[diffTabs.value.length - 1] ?? null
        activeTabId.value = lastDiff ? lastDiff.id : null
        activeTabKind.value = lastDiff ? 'diff' : 'editor'
      }
    }
  }

  function setActive(id: string): void {
    if (tabs.value.some((t) => t.id === id)) {
      activeTabId.value = id
      activeTabKind.value = 'editor'
    }
  }

  function markDirty(id: string, content: string): void {
    const tab = tabs.value.find((t) => t.id === id)
    if (!tab) return
    tab.content = content
    tab.isDirty = content !== tab.savedContent
  }

  function markSaved(id: string, savedContent?: string): void {
    const tab = tabs.value.find((t) => t.id === id)
    if (!tab) return
    const nextSavedContent = savedContent ?? tab.content
    tab.savedContent = nextSavedContent
    tab.isDirty = tab.content !== nextSavedContent
  }

  function registerEditor(id: string, editor: Monaco.editor.IStandaloneCodeEditor): void {
    editorRefs.set(id, editor)
  }

  function unregisterEditor(id: string): void {
    editorRefs.delete(id)
  }

  function registerSaveFn(id: string, fn: () => Promise<void>): void {
    saveFnRefs.set(id, fn)
  }

  function unregisterSaveFn(id: string): void {
    saveFnRefs.delete(id)
  }

  async function saveActiveTab(): Promise<void> {
    if (!activeTabId.value || activeTabKind.value !== 'editor') return
    const fn = saveFnRefs.get(activeTabId.value)
    if (fn) await fn()
  }

  async function saveAllDirty(): Promise<void> {
    const dirtyIds = tabs.value.filter((t) => t.isDirty).map((t) => t.id)
    await Promise.all(
      dirtyIds.map((id) => {
        const fn = saveFnRefs.get(id)
        return fn ? fn() : Promise.resolve()
      })
    )
  }

  function applyFontOptions(fontFamily: string, fontSize: number): void {
    editorRefs.forEach((editor) => {
      editor.updateOptions({ fontFamily, fontSize })
    })
  }

  /**
   * Open a diff tab showing `original` vs `modified` content for `filepath`.
   * If a diff tab for the same filepath already exists it is reused (content
   * updated in-place). Pass `readOnly: false` for agent-proposed-change flows
   * where the user can edit the modified side.
   */
  function openDiff(
    filepath: string,
    original: string,
    modified: string,
    options?: { readOnly?: boolean }
  ): string {
    const readOnly = options?.readOnly ?? true
    const existing = diffTabs.value.find((t) => t.filepath === filepath)
    if (existing) {
      existing.original = original
      existing.modified = modified
      existing.readOnly = readOnly
      activeTabId.value = existing.id
      activeTabKind.value = 'diff'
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
    diffTabs.value.push(tab)
    activeTabId.value = id
    activeTabKind.value = 'diff'
    return id
  }

  function closeDiffTab(id: string): void {
    const idx = diffTabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return
    diffTabs.value.splice(idx, 1)
    diffEditorRefs.delete(id)

    if (activeTabId.value === id) {
      // Fall back to the adjacent diff tab, then to the last regular editor tab
      const nextDiff = diffTabs.value[idx] ?? diffTabs.value[idx - 1]
      if (nextDiff) {
        activeTabId.value = nextDiff.id
        activeTabKind.value = 'diff'
      } else {
        const lastEditor = tabs.value[tabs.value.length - 1] ?? null
        activeTabId.value = lastEditor ? lastEditor.id : null
        activeTabKind.value = 'editor'
      }
    }
  }

  function setActiveDiff(id: string): void {
    if (diffTabs.value.some((t) => t.id === id)) {
      activeTabId.value = id
      activeTabKind.value = 'diff'
    }
  }

  function registerDiffEditor(id: string, editor: Monaco.editor.IStandaloneDiffEditor): void {
    diffEditorRefs.set(id, editor)
  }

  function unregisterDiffEditor(id: string): void {
    diffEditorRefs.delete(id)
  }

  function getActiveEditorInstance(): Monaco.editor.IStandaloneCodeEditor | null {
    if (!activeTabId.value || activeTabKind.value !== 'editor') return null
    return editorRefs.get(activeTabId.value) ?? null
  }

  /**
   * Focus the active editor and run one of Monaco's built-in actions by id
   * (e.g. `editor.action.revealDefinition`). Used by the Go menu to surface
   * code navigation. No-op when no editor tab is active or the action is
   * unavailable for the current model.
   */
  function runEditorAction(actionId: string): void {
    const editor = getActiveEditorInstance()
    if (!editor) return
    editor.focus()
    void editor.getAction(actionId)?.run()
  }

  /**
   * True when the active editor tab's Monaco instance currently holds text
   * focus. Used to gate global editor-navigation shortcuts so they only fire
   * while you're actually in the editor (and otherwise pass through).
   */
  function activeEditorHasFocus(): boolean {
    const editor = getActiveEditorInstance()
    return !!editor && editor.hasTextFocus()
  }

  function getActiveSelectionCard(): ContextCard | null {
    if (!activeTabId.value || activeTabKind.value !== 'editor') return null
    const tab = tabs.value.find((t) => t.id === activeTabId.value)
    if (!tab) return null
    const editor = editorRefs.get(activeTabId.value)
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
  }

  function clearAll(): void {
    tabs.value = []
    diffTabs.value = []
    activeTabId.value = null
    activeTabKind.value = 'editor'
    editorRefs.clear()
    diffEditorRefs.clear()
    saveFnRefs.clear()
  }

  return {
    tabs,
    diffTabs,
    activeTabId,
    activeTabKind,
    activeTab,
    activeDiffTab,
    getTab,
    getDiffTab,
    openFile,
    revealIn,
    consumePendingReveal,
    pinTab,
    closeTab,
    setActive,
    markDirty,
    markSaved,
    registerEditor,
    unregisterEditor,
    registerSaveFn,
    unregisterSaveFn,
    saveActiveTab,
    saveAllDirty,
    applyFontOptions,
    openDiff,
    closeDiffTab,
    setActiveDiff,
    registerDiffEditor,
    unregisterDiffEditor,
    getActiveEditorInstance,
    runEditorAction,
    activeEditorHasFocus,
    getActiveSelectionCard,
    clearAll
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useCodeStore()
  store.clearAll()
})

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type * as Monaco from 'monaco-editor'
import type { CodeTab, DiffTab, EditorInstance } from '../types/code'
import type { ContextCard } from '@shared/contextCards'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { languageFromExt } from '../utils/languageFromExt'

// Editor instance registry — lives outside Pinia state to avoid Vue reactivity on DOM objects
const editorRefs = new Map<string, Monaco.editor.IStandaloneCodeEditor>()

// Diff editor instance registry — parallel map for Monaco diff editors
const diffEditorRefs = new Map<string, Monaco.editor.IStandaloneDiffEditor>()

// Save function registry — each CodeTab registers its save callback so the menu can trigger saves
const saveFnRefs = new Map<string, () => Promise<void>>()

export const PRIMARY_EDITOR_INSTANCE_ID = 'editor'

function generateId(): string {
  return crypto.randomUUID()
}

function getTitle(filepath: string): string {
  const segments = filepath.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? filepath
}

export const useCodeStore = defineStore('code', () => {
  const instances = ref<EditorInstance[]>([])
  const activeInstanceId = ref<string>(PRIMARY_EDITOR_INSTANCE_ID)

  // ── Instance helpers ──────────────────────────────────────────────────

  function getInstance(id: string): EditorInstance | undefined {
    return instances.value.find((i) => i.id === id)
  }

  function ensureInstance(id: string): EditorInstance {
    let inst = getInstance(id)
    if (!inst) {
      instances.value.push({
        id,
        tabs: [],
        diffTabs: [],
        activeTabId: null,
        activeTabKind: 'editor'
      })
      inst = getInstance(id)!
    }
    return inst
  }

  function removeInstance(id: string): void {
    const inst = getInstance(id)
    if (!inst) return
    for (const tab of inst.tabs) {
      editorRefs.delete(tab.id)
      saveFnRefs.delete(tab.id)
    }
    for (const tab of inst.diffTabs) {
      diffEditorRefs.delete(tab.id)
    }
    instances.value = instances.value.filter((i) => i.id !== id)
    if (activeInstanceId.value === id) {
      activeInstanceId.value = PRIMARY_EDITOR_INSTANCE_ID
    }
  }

  function findInstanceOfTab(tabId: string): EditorInstance | undefined {
    return instances.value.find(
      (i) => i.tabs.some((t) => t.id === tabId) || i.diffTabs.some((t) => t.id === tabId)
    )
  }

  function findTabAcrossInstances(
    filepath: string
  ): { instance: EditorInstance; tab: CodeTab } | null {
    for (const inst of instances.value) {
      const tab = inst.tabs.find((t) => t.filepath === filepath)
      if (tab) return { instance: inst, tab }
    }
    return null
  }

  function setActiveInstance(id: string): void {
    activeInstanceId.value = id
  }

  function resolveInstance(instanceId?: string): EditorInstance {
    return ensureInstance(instanceId ?? activeInstanceId.value)
  }

  // ── Backward-compatible sugar (delegates to active instance) ────────

  const tabs = computed<CodeTab[]>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.tabs : []
  })

  const diffTabs = computed<DiffTab[]>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.diffTabs : []
  })

  const activeTabId = computed<string | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.activeTabId : null
  })

  const activeTabKind = computed<'editor' | 'diff'>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.activeTabKind : 'editor'
  })

  const activeTab = computed<CodeTab | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return null
    return inst.tabs.find((t) => t.id === inst.activeTabId) ?? null
  })

  const activeDiffTab = computed<DiffTab | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'diff') return null
    return inst.diffTabs.find((t) => t.id === inst.activeTabId) ?? null
  })

  // ── Tab lookups (cross-instance) ────────────────────────────────────

  function getTab(id: string): CodeTab | null {
    for (const inst of instances.value) {
      const tab = inst.tabs.find((t) => t.id === id)
      if (tab) return tab
    }
    return null
  }

  function getDiffTab(id: string): DiffTab | null {
    for (const inst of instances.value) {
      const tab = inst.diffTabs.find((t) => t.id === id)
      if (tab) return tab
    }
    return null
  }

  // ── File / tab operations ───────────────────────────────────────────

  function openFile(
    filepath: string,
    content: string,
    language: string,
    options?: {
      preview?: boolean
      reveal?: { line: number; column: number }
      instanceId?: string
    }
  ): string {
    const preview = options?.preview ?? false
    const reveal = options?.reveal ?? null

    // Cross-instance dedup: if the file is already open anywhere, focus it
    const existing = findTabAcrossInstances(filepath)
    if (existing) {
      if (!existing.tab.preview) {
        activeInstanceId.value = existing.instance.id
        existing.instance.activeTabId = existing.tab.id
        existing.instance.activeTabKind = 'editor'
        if (reveal) revealIn(existing.tab.id, reveal.line, reveal.column)
        return existing.tab.id
      }
      // Preview tab in another instance — promote if opening as pinned
      if (!preview) existing.tab.preview = false
      activeInstanceId.value = existing.instance.id
      existing.instance.activeTabId = existing.tab.id
      existing.instance.activeTabKind = 'editor'
      if (reveal) revealIn(existing.tab.id, reveal.line, reveal.column)
      return existing.tab.id
    }

    const inst = resolveInstance(options?.instanceId)

    // Opening as preview: replace any existing preview tab in this instance
    if (preview) {
      const idx = inst.tabs.findIndex((t) => t.preview)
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
        inst.tabs.splice(idx, 1, tab)
        inst.activeTabId = id
        inst.activeTabKind = 'editor'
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

    inst.tabs.push(tab)
    inst.activeTabId = id
    inst.activeTabKind = 'editor'
    return id
  }

  function revealIn(tabId: string, line: number, column: number): void {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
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

  function consumePendingReveal(tabId: string): void {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
    if (!tab || !tab.pendingReveal) return
    const editor = editorRefs.get(tabId)
    if (!editor) return
    const { line, column } = tab.pendingReveal
    tab.pendingReveal = null
    requestAnimationFrame(() => {
      const e = editorRefs.get(tabId)
      if (!e) return
      e.layout()
      e.revealPositionInCenter({ lineNumber: line, column })
      e.setPosition({ lineNumber: line, column })
      e.focus()
    })
  }

  function pinTab(tabId: string): void {
    const tab = getTab(tabId)
    if (!tab) return
    tab.preview = false
  }

  function closeTab(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    const idx = inst.tabs.findIndex((t) => t.id === id)
    if (idx === -1) return

    inst.tabs.splice(idx, 1)
    editorRefs.delete(id)
    saveFnRefs.delete(id)

    if (inst.activeTabId === id) {
      const next = inst.tabs[idx] ?? inst.tabs[idx - 1] ?? null
      if (next) {
        inst.activeTabId = next.id
        inst.activeTabKind = 'editor'
      } else {
        const lastDiff = inst.diffTabs[inst.diffTabs.length - 1] ?? null
        inst.activeTabId = lastDiff ? lastDiff.id : null
        inst.activeTabKind = lastDiff ? 'diff' : 'editor'
      }
    }
  }

  function setActive(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    if (inst.tabs.some((t) => t.id === id)) {
      inst.activeTabId = id
      inst.activeTabKind = 'editor'
      activeInstanceId.value = inst.id
    }
  }

  function markDirty(id: string, content: string): void {
    const tab = getTab(id)
    if (!tab) return
    tab.content = content
    tab.isDirty = content !== tab.savedContent
  }

  function markSaved(id: string, savedContent?: string): void {
    const tab = getTab(id)
    if (!tab) return
    const nextSavedContent = savedContent ?? tab.content
    tab.savedContent = nextSavedContent
    tab.isDirty = tab.content !== nextSavedContent
  }

  // ── Editor / save-fn registries (keyed by tab id, instance-agnostic) ─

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
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return
    const fn = saveFnRefs.get(inst.activeTabId)
    if (fn) await fn()
  }

  async function saveAllDirty(): Promise<void> {
    const dirtyIds: string[] = []
    for (const inst of instances.value) {
      for (const tab of inst.tabs) {
        if (tab.isDirty) dirtyIds.push(tab.id)
      }
    }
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

  // ── Diff operations ─────────────────────────────────────────────────

  function openDiff(
    filepath: string,
    original: string,
    modified: string,
    options?: { readOnly?: boolean; instanceId?: string }
  ): string {
    const readOnly = options?.readOnly ?? true
    const inst = resolveInstance(options?.instanceId)

    const existing = inst.diffTabs.find((t) => t.filepath === filepath)
    if (existing) {
      existing.original = original
      existing.modified = modified
      existing.readOnly = readOnly
      inst.activeTabId = existing.id
      inst.activeTabKind = 'diff'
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
    inst.diffTabs.push(tab)
    inst.activeTabId = id
    inst.activeTabKind = 'diff'
    return id
  }

  function closeDiffTab(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    const idx = inst.diffTabs.findIndex((t) => t.id === id)
    if (idx === -1) return
    inst.diffTabs.splice(idx, 1)
    diffEditorRefs.delete(id)

    if (inst.activeTabId === id) {
      const nextDiff = inst.diffTabs[idx] ?? inst.diffTabs[idx - 1]
      if (nextDiff) {
        inst.activeTabId = nextDiff.id
        inst.activeTabKind = 'diff'
      } else {
        const lastEditor = inst.tabs[inst.tabs.length - 1] ?? null
        inst.activeTabId = lastEditor ? lastEditor.id : null
        inst.activeTabKind = 'editor'
      }
    }
  }

  function setActiveDiff(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    if (inst.diffTabs.some((t) => t.id === id)) {
      inst.activeTabId = id
      inst.activeTabKind = 'diff'
      activeInstanceId.value = inst.id
    }
  }

  function registerDiffEditor(id: string, editor: Monaco.editor.IStandaloneDiffEditor): void {
    diffEditorRefs.set(id, editor)
  }

  function unregisterDiffEditor(id: string): void {
    diffEditorRefs.delete(id)
  }

  // ── Global editor operations (active instance) ──────────────────────

  function getActiveEditorInstance(): Monaco.editor.IStandaloneCodeEditor | null {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return null
    return editorRefs.get(inst.activeTabId) ?? null
  }

  function runEditorAction(actionId: string): void {
    const editor = getActiveEditorInstance()
    if (!editor) return
    editor.focus()
    void editor.getAction(actionId)?.run()
  }

  function activeEditorHasFocus(): boolean {
    const editor = getActiveEditorInstance()
    return !!editor && editor.hasTextFocus()
  }

  function getActiveSelectionCard(): ContextCard | null {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return null
    const tab = inst.tabs.find((t) => t.id === inst.activeTabId)
    if (!tab) return null
    const editor = editorRefs.get(inst.activeTabId)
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
        panelId: inst.id,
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

  // ── Cross-instance tab movement ─────────────────────────────────────

  function moveTabToInstance(tabId: string, toInstanceId: string): void {
    const fromInst = findInstanceOfTab(tabId)
    if (!fromInst) return
    const toInst = ensureInstance(toInstanceId)
    if (fromInst.id === toInst.id) return

    const tabIdx = fromInst.tabs.findIndex((t) => t.id === tabId)
    if (tabIdx !== -1) {
      const [tab] = fromInst.tabs.splice(tabIdx, 1)
      toInst.tabs.push(tab)
      if (fromInst.activeTabId === tabId) {
        const next = fromInst.tabs[tabIdx] ?? fromInst.tabs[tabIdx - 1] ?? null
        if (next) {
          fromInst.activeTabId = next.id
          fromInst.activeTabKind = 'editor'
        } else {
          const lastDiff = fromInst.diffTabs[fromInst.diffTabs.length - 1] ?? null
          fromInst.activeTabId = lastDiff ? lastDiff.id : null
          fromInst.activeTabKind = lastDiff ? 'diff' : 'editor'
        }
      }
      toInst.activeTabId = tab.id
      toInst.activeTabKind = 'editor'
      return
    }

    const diffIdx = fromInst.diffTabs.findIndex((t) => t.id === tabId)
    if (diffIdx !== -1) {
      const [tab] = fromInst.diffTabs.splice(diffIdx, 1)
      toInst.diffTabs.push(tab)
      if (fromInst.activeTabId === tabId) {
        const nextDiff = fromInst.diffTabs[diffIdx] ?? fromInst.diffTabs[diffIdx - 1]
        if (nextDiff) {
          fromInst.activeTabId = nextDiff.id
          fromInst.activeTabKind = 'diff'
        } else {
          const lastEditor = fromInst.tabs[fromInst.tabs.length - 1] ?? null
          fromInst.activeTabId = lastEditor ? lastEditor.id : null
          fromInst.activeTabKind = 'editor'
        }
      }
      toInst.activeTabId = tab.id
      toInst.activeTabKind = 'diff'
    }
  }

  // ── Lifecycle ───────────────────────────────────────────────────────

  function clearAll(): void {
    instances.value = []
    activeInstanceId.value = PRIMARY_EDITOR_INSTANCE_ID
    editorRefs.clear()
    diffEditorRefs.clear()
    saveFnRefs.clear()
  }

  return {
    // Instance management
    instances,
    activeInstanceId,
    getInstance,
    ensureInstance,
    removeInstance,
    findInstanceOfTab,
    findTabAcrossInstances,
    setActiveInstance,
    moveTabToInstance,

    // Backward-compatible sugar (delegates to active instance)
    tabs,
    diffTabs,
    activeTabId,
    activeTabKind,
    activeTab,
    activeDiffTab,

    // Tab operations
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

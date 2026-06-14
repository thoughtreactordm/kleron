import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { WikiTab, WikiMode } from '../types/wiki'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { useSettingsStore } from './settings'
import { useAppStore } from './app'
import { WIKI_DIR } from '@shared/wiki'

/** Max wiki docs remembered in the per-project "recently visited" list. */
const MAX_RECENTS = 10

/** Filename base (no directory, no `.md`) for a tab title fallback. */
function filenameBase(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/')
  const name = parts[parts.length - 1] || 'Untitled'
  return name.replace(/\.md$/i, '')
}

// Per-tab save handlers registered by the active edit view (B3). Kept outside
// reactive state — these are imperative callbacks, not data. The WikiPanel
// dirty-navigation guard calls `runSave(tabId)` before discarding a tab's
// in-flight edits.
const saveHandlers = new Map<string, () => Promise<void>>()

// Per-tab in-flight editor content. WikiPanel only mounts the active tab's
// view, so an unsaved doc's text would be lost when its edit view unmounts on a
// tab switch — most visibly a new "Untitled" doc, whose body lives nowhere on
// disk yet. The edit view writes its draft here on every change and restores it
// on remount; entries are cleared once the edit is saved or its path changes.
const draftContents = new Map<string, string>()

/**
 * WikiPanel state (B1) — browser-style tabs with per-tab back/forward history
 * over every `.kleron/` markdown file. The read view (B2) and edit view (B3)
 * build on the public surface below; see `src/renderer/src/types/wiki.ts` and
 * `docs/pkm/orchestration.md` for the B1↔B2/B3 contract.
 */
export const useWikiStore = defineStore('wiki', () => {
  const tabs = ref<WikiTab[]>([])
  const activeTabId = ref<string | null>(null)
  const settingsStore = useSettingsStore()
  const appStore = useAppStore()

  // ── Recently-visited wiki docs (per project, persisted) ────────────────────
  // A newest-first list of vault-relative wiki doc NAMES (no `.md`). Names — not
  // titles — are stored so the list survives renames/title edits; the empty
  // state resolves the display title at render time. Persisted to localStorage,
  // keyed by project path, so it survives reloads and stays project-scoped.
  const recents = ref<string[]>([])

  function recentsKey(): string | null {
    const path = appStore.currentProject?.path
    return path ? `kleron-wiki-recents:${path}` : null
  }

  function loadRecents(): void {
    const key = recentsKey()
    if (!key) {
      recents.value = []
      return
    }
    try {
      const raw = localStorage.getItem(key)
      const parsed = raw ? JSON.parse(raw) : []
      recents.value = Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'string') : []
    } catch {
      recents.value = []
    }
  }

  function persistRecents(): void {
    const key = recentsKey()
    if (key) localStorage.setItem(key, JSON.stringify(recents.value))
  }

  /**
   * Record a visit to whatever wiki doc an absolute `path` points at. No-op for
   * empty paths (unsaved new docs) and for non-wiki files (e.g. kanban cards
   * under `.kleron/board/`), so the recents list stays wiki-only.
   */
  function recordVisit(path: string): void {
    if (!path) return
    const marker = `/${WIKI_DIR}/`
    const idx = path.replace(/\\/g, '/').indexOf(marker)
    if (idx === -1) return
    const name = path
      .replace(/\\/g, '/')
      .slice(idx + marker.length)
      .replace(/\.md$/i, '')
    if (!name) return
    recents.value = [name, ...recents.value.filter((n) => n !== name)].slice(0, MAX_RECENTS)
    persistRecents()
  }

  const activeTab = computed<WikiTab | null>(() =>
    activeTabId.value ? (tabs.value.find((t) => t.id === activeTabId.value) ?? null) : null
  )

  const hasDirtyTabs = computed(() => tabs.value.some((t) => t.isDirty))

  /** Absolute path of the entry a tab is currently showing (`''` for a new doc). */
  function currentPath(tab: WikiTab): string {
    return tab.history[tab.historyIndex] ?? ''
  }

  /** Path the active tab is showing (`''` when no tab / unsaved new doc). */
  const activePath = computed(() => (activeTab.value ? currentPath(activeTab.value) : ''))

  function defaultMode(): WikiMode {
    return (settingsStore.get('wiki.defaultMode') as WikiMode) ?? 'read'
  }

  function getTab(id: string): WikiTab | null {
    return tabs.value.find((t) => t.id === id) ?? null
  }

  /** The tab whose CURRENT entry shows `path` (drives reuse-on-open). */
  function findByPath(path: string): WikiTab | null {
    return tabs.value.find((t) => currentPath(t) === path) ?? null
  }

  function setActive(id: string): void {
    if (tabs.value.some((t) => t.id === id)) activeTabId.value = id
  }

  /**
   * Open `path`: focus an existing tab already showing it, else spawn a new
   * one. Returns the (possibly reused) tab id.
   */
  function openTab(opts: { path: string; title?: string; mode?: WikiMode }): string {
    const existing = findByPath(opts.path)
    if (existing) {
      if (opts.mode) existing.mode = opts.mode
      activeTabId.value = existing.id
      recordVisit(opts.path)
      return existing.id
    }
    return pushTab(opts.path, opts.title, opts.mode)
  }

  /** Open `path` in a brand-new tab, never reusing (ctrl-click on a wikilink). */
  function openInNewTab(opts: { path: string; title?: string; mode?: WikiMode }): string {
    return pushTab(opts.path, opts.title, opts.mode)
  }

  function pushTab(path: string, title?: string, mode?: WikiMode): string {
    const id = crypto.randomUUID()
    tabs.value.push({
      id,
      title: title ?? filenameBase(path),
      history: [path],
      historyIndex: 0,
      mode: mode ?? defaultMode(),
      isDirty: false
    })
    activeTabId.value = id
    recordVisit(path)
    return id
  }

  /**
   * Create an unsaved doc tab in edit mode. The current path is empty until B3
   * assigns one on first save.
   */
  function newDoc(): string {
    const id = crypto.randomUUID()
    tabs.value.push({
      id,
      title: 'Untitled',
      history: [''],
      historyIndex: 0,
      mode: 'edit',
      isDirty: false
    })
    activeTabId.value = id
    return id
  }

  /**
   * Navigate a tab to `path`, pushing onto its history and truncating any
   * forward entries. No-op when the tab already shows `path`. Callers must
   * resolve dirty edits (prompt save/discard) before navigating.
   */
  function navigate(tabId: string, path: string, title?: string): void {
    const tab = getTab(tabId)
    if (!tab) return
    if (currentPath(tab) === path) return
    tab.history.splice(tab.historyIndex + 1)
    tab.history.push(path)
    tab.historyIndex = tab.history.length - 1
    tab.title = title ?? filenameBase(path)
    tab.isDirty = false
    draftContents.delete(tabId)
    recordVisit(path)
  }

  /**
   * Replace the current history entry's path in place (no new history step).
   * Used when an unsaved new doc gets its real path on first save (B3).
   */
  function assignPath(tabId: string, path: string, title?: string): void {
    const tab = getTab(tabId)
    if (!tab) return
    tab.history.splice(tab.historyIndex, 1, path)
    tab.title = title ?? filenameBase(path)
    tab.isDirty = false
    draftContents.delete(tabId)
  }

  function canGoBack(tab: WikiTab): boolean {
    return tab.historyIndex > 0
  }

  function canGoForward(tab: WikiTab): boolean {
    return tab.historyIndex < tab.history.length - 1
  }

  function back(tabId: string): void {
    const tab = getTab(tabId)
    if (!tab || !canGoBack(tab)) return
    tab.historyIndex--
    tab.title = filenameBase(currentPath(tab))
    tab.isDirty = false
    draftContents.delete(tabId)
  }

  function forward(tabId: string): void {
    const tab = getTab(tabId)
    if (!tab || !canGoForward(tab)) return
    tab.historyIndex++
    tab.title = filenameBase(currentPath(tab))
    tab.isDirty = false
    draftContents.delete(tabId)
  }

  function setMode(tabId: string, mode: WikiMode): void {
    const tab = getTab(tabId)
    if (tab) tab.mode = mode
  }

  function toggleMode(tabId: string): void {
    const tab = getTab(tabId)
    if (tab) tab.mode = tab.mode === 'read' ? 'edit' : 'read'
  }

  function setTitle(tabId: string, title: string): void {
    const tab = getTab(tabId)
    if (tab) tab.title = title
  }

  function setDirty(tabId: string, dirty: boolean): void {
    const tab = getTab(tabId)
    if (tab) tab.isDirty = dirty
  }

  /** Register a tab's save callback (called by its mounted edit view). */
  function registerSaveHandler(tabId: string, fn: () => Promise<void>): void {
    saveHandlers.set(tabId, fn)
  }

  function clearSaveHandler(tabId: string): void {
    saveHandlers.delete(tabId)
  }

  /** Stash a tab's unsaved editor content so a tab switch can't discard it. */
  function setDraft(tabId: string, content: string): void {
    draftContents.set(tabId, content)
  }

  /** Restore a tab's stashed draft (`undefined` when it has none). */
  function getDraft(tabId: string): string | undefined {
    return draftContents.get(tabId)
  }

  function clearDraft(tabId: string): void {
    draftContents.delete(tabId)
  }

  /** Run a tab's registered save handler (no-op when none is registered). */
  async function runSave(tabId: string): Promise<void> {
    const fn = saveHandlers.get(tabId)
    if (fn) await fn()
  }

  function closeTab(id: string): void {
    const idx = tabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return
    tabs.value.splice(idx, 1)
    saveHandlers.delete(id)
    draftContents.delete(id)
    if (activeTabId.value === id) {
      const next = tabs.value[idx] ?? tabs.value[idx - 1] ?? null
      activeTabId.value = next ? next.id : null
    }
  }

  function clearAll(): void {
    tabs.value = []
    activeTabId.value = null
    saveHandlers.clear()
    draftContents.clear()
  }

  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    clearAll()
    recents.value = []
  })
  lifecycle.onProjectOpen(() => {
    loadRecents()
  })
  // Hydrate immediately in case a project is already open when the store inits.
  loadRecents()

  return {
    tabs,
    activeTabId,
    activeTab,
    activePath,
    hasDirtyTabs,
    recents,
    recordVisit,
    currentPath,
    getTab,
    findByPath,
    setActive,
    openTab,
    openInNewTab,
    newDoc,
    navigate,
    assignPath,
    canGoBack,
    canGoForward,
    back,
    forward,
    setMode,
    toggleMode,
    setTitle,
    setDirty,
    registerSaveHandler,
    clearSaveHandler,
    runSave,
    setDraft,
    getDraft,
    clearDraft,
    closeTab,
    clearAll
  }
})

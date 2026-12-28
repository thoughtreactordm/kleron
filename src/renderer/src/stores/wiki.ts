import { defineStore } from 'pinia'
import { computed } from 'vue'
import type { WikiTab, WikiMode, WikiInstance } from '../types/wiki'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { shownSpaceId, spaceSlots, type SlotKey } from '../composables/spaceScope'
import { useSettingsStore } from './settings'
import { useAppStore } from './app'
import { WIKI_DIR } from '@shared/wiki'
import { clearWikiScroll } from '../utils/wikiScrollMemory'
import { notifyError } from '../utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'

/** Max wiki docs remembered in the per-project "recently visited" list. */
const MAX_RECENTS = 10

export const PRIMARY_WIKI_INSTANCE_ID = 'wiki'

/** Filename base (no directory, no `.md`) for a tab title fallback. */
function filenameBase(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/')
  const name = parts[parts.length - 1] || 'Untitled'
  return name.replace(/\.md$/i, '')
}

/** A new doc's title: its first `# heading`. */
export function wikiDocTitle(text: string): string {
  return text.match(/^\s*#\s+(.+?)\s*$/m)?.[1].trim() ?? 'Untitled'
}

// Per-tab save handlers registered by the active edit view. Kept outside reactive state: these are
// imperative callbacks, not data.
const saveHandlers = new Map<string, () => Promise<void>>()

// Per-tab in-flight editor content stashed across tab switches.
const draftContents = new Map<string, string>()

export const useWikiStore = defineStore('wiki', () => {
  // Each live space keeps its own wiki tabs (with their history and unsaved drafts) and recents.
  // The refs below are the shown space's. Tab ids are unique across spaces, which the registries
  // above are keyed by.
  const slots = spaceSlots(() => ({
    instances: [] as WikiInstance[],
    activeInstanceId: PRIMARY_WIKI_INSTANCE_ID as string,
    recents: [] as string[]
  }))
  const instances = slots.field('instances')
  const activeInstanceId = slots.field('activeInstanceId')
  const settingsStore = useSettingsStore()
  const appStore = useAppStore()

  function getInstance(id: string): WikiInstance | undefined {
    return instances.value.find((i) => i.id === id)
  }

  function ensureInstance(id: string): WikiInstance {
    let inst = getInstance(id)
    if (!inst) {
      instances.value.push({ id, tabs: [], activeTabId: null })
      inst = getInstance(id)!
    }
    return inst
  }

  function removeInstance(id: string): void {
    const inst = getInstance(id)
    if (!inst) return
    for (const tab of inst.tabs) {
      saveHandlers.delete(tab.id)
      draftContents.delete(tab.id)
    }
    instances.value = instances.value.filter((i) => i.id !== id)
    if (activeInstanceId.value === id) {
      activeInstanceId.value = PRIMARY_WIKI_INSTANCE_ID
    }
  }

  function findInstanceOfTab(tabId: string): WikiInstance | undefined {
    return instances.value.find((i) => i.tabs.some((t) => t.id === tabId))
  }

  function findTabAcrossInstances(path: string): { instance: WikiInstance; tab: WikiTab } | null {
    for (const inst of instances.value) {
      const tab = inst.tabs.find((t) => currentPath(t) === path)
      if (tab) return { instance: inst, tab }
    }
    return null
  }

  function setActiveInstance(id: string): void {
    activeInstanceId.value = id
  }

  function resolveInstance(instanceId?: string): WikiInstance {
    return ensureInstance(instanceId ?? activeInstanceId.value)
  }

  const tabs = computed<WikiTab[]>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.tabs : []
  })

  const activeTabId = computed<string | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.activeTabId : null
  })

  const activeTab = computed<WikiTab | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId) return null
    return inst.tabs.find((t) => t.id === inst.activeTabId) ?? null
  })

  const hasDirtyTabs = computed(() =>
    instances.value.some((inst) => inst.tabs.some((t) => t.isDirty))
  )

  const recents = slots.field('recents')

  // Every read and write names its project explicitly: the shown space can change between a
  // space's open and its lifecycle callback, so neither may fall back on whatever project happens
  // to be shown at that moment.
  function recentsKey(projectPath: string): string {
    return `kleron-wiki-recents:${projectPath}`
  }

  function readRecents(projectPath: string | null | undefined): string[] {
    if (!projectPath) return []
    try {
      const raw = localStorage.getItem(recentsKey(projectPath))
      const parsed: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string') : []
    } catch {
      // Corrupt or hand-edited localStorage value: start the recents list fresh.
      return []
    }
  }

  function loadRecentsFor(spaceId: SlotKey, projectPath: string | null | undefined): void {
    slots.for(spaceId).recents = readRecents(projectPath)
  }

  function loadRecents(): void {
    loadRecentsFor(shownSpaceId.value, appStore.currentProject?.path)
  }

  function recordVisit(path: string): void {
    if (!path) return
    const normalized = path.replace(/\\/g, '/')
    const marker = `/${WIKI_DIR}/`
    const idx = normalized.indexOf(marker)
    if (idx === -1) return
    const name = normalized.slice(idx + marker.length).replace(/\.md$/i, '')
    if (!name) return
    // The doc's own path names the project it belongs to, so the visit lands
    // under that project's key and in the slots of the spaces showing it, not
    // under whichever space is shown when the write happens.
    const root = normalized.slice(0, idx)
    const owners = [...slots.each()].flatMap(([id, slot]) => {
      const project = appStore.projectFor(id)
      return project && project.path.replace(/\\/g, '/') === root ? [{ slot, project }] : []
    })
    // The key keeps the project's own spelling of its path (backslashes on Windows).
    const projectPath = owners[0]?.project.path ?? root
    const base = owners[0]?.slot.recents ?? readRecents(projectPath)
    const next = [name, ...base.filter((n) => n !== name)].slice(0, MAX_RECENTS)
    for (const { slot } of owners) slot.recents = [...next]
    localStorage.setItem(recentsKey(projectPath), JSON.stringify(next))
  }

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
    for (const inst of instances.value) {
      const tab = inst.tabs.find((t) => t.id === id)
      if (tab) return tab
    }
    return null
  }

  function findByPath(path: string, instanceId?: string): WikiTab | null {
    const inst = instanceId ? getInstance(instanceId) : undefined
    const search = inst ? [inst] : instances.value
    for (const i of search) {
      const tab = i.tabs.find((t) => currentPath(t) === path)
      if (tab) return tab
    }
    return null
  }

  function setActive(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    if (inst.tabs.some((t) => t.id === id)) {
      inst.activeTabId = id
      activeInstanceId.value = inst.id
    }
  }

  /**
   * Open `path`: focus an existing tab already showing it (cross-instance dedup),
   * else spawn a new one in the target instance. Returns the tab id.
   */
  function openTab(
    opts: { path: string; title?: string; mode?: WikiMode },
    instanceId?: string
  ): string {
    const existing = findTabAcrossInstances(opts.path)
    if (existing) {
      if (opts.mode) existing.tab.mode = opts.mode
      activeInstanceId.value = existing.instance.id
      existing.instance.activeTabId = existing.tab.id
      recordVisit(opts.path)
      return existing.tab.id
    }
    return pushTab(opts.path, opts.title, opts.mode, instanceId)
  }

  /** Open `path` in a brand-new tab, never reusing (ctrl-click on a wikilink). */
  function openInNewTab(
    opts: { path: string; title?: string; mode?: WikiMode },
    instanceId?: string
  ): string {
    return pushTab(opts.path, opts.title, opts.mode, instanceId)
  }

  function pushTab(path: string, title?: string, mode?: WikiMode, instanceId?: string): string {
    const inst = resolveInstance(instanceId)
    const id = crypto.randomUUID()
    inst.tabs.push({
      id,
      title: title ?? filenameBase(path),
      history: [path],
      historyIndex: 0,
      mode: mode ?? defaultMode(),
      isDirty: false
    })
    inst.activeTabId = id
    recordVisit(path)
    return id
  }

  function newDoc(instanceId?: string): string {
    const inst = resolveInstance(instanceId)
    const id = crypto.randomUUID()
    inst.tabs.push({
      id,
      title: 'Untitled',
      history: [''],
      historyIndex: 0,
      mode: 'edit',
      isDirty: false
    })
    inst.activeTabId = id
    return id
  }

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

  function assignPath(tabId: string, path: string, title?: string): void {
    const tab = getTab(tabId)
    if (!tab) return
    tab.history.splice(tab.historyIndex, 1, path)
    tab.title = title ?? filenameBase(path)
    tab.isDirty = false
    draftContents.delete(tabId)
    recordVisit(path)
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

  function registerSaveHandler(tabId: string, fn: () => Promise<void>): void {
    saveHandlers.set(tabId, fn)
  }

  function clearSaveHandler(tabId: string, fn?: () => Promise<void>): void {
    if (!fn || saveHandlers.get(tabId) === fn) {
      saveHandlers.delete(tabId)
    }
  }

  function setDraft(tabId: string, content: string): void {
    draftContents.set(tabId, content)
  }

  function getDraft(tabId: string): string | undefined {
    return draftContents.get(tabId)
  }

  function clearDraft(tabId: string): void {
    draftContents.delete(tabId)
  }

  /** The unsaved docs of one space, or of every live space. */
  function dirtyTabsIn(scope: SlotKey | 'all'): WikiTab[] {
    const inScope =
      scope === 'all' ? [...slots.each()].map(([, slot]) => slot) : [slots.peek(scope)]
    return inScope.flatMap((slot) =>
      (slot?.instances ?? []).flatMap((inst) => inst.tabs.filter((t) => t.isDirty))
    )
  }

  /**
   * Save every unsaved doc in `scope`; each reports its own failure. A hidden space's new doc is
   * left dirty: creating it would put it in the shown space's wiki.
   */
  async function saveAllDirty(scope: SlotKey | 'all'): Promise<void> {
    const tabs = dirtyTabsIn(scope).filter((tab) => currentPath(tab) || getTab(tab.id))
    await Promise.all(tabs.map((tab) => runSave(tab.id)))
  }

  /** Save a tab whose edit view isn't mounted (a background tab): its text is the kept draft. */
  async function saveDraft(tabId: string): Promise<void> {
    const tab = dirtyTabsIn('all').find((t) => t.id === tabId)
    const draft = draftContents.get(tabId)
    if (!tab || draft === undefined) return
    const path = currentPath(tab)
    if (path) {
      await window.api.fsWriteFile(path, draft)
    } else {
      const doc = await window.api.wikiCreate({ title: wikiDocTitle(draft), body: draft })
      const root = appStore.currentProject?.path
      if (root) assignPath(tabId, `${root}/${WIKI_DIR}/${doc.name}.md`, doc.title)
    }
    draftContents.delete(tabId)
    tab.isDirty = false
  }

  /** Save a tab. Reports its own failure: false when the save failed, after the toast. */
  async function runSave(tabId: string): Promise<boolean> {
    const fn = saveHandlers.get(tabId)
    try {
      await (fn ? fn() : saveDraft(tabId))
      return true
    } catch (error) {
      const title = getTab(tabId)?.title
      notifyError({
        title: title ? `Couldn't save ${title}` : "Couldn't save the doc",
        error,
        description: `${errorMessage(error)}. Your edits are still open: try saving again.`,
        // runSave reports its own failure, so a failed retry toasts again.
        actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: () => void runSave(tabId) }]
      })
      return false
    }
  }

  function closeTab(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    const idx = inst.tabs.findIndex((t) => t.id === id)
    if (idx === -1) return
    inst.tabs.splice(idx, 1)
    saveHandlers.delete(id)
    draftContents.delete(id)
    if (inst.activeTabId === id) {
      const next = inst.tabs[idx] ?? inst.tabs[idx - 1] ?? null
      inst.activeTabId = next ? next.id : null
    }
  }

  function moveTabToInstance(tabId: string, toInstanceId: string): void {
    const fromInst = findInstanceOfTab(tabId)
    if (!fromInst) return
    const toInst = ensureInstance(toInstanceId)
    if (fromInst.id === toInst.id) return

    const tabIdx = fromInst.tabs.findIndex((t) => t.id === tabId)
    if (tabIdx === -1) return

    const [tab] = fromInst.tabs.splice(tabIdx, 1)
    toInst.tabs.push(tab)
    if (fromInst.activeTabId === tabId) {
      const next = fromInst.tabs[tabIdx] ?? fromInst.tabs[tabIdx - 1] ?? null
      fromInst.activeTabId = next ? next.id : null
    }
    toInst.activeTabId = tab.id
  }

  function forgetTabs(list: WikiInstance[]): void {
    for (const inst of list) {
      for (const tab of inst.tabs) {
        saveHandlers.delete(tab.id)
        draftContents.delete(tab.id)
      }
    }
  }

  function clearSpace(spaceId: SlotKey): void {
    forgetTabs(slots.peek(spaceId)?.instances ?? [])
    slots.drop(spaceId)
  }

  function clearAll(): void {
    forgetTabs(instances.value)
    instances.value = []
    activeInstanceId.value = PRIMARY_WIKI_INSTANCE_ID
  }

  // A switch keeps every space's tabs; a space's close drops its own. The app
  // store still knows the closing space's project, so clear only its offsets.
  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceClose((spaceId) => {
    clearWikiScroll(appStore.projectFor(spaceId)?.path)
    clearSpace(spaceId)
  })
  // Load into the opening space's own slot from its own project: by the time
  // this runs another switch may already have shown a different space.
  lifecycle.onSpaceOpen((project, spaceId) => {
    loadRecentsFor(spaceId, project.path)
  })
  loadRecents()

  return {
    instances,
    activeInstanceId,
    getInstance,
    ensureInstance,
    removeInstance,
    findInstanceOfTab,
    findTabAcrossInstances,
    setActiveInstance,
    moveTabToInstance,

    tabs,
    activeTabId,
    activeTab,
    activePath,
    hasDirtyTabs,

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
    dirtyTabsIn,
    saveAllDirty,
    setDraft,
    getDraft,
    clearDraft,
    closeTab,
    clearAll,
    clearSpace,

    recents,
    recordVisit
  }
})

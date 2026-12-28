import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import {
  emptyProseConfig,
  proseOrderKey,
  rewriteProseLinks,
  sameProseRef,
  type ProseConfig,
  type ProseEntryResult,
  type ProseRef,
  type ProseState
} from '@shared/prose'
import type { FidelityReport, MarkdownDoc, ProseMode, ProseTab } from '../types'
import {
  normalizeMarkdown,
  splitFrontmatter,
  writeFrontmatter,
  type FrontmatterEntry
} from '../utils/frontmatter'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { isShown, spaceSlots, type SlotKey } from '../composables/spaceScope'
import { notifyError } from '../utils/notifyError'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'

type FidelityChecker = (raw: string) => FidelityReport

// `proseFidelity` pulls in TipTap + ProseMirror (~650 KB). Keep it out of the
// boot bundle: ProsePanel registers it on load, and async doc openers call
// `ensureProseFidelityLoaded()` before `openTab()`.
let fidelityChecker: FidelityChecker | null = null
let loadingFidelity: Promise<void> | null = null

export function registerProseFidelityChecker(checker: FidelityChecker): void {
  fidelityChecker = checker
}

export function ensureProseFidelityLoaded(): Promise<void> {
  if (fidelityChecker) return Promise.resolve()
  loadingFidelity ??= import('../utils/proseFidelity')
    .then((mod) => {
      fidelityChecker = mod.checkFidelity
    })
    .catch((err) => {
      loadingFidelity = null
      console.warn('[prose] failed to load fidelity checker:', err)
    })
  return loadingFidelity
}

function runCheckFidelity(raw: string): FidelityReport {
  if (fidelityChecker) return fidelityChecker(raw)
  return { kind: 'identical', lost: [], serializedBody: splitFrontmatter(raw).body }
}

function guard(tab: ProseTab): void {
  tab.fidelity = runCheckFidelity(tab.content)
  tab.wysiwygFrom = tab.content
  tab.wysiwygBody = tab.fidelity.serializedBody
}

function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

/** True when `path` is `base` or lies inside it. Both absolute. */
function isPathWithin(path: string, base: string): boolean {
  const p = toPosix(path)
  const b = toPosix(base)
  return p === b || p.startsWith(`${b}/`)
}

/** A tab for `doc`, opening in source mode when WYSIWYG would lose content. */
function toProseTab(doc: MarkdownDoc): ProseTab {
  const fidelity = runCheckFidelity(doc.content)
  return {
    ...doc,
    savedContent: doc.content,
    mode: fidelity.kind === 'loss' ? 'source' : 'wysiwyg',
    fidelity,
    wysiwygFrom: doc.content,
    wysiwygBody: fidelity.serializedBody,
    conflict: null,
    orphaned: false
  }
}

export const useProseStore = defineStore('prose', () => {
  // Each live space keeps its own open docs, unsaved edits included. `tabs` / `activeTabId` are
  // the shown space's.
  const slots = spaceSlots(() => ({
    tabs: [] as ProseTab[],
    activeTabId: null as string | null
  }))
  const tabs = slots.field('tabs')
  const activeTabId = slots.field('activeTabId')

  const activeTab = computed<ProseTab | null>(() => {
    if (!activeTabId.value) return null
    return tabs.value.find((t) => t.id === activeTabId.value) ?? null
  })

  const hasDirtyTabs = computed(() => tabs.value.some((t) => t.isDirty))

  /** Bumped by the palette command; the mounted panel collapses or expands its navigator rail. */
  const navigatorToggleRequests = ref(0)

  /** The unsaved docs of one space, or of every live space. */
  function dirtyTabsIn(scope: SlotKey | 'all'): ProseTab[] {
    const inScope =
      scope === 'all' ? [...slots.each()].map(([, slot]) => slot) : [slots.peek(scope)]
    return inScope.flatMap((slot) => (slot?.tabs ?? []).filter((t) => t.isDirty))
  }

  /** A tab by id, in whichever live space holds it: a save can finish after a switch. */
  function getTab(id: string): ProseTab | null {
    for (const [, slot] of slots.each()) {
      const tab = slot.tabs.find((t) => t.id === id)
      if (tab) return tab
    }
    return null
  }

  function findByPath(filepath: string): ProseTab | null {
    return tabs.value.find((t) => t.filepath === filepath) ?? null
  }

  function newDoc(): void {
    const tab = toProseTab({
      id: crypto.randomUUID(),
      filename: '',
      filepath: '',
      title: 'Untitled',
      isDirty: false,
      content: ''
    })
    tabs.value.push(tab)
    activeTabId.value = tab.id
  }

  function openTab(doc: MarkdownDoc): void {
    if (doc.filepath) {
      const existing = tabs.value.find((t) => t.filepath === doc.filepath)
      if (existing) {
        activeTabId.value = existing.id
        return
      }
    }
    tabs.value.push(toProseTab(doc))
    activeTabId.value = doc.id
  }

  function setActive(id: string): void {
    if (tabs.value.some((t) => t.id === id)) {
      activeTabId.value = id
    }
  }

  /** Whole-file text from source mode. Dirty means "differs from disk". */
  function updateContent(id: string, content: string): void {
    const tab = getTab(id)
    if (!tab) return
    tab.content = content
    tab.isDirty = content !== tab.savedContent
  }

  /**
   * Body markdown from WYSIWYG. TipTap emits on load-time normalization too, so output that still
   * serializes to the loaded body is not an edit: the tab keeps its exact text and the file is not
   * rewritten just for being opened. Frontmatter always comes from the current text.
   */
  function updateFromWysiwyg(id: string, body: string): void {
    const tab = getTab(id)
    if (!tab) return
    const unchanged = normalizeMarkdown(body) === normalizeMarkdown(tab.wysiwygBody)
    updateContent(
      id,
      splitFrontmatter(tab.content).frontmatter +
        (unchanged ? splitFrontmatter(tab.wysiwygFrom).body : body)
    )
  }

  /** Properties block edit: only the frontmatter changes; the body stays as is. */
  function updateFrontmatter(id: string, entries: FrontmatterEntry[]): void {
    const tab = getTab(id)
    if (tab) updateContent(id, writeFrontmatter(tab.content, entries))
  }

  /**
   * Switch a tab between WYSIWYG and source. Returning to WYSIWYG re-runs the
   * guard on the current text and stays in source when content would be lost,
   * unless `force` accepts the loss.
   */
  function setMode(id: string, mode: ProseMode, force = false): void {
    const tab = getTab(id)
    if (!tab || tab.mode === mode) return
    if (mode === 'wysiwyg') {
      if (tab.content !== tab.wysiwygFrom) guard(tab)
      if (tab.fidelity.kind === 'loss' && !force) return
    }
    tab.mode = mode
  }

  function toggleMode(id: string): void {
    const tab = getTab(id)
    if (tab) setMode(id, tab.mode === 'wysiwyg' ? 'source' : 'wysiwyg')
  }

  /** Record a completed write of `content`, which may predate later edits. */
  function markSaved(
    id: string,
    filename: string,
    filepath: string,
    title: string,
    content: string
  ): void {
    const tab = getTab(id)
    if (!tab) return
    tab.filename = filename
    tab.filepath = filepath
    tab.title = title
    tab.savedContent = content
    tab.isDirty = tab.content !== content
    tab.conflict = null
    tab.orphaned = false
  }

  /** Replace a tab's text with `content` as read from disk, dropping any unsaved edits. */
  function reloadTab(id: string, content: string): void {
    const tab = getTab(id)
    if (!tab) return
    tab.content = content
    tab.savedContent = content
    tab.isDirty = false
    tab.conflict = null
    tab.orphaned = false
    guard(tab)
    // Same rule as opening: WYSIWYG never edits text it would lose.
    if (tab.mode === 'wysiwyg' && tab.fidelity.kind === 'loss') tab.mode = 'source'
  }

  /**
   * Reconcile a tab with what is on disk now. Text equal to the last read or write is our own
   * echo; a clean tab reloads; unsaved edits turn an outside change into a conflict, so nothing is
   * overwritten silently.
   */
  function applyDiskContent(id: string, disk: string): 'unchanged' | 'reloaded' | 'conflict' {
    const tab = getTab(id)
    if (!tab) return 'unchanged'
    tab.orphaned = false
    if (disk === tab.savedContent) {
      tab.conflict = null
      return 'unchanged'
    }
    if (disk === tab.content) {
      markSaved(id, tab.filename, tab.filepath, tab.title, disk)
      return 'unchanged'
    }
    if (tab.isDirty) {
      tab.conflict = disk
      return 'conflict'
    }
    reloadTab(id, disk)
    return 'reloaded'
  }

  function markOrphaned(id: string): void {
    const tab = getTab(id)
    if (tab) tab.orphaned = true
  }

  function closeTab(id: string): void {
    const idx = tabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return

    tabs.value.splice(idx, 1)
    if (saveToTabId.value === id) saveToTabId.value = null

    if (activeTabId.value === id) {
      const next = tabs.value[idx] ?? tabs.value[idx - 1] ?? null
      activeTabId.value = next ? next.id : null
    }
  }

  /**
   * Point tabs at a file's new path after a rename or move, keeping their
   * editor state. Docs whose relative links main rewrote on disk get the same
   * rewrite in their buffer, so unsaved edits don't bring the old links back.
   */
  function relocateTabs(from: string, to: string): void {
    const move = { from: toPosix(from), to: toPosix(to) }
    for (const tab of tabs.value) {
      if (!tab.filepath || !isPathWithin(tab.filepath, from)) continue
      const oldPath = toPosix(tab.filepath)
      const newPath = move.to + oldPath.slice(move.from.length)
      const oldStem = tab.filename.replace(/\.mdx?$/i, '')
      tab.filepath = newPath
      tab.filename = newPath.slice(newPath.lastIndexOf('/') + 1)
      if (tab.title === oldStem) tab.title = tab.filename.replace(/\.mdx?$/i, '')
      const content = rewriteProseLinks(tab.content, oldPath, newPath, move)
      if (content === tab.content) continue
      tab.content = content
      tab.savedContent = rewriteProseLinks(tab.savedContent, oldPath, newPath, move)
      tab.isDirty = tab.content !== tab.savedContent
      // WYSIWYG only reloads when the guard re-runs; links changed, so reload.
      if (tab.mode === 'wysiwyg') guard(tab)
    }
  }

  /** Close every tab at or under a deleted path, unsaved edits included. */
  function closeTabsUnder(path: string): void {
    for (const tab of [...tabs.value]) {
      if (tab.filepath && isPathWithin(tab.filepath, path)) closeTab(tab.id)
    }
  }

  function dirtyTabsUnder(path: string): ProseTab[] {
    return tabs.value.filter((t) => t.isDirty && t.filepath && isPathWithin(t.filepath, path))
  }

  /** A freshly created doc whose title the panel focuses once its editor mounts. */
  const focusTitleTabId = ref<string | null>(null)

  /** Bumped by the palette's New Doc / New Folder; the navigator opens an inline input. */
  const createRequest = ref<{ kind: 'doc' | 'folder'; nonce: number } | null>(null)

  function requestCreate(kind: 'doc' | 'folder'): void {
    createRequest.value = { kind, nonce: (createRequest.value?.nonce ?? 0) + 1 }
  }

  /** The tab the panel's Save to… dialog is open for. */
  const saveToTabId = ref<string | null>(null)

  /** The doc the panel's Promote to Wiki dialog is open for. Absolute. */
  const promotePath = ref<string | null>(null)

  /** Set by the search shortcut and palette entry; the navigator focuses its search box and clears it. */
  const searchFocusRequested = ref(false)

  /** A doc opened from search; the panel selects the first match once its editor mounts. */
  const revealMatch = ref<{ tabId: string; terms: string[] } | null>(null)

  function clearAll(): void {
    tabs.value = []
    activeTabId.value = null
  }

  // Root ids here are session workspace folder ids; main maps them to the portable keys stored in
  // prose.json.

  const config = ref<ProseConfig>(emptyProseConfig())
  const recent = ref<ProseRef[]>([])
  /** Set while prose.json can't be parsed; pins and favorites are hidden. */
  const configError = ref<string | null>(null)
  const configLoaded = ref(false)

  const pins = computed(() => config.value.pins)
  const favorites = computed(() => config.value.favorites)

  function applyState(state: ProseState): void {
    if (state.error && state.error !== configError.value) {
      notifyError({
        title: "Prose pins and favorites couldn't be loaded",
        description: `${state.error}. Fix or delete .kleron/prose.json; it won't be overwritten until then.`
      })
    }
    configError.value = state.error
    config.value = state.config
    recent.value = state.recent
    configLoaded.value = true
  }

  let unsubscribeConfig: (() => void) | null = null

  async function hydrateConfig(): Promise<void> {
    // The config is the shown space's: a hidden space's change is dropped, and
    // showing that space re-reads it.
    unsubscribeConfig ??= window.api.onProseConfigChanged((state, tag) => {
      if (isShown(tag)) applyState(state)
    })
    try {
      applyState(await window.api.proseGetConfig())
    } catch (err) {
      notifyError({ title: "Couldn't load Prose pins and favorites", error: err })
    }
  }

  // Folder ids are re-minted when workspace folders change; re-read so pins
  // keep resolving to the right roots.
  const workspaceStore = useWorkspaceStore()
  watch(
    () => workspaceStore.folders.map((f) => f.id).join(),
    () => {
      if (configLoaded.value) void hydrateConfig()
    }
  )

  async function mutateConfig(title: string, run: () => Promise<ProseState>): Promise<boolean> {
    try {
      applyState(await run())
      return true
    } catch (err) {
      notifyError({ title, error: err })
      return false
    }
  }

  function pin(ref: ProseRef, label?: string): Promise<boolean> {
    return mutateConfig("Couldn't pin folder", () => window.api.prosePin({ ...ref }, label))
  }

  function unpin(pinId: string): Promise<boolean> {
    return mutateConfig("Couldn't unpin folder", () => window.api.proseUnpin(pinId))
  }

  function setPinLabel(pinId: string, label: string | null): Promise<boolean> {
    return mutateConfig("Couldn't rename pin", () => window.api.proseSetPinLabel(pinId, label))
  }

  function isFavorite(ref: ProseRef): boolean {
    return favorites.value.some((f) => sameProseRef(f, ref))
  }

  function setFavorite(ref: ProseRef, favorite: boolean): Promise<boolean> {
    return mutateConfig("Couldn't update favorites", () =>
      window.api.proseSetFavorite({ ...ref }, favorite)
    )
  }

  /** Manual order for a folder's children; sort with `sortByProseOrder`. */
  function orderFor(folder: ProseRef): string[] {
    return config.value.order[proseOrderKey(folder.rootId, folder.relPath)] ?? []
  }

  function setOrder(folder: ProseRef, names: string[]): Promise<boolean> {
    return mutateConfig("Couldn't save folder order", () =>
      window.api.proseSetOrder({ ...folder }, [...names])
    )
  }

  // Each returns the affected absolute path, or null after reporting a failure.

  async function runFileOp<T extends ProseEntryResult>(
    title: string,
    run: () => Promise<T>
  ): Promise<T | null> {
    try {
      const result = await run()
      applyState(result.state)
      return result
    } catch (err) {
      notifyError({ title, error: err })
      return null
    }
  }

  async function createDoc(folder: ProseRef, input: string): Promise<string | null> {
    const result = await runFileOp("Couldn't create doc", () =>
      window.api.proseCreateDoc({ ...folder }, input)
    )
    return result?.path ?? null
  }

  async function createFolder(folder: ProseRef, name: string): Promise<string | null> {
    const result = await runFileOp("Couldn't create folder", () =>
      window.api.proseCreateFolder({ ...folder }, name)
    )
    return result?.path ?? null
  }

  /** Rename or move an entry; open tabs follow it. */
  async function moveEntry(
    from: ProseRef,
    toFolder: ProseRef,
    name: string,
    order?: string[],
    title = "Couldn't move"
  ): Promise<string | null> {
    const result = await runFileOp(title, () =>
      window.api.proseMove({ ...from }, { ...toFolder }, name, order ? [...order] : undefined)
    )
    if (!result) return null
    relocateTabs(result.from, result.path)
    return result.path
  }

  /** Send an entry to the OS trash and close its tabs. */
  async function trashEntry(ref: ProseRef): Promise<boolean> {
    const result = await runFileOp("Couldn't delete", () => window.api.proseTrash({ ...ref }))
    if (result) closeTabsUnder(result.path)
    return result !== null
  }

  /** Move a doc into the wiki and close its tabs; returns the wiki doc's path. */
  async function promoteEntry(ref: ProseRef, name: string): Promise<string | null> {
    const result = await runFileOp("Couldn't promote to the wiki", () =>
      window.api.prosePromote({ ...ref }, name)
    )
    if (!result) return null
    closeTabsUnder(result.from)
    if (result.warnings.length > 0) {
      notifyError({
        title: 'Promoted, with leftovers',
        description: `${result.warnings.join('\n')}\nDelete them by hand.`
      })
    }
    return result.path
  }

  /** Record a doc as opened. Best-effort: Recent is a convenience list. */
  async function touchRecent(ref: ProseRef): Promise<void> {
    try {
      applyState(await window.api.proseTouchRecent({ ...ref }))
    } catch (err) {
      console.warn('[prose] recent update failed', err)
    }
  }

  function clearConfig(): void {
    config.value = emptyProseConfig()
    recent.value = []
    configError.value = null
    configLoaded.value = false
  }

  // A switch keeps every space's tabs and re-reads the shown space's config;
  // a space's close drops its own tabs.
  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceShow((next) => {
    if (next) void hydrateConfig()
  })
  // The store is created lazily, often after the project opened.
  if (useAppStore().currentProject) void hydrateConfig()
  lifecycle.onSpaceLeave(() => clearConfig())
  lifecycle.onSpaceClose((spaceId) => slots.drop(spaceId))

  return {
    tabs,
    activeTabId,
    activeTab,
    hasDirtyTabs,
    navigatorToggleRequests,
    dirtyTabsIn,
    getTab,
    findByPath,
    newDoc,
    openTab,
    setActive,
    updateContent,
    updateFromWysiwyg,
    updateFrontmatter,
    setMode,
    toggleMode,
    markSaved,
    reloadTab,
    applyDiskContent,
    markOrphaned,
    closeTab,
    relocateTabs,
    closeTabsUnder,
    dirtyTabsUnder,
    focusTitleTabId,
    createRequest,
    requestCreate,
    saveToTabId,
    promotePath,
    searchFocusRequested,
    revealMatch,
    clearAll,
    config,
    recent,
    configError,
    configLoaded,
    pins,
    favorites,
    hydrateConfig,
    pin,
    unpin,
    setPinLabel,
    isFavorite,
    setFavorite,
    orderFor,
    setOrder,
    createDoc,
    createFolder,
    moveEntry,
    trashEntry,
    promoteEntry,
    touchRecent
  }
})

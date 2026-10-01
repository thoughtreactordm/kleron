import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import {
  emptyProseConfig,
  proseOrderKey,
  sameProseRef,
  type ProseConfig,
  type ProseRef,
  type ProseState
} from '@shared/prose'
import type { MarkdownDoc, ProseMode, ProseTab } from '../types'
import { checkFidelity, normalizeMarkdown } from '../utils/proseFidelity'
import { splitFrontmatter } from '../utils/frontmatter'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { notifyError } from '../utils/notifyError'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'

/** Run the fidelity guard over `content` and record the result on `tab`. */
function guard(tab: ProseTab): void {
  tab.fidelity = checkFidelity(tab.content)
  tab.wysiwygFrom = tab.content
  tab.wysiwygBody = tab.fidelity.serializedBody
}

/** A tab for `doc`, opening in source mode when WYSIWYG would lose content. */
function toProseTab(doc: MarkdownDoc): ProseTab {
  const fidelity = checkFidelity(doc.content)
  return {
    ...doc,
    savedContent: doc.content,
    mode: fidelity.kind === 'loss' ? 'source' : 'wysiwyg',
    fidelity,
    wysiwygFrom: doc.content,
    wysiwygBody: fidelity.serializedBody
  }
}

export const useProseStore = defineStore('prose', () => {
  const tabs = ref<ProseTab[]>([])
  const activeTabId = ref<string | null>(null)

  const activeTab = computed<ProseTab | null>(() => {
    if (!activeTabId.value) return null
    return tabs.value.find((t) => t.id === activeTabId.value) ?? null
  })

  const hasDirtyTabs = computed(() => tabs.value.some((t) => t.isDirty))

  /** Bumped by the palette command; the mounted panel collapses or expands its navigator rail. */
  const navigatorToggleRequests = ref(0)

  function getTab(id: string): ProseTab | null {
    return tabs.value.find((t) => t.id === id) ?? null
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
   * Body markdown from WYSIWYG. TipTap emits on load-time normalization too
   * (e.g. a trailing paragraph), so output that still serializes to the loaded
   * body is not an edit: the tab keeps its exact text and the file is never
   * rewritten just for being opened.
   */
  function updateFromWysiwyg(id: string, body: string): void {
    const tab = getTab(id)
    if (!tab) return
    const unchanged = normalizeMarkdown(body) === normalizeMarkdown(tab.wysiwygBody)
    updateContent(
      id,
      unchanged ? tab.wysiwygFrom : splitFrontmatter(tab.content).frontmatter + body
    )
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

  // ── Navigator state: `.kleron/prose.json` + local Recent (WS27-2) ──────────
  // Root ids here are session workspace folder ids; main maps them to the
  // portable keys stored in prose.json.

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
    unsubscribeConfig ??= window.api.onProseConfigChanged(applyState)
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

  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectOpen(() => hydrateConfig())
  // The store is created lazily, often after the project opened.
  if (useAppStore().currentProject) void hydrateConfig()
  lifecycle.onProjectClose(() => {
    clearAll()
    clearConfig()
  })

  return {
    tabs,
    activeTabId,
    activeTab,
    hasDirtyTabs,
    navigatorToggleRequests,
    getTab,
    findByPath,
    newDoc,
    openTab,
    setActive,
    updateContent,
    updateFromWysiwyg,
    setMode,
    toggleMode,
    markSaved,
    closeTab,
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
    touchRecent
  }
})

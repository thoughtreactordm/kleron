import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { WikiDoc } from '@shared/wiki'
import { WIKI_DIR } from '@shared/wiki'
import { useWikiStore } from '@renderer/stores/wiki'
import { useAppStore } from '@renderer/stores/app'
import { onlyShown } from './spaceScope'
import { useSpaceGrid } from './spaceGrids'
import { useIpcListener } from './useIpcListener'
import type { RecentEntry, RecentGroup } from './useRecentDiskFiles'
import type { ScopeDeckAction } from './useScopeDeck'
import { openWikiInNewPanel } from './useWikiPanel'
import type { OpenIntent } from '@renderer/utils/auxOpen'

/** How many recent entries to surface. */
const MAX_SHOWN = 8

function docEntry(doc: WikiDoc): RecentEntry<WikiDoc> {
  return {
    key: doc.name,
    icon: 'i-tabler-file-text',
    label: doc.title,
    ...(doc.title !== doc.name ? { detail: doc.name } : {}),
    stamp: doc.updated,
    value: doc
  }
}

/**
 * What the Wiki's empty state and Scope Deck offer: recent docs, a search over
 * the whole vault, and New Doc. `instanceId` is the wiki panel a pick should
 * fill; `active` limits the vault listing to while it is shown.
 */
export function useWikiDeckSource(
  instanceId: () => string | undefined,
  active: () => boolean = () => true
): {
  docs: Ref<WikiDoc[]>
  groups: ComputedRef<RecentGroup<WikiDoc>[]>
  items: ComputedRef<RecentEntry<WikiDoc>[]>
  actions: ScopeDeckAction[]
  open: (doc: WikiDoc, intent?: OpenIntent) => void
  create: () => void
} {
  const wikiStore = useWikiStore()
  const appStore = useAppStore()

  const docs = ref<WikiDoc[]>([])

  /**
   * Recently-visited docs first (newest-first, from the store's persisted list),
   * then the remaining docs by modified time as a fallback so a fresh project
   * with existing docs still shows something useful.
   */
  const recentDocs = computed<WikiDoc[]>(() => {
    const byName = new Map(docs.value.map((d) => [d.name, d]))
    const ordered: WikiDoc[] = []
    const seen = new Set<string>()

    for (const name of wikiStore.recents) {
      const doc = byName.get(name)
      if (doc && !seen.has(name)) {
        ordered.push(doc)
        seen.add(name)
      }
    }

    const rest = docs.value
      .filter((d) => !seen.has(d.name))
      .sort((a, b) => b.updated.localeCompare(a.updated))

    return [...ordered, ...rest].slice(0, MAX_SHOWN)
  })

  const groups = computed<RecentGroup<WikiDoc>[]>(() =>
    recentDocs.value.length > 0
      ? [{ label: 'Recent', entries: recentDocs.value.map(docEntry) }]
      : []
  )

  // `wikiList` answers for the space main shows. Inside a warm grid, list only
  // while that grid is the shown one: a hidden grid's IPC listener still fires
  // (freezing pauses effects, not callbacks) and would otherwise fill this
  // space's deck with the shown space's docs (Q1). Showing the grid reloads.
  const grid = useSpaceGrid()
  const gridShown = (): boolean => grid?.shown.value ?? true
  const live = (): boolean => active() && gridShown()

  async function loadDocs(): Promise<void> {
    try {
      const list = await window.api.wikiList()
      // The grid was hidden mid-request: the answer may be another space's.
      if (!gridShown()) return
      docs.value = list
    } catch (err) {
      console.warn('[wiki:recents] could not list wiki docs', err)
      docs.value = []
    }
  }

  watch(
    live,
    (on) => {
      if (on) void loadDocs()
    },
    { immediate: true }
  )
  useIpcListener(
    window.api.onWikiChanged,
    onlyShown(() => {
      if (live()) void loadDocs()
    })
  )

  const items = computed(() => docs.value.map(docEntry))

  function create(): void {
    wikiStore.newDoc(instanceId())
  }

  /** A pick (or middle-click) opens here; Shift+middle-click a new Wiki panel (Q5). */
  function open(doc: WikiDoc, intent?: OpenIntent): void {
    const root = appStore.currentProject?.path ?? ''
    const path = `${root}/${WIKI_DIR}/${doc.name}.md`
    if (intent?.newPanel && openWikiInNewPanel(path, { title: doc.title })) return
    wikiStore.openTab({ path, title: doc.title }, instanceId())
  }

  const actions: ScopeDeckAction[] = [
    { id: 'new-doc', label: 'New wiki doc', icon: 'i-tabler-file-plus', onSelect: create }
  ]

  return { docs, groups, items, actions, open, create }
}

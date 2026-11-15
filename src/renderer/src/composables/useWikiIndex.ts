import { effectScope, ref, type Ref } from 'vue'
import type { WikiIndexEntry, WikiNodeKind } from '@shared/wiki'
import { WIKI_DIR, normalizeWikiKey, wikiBaseName, isUlidPrefixMatch } from '@shared/wiki'
import { KLERON_DIR, KANBAN_CARDS_DIR } from '@shared/kanban'
import { useAppStore } from '@renderer/stores/app'
import { onlyShown } from '@renderer/composables/spaceScope'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'

// ---------------------------------------------------------------------------
// Renderer-side wiki index mirror (shared B2 ⇆ B3 infra)
// ---------------------------------------------------------------------------
// A reactive mirror of `wikiGetIndex()` ({ name, title, kind }), refreshed on
// `wiki:changed` + `kanban:changed`. It lets render-time code (the wikilink
// markdown-it plugin, B2) decide resolved-vs-broken SYNCHRONOUSLY, and gives
// the `[[` completion source (B3) the doc/card list. It is a
// module-level singleton so every consumer shares one mirror and one set of
// IPC listeners.
//
// Resolution here is best-effort for STYLING/COMPLETION. For authoritative
// navigation (which needs the target's on-disk path + collision handling),
// call `window.api.wikiResolveLink(target)` — its result node carries `path`.
// ---------------------------------------------------------------------------

/** Card directory relative to the project root (`.kleron/board`). */
const BOARD_DIR = `${KLERON_DIR}/${KANBAN_CARDS_DIR}`

let entries: Ref<WikiIndexEntry[]> | null = null
let ready: Ref<boolean> | null = null
let initialized = false

// Lookups are keyed by the SHARED normalized slug (normalizeWikiKey), not the raw
// string — so a title-form link like `[[Kleron Overview]]` matches the doc whose
// filename base is `kleron-overview`, exactly as WikiService.resolveTarget does.
let wikiByKey = new Map<string, WikiIndexEntry>()
let cardByNameKey = new Map<string, WikiIndexEntry>()
let cardByTitleKey = new Map<string, WikiIndexEntry>()
// Cards retained in index order for the ULID-prefix tier (rare, needs a scan).
let cards: WikiIndexEntry[] = []

/** Card filenames are minted `<taskId>-<slug>`; the ULID is the first segment. */
function taskIdFromCardName(name: string): string {
  return wikiBaseName(name).split('-')[0]
}

function rebuildLookups(list: WikiIndexEntry[]): void {
  wikiByKey = new Map()
  cardByNameKey = new Map()
  cardByTitleKey = new Map()
  cards = []
  for (const e of list) {
    // First writer wins within a tier; tier order (not insertion) decides
    // precedence in entryFor. Same-tier collisions share a kind, so the choice
    // is styling-irrelevant.
    if (e.kind === 'wiki') {
      const key = normalizeWikiKey(wikiBaseName(e.name))
      if (!wikiByKey.has(key)) wikiByKey.set(key, e)
    } else {
      cards.push(e)
      const nameKey = normalizeWikiKey(e.name)
      if (!cardByNameKey.has(nameKey)) cardByNameKey.set(nameKey, e)
      const titleKey = normalizeWikiKey(e.title)
      if (!cardByTitleKey.has(titleKey)) cardByTitleKey.set(titleKey, e)
    }
  }
}

async function refresh(): Promise<void> {
  try {
    const list = await window.api.wikiGetIndex()
    if (entries) entries.value = list
    rebuildLookups(list)
    if (ready) ready.value = true
  } catch {
    // Vault may not exist yet (lazy-created); leave the mirror empty + not-ready.
  }
}

function ensureInit(): void {
  if (initialized) return
  initialized = true
  entries = ref<WikiIndexEntry[]>([])
  ready = ref(false)
  void refresh()
  // The shown space's index: a hidden space's changes are dropped, and showing
  // a space re-reads its own (WS35-11).
  window.api.onWikiChanged(onlyShown(() => void refresh()))
  window.api.onKanbanChanged(onlyShown(() => void refresh()))
  // Once per window, whichever component asks first: a detached scope, so the
  // callback doesn't leave when that component unmounts.
  effectScope(true).run(() => {
    useProjectLifecycle().onSpaceShow((next) => {
      if (next) void refresh()
    })
  })
}

export interface WikiIndexMirror {
  /** Reactive list of `{ name, title, kind }` nodes (wiki docs + cards). */
  entries: Ref<WikiIndexEntry[]>
  /** True once the first `wikiGetIndex()` has resolved. */
  ready: Ref<boolean>
  /** Force a re-pull (normally automatic on `wiki:changed`/`kanban:changed`). */
  refresh: () => Promise<void>
  /**
   * Best-effort synchronous resolution for render-time styling. Mirrors the
   * server precedence: wiki-filename → card-filename → card-title → ULID
   * prefix. Returns the matched node's kind, or `'broken'`.
   */
  resolveSync: (target: string) => WikiNodeKind | 'broken'
  /** The index entry a target best resolves to (for completion/preview), or null. */
  entryFor: (target: string) => WikiIndexEntry | null
  /** Absolute on-disk path for an index entry (needs an open project). */
  pathForEntry: (entry: WikiIndexEntry) => string
}

/**
 * Access the shared wiki index mirror (singleton). Safe to call from any
 * component/composable; the underlying state + IPC listeners initialise once.
 */
export function useWikiIndex(): WikiIndexMirror {
  ensureInit()
  const appStore = useAppStore()

  function entryFor(target: string): WikiIndexEntry | null {
    const key = normalizeWikiKey(target)
    // Mirror WikiService.resolveTarget precedence exactly:
    //   wiki-filename → card-filename → card-title → ULID-prefix → broken.
    const wiki = wikiByKey.get(key)
    if (wiki) return wiki
    const cardName = cardByNameKey.get(key)
    if (cardName) return cardName
    const cardTitle = cardByTitleKey.get(key)
    if (cardTitle) return cardTitle
    // ULID prefix — `[[01KTS4…]]` matches a card whose filename ULID starts with it.
    return cards.find((e) => isUlidPrefixMatch(target, taskIdFromCardName(e.name))) ?? null
  }

  function resolveSync(target: string): WikiNodeKind | 'broken' {
    const e = entryFor(target.trim())
    return e ? e.kind : 'broken'
  }

  function pathForEntry(entry: WikiIndexEntry): string {
    const root = appStore.currentProject?.path ?? ''
    const dir = entry.kind === 'wiki' ? WIKI_DIR : BOARD_DIR
    return `${root}/${dir}/${entry.name}.md`
  }

  return {
    entries: entries as Ref<WikiIndexEntry[]>,
    ready: ready as Ref<boolean>,
    refresh,
    resolveSync,
    entryFor,
    pathForEntry
  }
}

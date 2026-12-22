import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import { fileIcon } from '@renderer/utils/fileIcon'
import { notifyError } from '@renderer/utils/notifyError'
import { useIpcListener } from './useIpcListener'

/** One row of a panel empty state's recent list (`RecentFilesEmptyState`). */
export interface RecentEntry<T> {
  key: string
  icon: string
  label: string
  /** Dimmed text after the label (a directory). */
  detail?: string
  /** When the entry last changed; drawn as "3m ago". */
  stamp?: string | number
  /** Handed back by the empty state's `open` event. */
  value: T
}

export interface RecentGroup<T> {
  label: string
  entries: RecentEntry<T>[]
}

/** How many entries each section surfaces. */
const MAX_PER_GROUP = 5

/** Re-list at most this often while `fs:changed` bursts in. */
const REFRESH_DEBOUNCE_MS = 1500

export interface RecentDiskFilesOptions {
  /** The panel's own open history, absolute paths, newest first. */
  opened: () => string[]
  /** Which project files the "Recently modified" section offers. */
  include: (relativePath: string) => boolean
  /** Log prefix for a failed listing, e.g. `editor:empty-state`. */
  tag: string
  /**
   * List only while this holds (a Scope Deck: while it is open). Every listing
   * stats the whole project, so a closed deck should not track `fs:changed`.
   * Defaults to always.
   */
  active?: () => boolean
}

function basename(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path
}

function dirname(relativePath: string): string {
  const idx = relativePath.lastIndexOf('/')
  return idx > 0 ? relativePath.slice(0, idx) : ''
}

/**
 * A file row: its name, its directory as the dimmed detail, and the time it was
 * written when known. The value is the absolute path.
 */
export function fileEntry(
  path: string,
  relativePath: string,
  modified?: number
): RecentEntry<string> {
  const detail = dirname(relativePath)
  return {
    key: path,
    icon: fileIcon(path),
    label: basename(path),
    ...(detail ? { detail } : {}),
    ...(modified !== undefined ? { stamp: modified } : {}),
    value: path
  }
}

/** Keyed on the normalised path: on Windows the two lists disagree on slashes. */
function pathKey(path: string): string {
  return path.replace(/\\/g, '/')
}

/**
 * The Editor and Media empty states' file lists: "Recently opened" from the
 * panel's own history, then "Recently modified" from the project on disk (minus
 * anything already shown). The disk list is what carries a fresh checkout or an
 * agent's write burst, so it re-lists on `fs:changed`, debounced on the
 * trailing edge because every re-list stats the whole project.
 *
 * Entry values are absolute paths. Call `drop` when one fails to open, so a
 * deleted or moved file doesn't linger as a row that does nothing.
 */
export function useRecentDiskFiles(opts: RecentDiskFilesOptions): {
  groups: ComputedRef<RecentGroup<string>[]>
  /** Listing because `active` turned on; background re-lists don't count. */
  loading: Ref<boolean>
  drop: (path: string) => void
} {
  const appStore = useAppStore()
  const projectRoot = computed(() => appStore.currentProject?.path ?? '')

  /** Matching files listed by the main process, newest-written first. */
  const modifiedFiles = ref<{ path: string; relativePath: string; modified: number }[]>([])

  function toRelative(absolute: string): string {
    const root = pathKey(projectRoot.value.replace(/[\\/]+$/, ''))
    const norm = pathKey(absolute)
    return root && norm.startsWith(`${root}/`) ? norm.slice(root.length + 1) : norm
  }

  const groups = computed<RecentGroup<string>[]>(() => {
    const opened = opts.opened().slice(0, MAX_PER_GROUP)
    const shown = new Set(opened.map(pathKey))
    const modified = modifiedFiles.value
      .filter((f) => !shown.has(pathKey(f.path)))
      .slice(0, MAX_PER_GROUP)
    return [
      { label: 'Recently opened', entries: opened.map((p) => fileEntry(p, toRelative(p))) },
      {
        label: 'Recently modified',
        entries: modified.map((f) => fileEntry(f.path, f.relativePath, f.modified))
      }
    ].filter((g) => g.entries.length > 0)
  })

  async function load(): Promise<void> {
    const root = projectRoot.value
    if (!root) {
      modifiedFiles.value = []
      return
    }
    try {
      const files = await window.api.fsRecentFiles(root)
      modifiedFiles.value = files
        .filter((f) => opts.include(f.path))
        .map((f) => ({
          path: resolveProjectFilePath(f.path, root),
          relativePath: f.path,
          modified: f.modified
        }))
    } catch (err) {
      console.warn(`[${opts.tag}] could not list recent files`, err)
      modifiedFiles.value = []
    }
  }

  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  const active = opts.active ?? (() => true)
  const loading = ref(false)

  async function loadShown(): Promise<void> {
    loading.value = true
    await load()
    loading.value = false
  }

  watch(
    active,
    (on) => {
      if (on) void loadShown()
    },
    { immediate: true }
  )
  // The watcher is the only signal that the ordering has gone stale: an agent
  // writing while the panel sits empty is the common case.
  useIpcListener(window.api.onFsChanged, () => {
    if (!active()) return
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      void load()
    }, REFRESH_DEBOUNCE_MS)
  })
  onScopeDispose(() => {
    if (refreshTimer) clearTimeout(refreshTimer)
  })

  function drop(path: string): void {
    modifiedFiles.value = modifiedFiles.value.filter((f) => f.path !== path)
  }

  return { groups, loading, drop }
}

/**
 * Every project file `include` admits, as the rows a Scope Deck searches.
 * Listed each time `active` turns on (the deck opening), so a closed deck
 * costs nothing and an open one sees files created since it last opened.
 */
export function useProjectFileItems(
  include: (relativePath: string) => boolean,
  active: () => boolean
): { items: Ref<RecentEntry<string>[]>; loading: Ref<boolean> } {
  const appStore = useAppStore()
  const items = ref<RecentEntry<string>[]>([])
  const loading = ref(false)

  async function load(): Promise<void> {
    const root = appStore.currentProject?.path
    if (!root) {
      items.value = []
      return
    }
    loading.value = true
    try {
      const files = await window.api.fsListAllFiles(root)
      items.value = files
        .filter(include)
        .map((relativePath) => fileEntry(resolveProjectFilePath(relativePath, root), relativePath))
    } catch (error) {
      items.value = []
      notifyError({
        title: "Couldn't list project files",
        error,
        description: 'Recent files still work. Close and reopen the deck to retry.'
      })
    } finally {
      loading.value = false
    }
  }

  watch(active, (on) => {
    if (on) void load()
  })

  return { items, loading }
}

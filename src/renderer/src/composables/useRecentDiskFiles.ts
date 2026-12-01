import { computed, onScopeDispose, ref, type ComputedRef } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import { fileIcon } from '@renderer/utils/fileIcon'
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
}

function basename(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path
}

function dirname(relativePath: string): string {
  const idx = relativePath.lastIndexOf('/')
  return idx > 0 ? relativePath.slice(0, idx) : ''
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

  function entry(path: string, relativePath: string, modified?: number): RecentEntry<string> {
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

  const groups = computed<RecentGroup<string>[]>(() => {
    const opened = opts.opened().slice(0, MAX_PER_GROUP)
    const shown = new Set(opened.map(pathKey))
    const modified = modifiedFiles.value
      .filter((f) => !shown.has(pathKey(f.path)))
      .slice(0, MAX_PER_GROUP)
    return [
      { label: 'Recently opened', entries: opened.map((p) => entry(p, toRelative(p))) },
      {
        label: 'Recently modified',
        entries: modified.map((f) => entry(f.path, f.relativePath, f.modified))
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

  void load()
  // The watcher is the only signal that the ordering has gone stale: an agent
  // writing while the panel sits empty is the common case.
  useIpcListener(window.api.onFsChanged, () => {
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

  return { groups, drop }
}

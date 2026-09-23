import { ref, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'

/**
 * A per-project, localStorage-backed "recently opened" ring — newest first,
 * capped at `max`. Drives the panel empty states (artifacts WS14-10, media
 * WS9-14). Each call creates one module-level list; the owning module keeps
 * the handle so opener and empty state share it.
 *
 * There is no project-open hook to hang loading off, so every read and write
 * re-checks the current project first; a switch reloads the list, and re-reading
 * localStorage is cheap.
 */
export interface ProjectRecents {
  /** The current project's list, loaded if needed. */
  use: () => Ref<string[]>
  /** Push `item` to the front of the list and persist it. */
  record: (item: string) => void
  /** Drop `item` — used when opening it turns out to fail. */
  forget: (item: string) => void
}

export function createProjectRecents(namespace: string, max: number): ProjectRecents {
  const recents = ref<string[]>([])
  /** Project the in-memory list belongs to, so a project switch reloads it. */
  let loadedFor: string | null = null

  function storageKey(path: string): string {
    return `${namespace}:${path}`
  }

  function ensureLoaded(): string | null {
    const path = useAppStore().currentProject?.path ?? null
    if (path === loadedFor) return path

    loadedFor = path
    recents.value = []
    if (!path) return null

    try {
      const raw = localStorage.getItem(storageKey(path))
      const parsed: unknown = raw ? JSON.parse(raw) : []
      if (Array.isArray(parsed)) {
        recents.value = parsed.filter((p): p is string => typeof p === 'string')
      }
    } catch {
      // Corrupt entry — an empty recents list is a fine thing to fall back to.
    }
    return path
  }

  function persist(next: string[]): void {
    const path = ensureLoaded()
    if (!path) return
    recents.value = next
    try {
      localStorage.setItem(storageKey(path), JSON.stringify(next))
    } catch {
      // Quota or a locked-down storage backend — recents are a nicety, not state
      // anything depends on.
    }
  }

  return {
    use() {
      ensureLoaded()
      return recents
    },
    record(item) {
      if (!item) return
      ensureLoaded()
      persist([item, ...recents.value.filter((p) => p !== item)].slice(0, max))
    },
    forget(item) {
      ensureLoaded()
      if (recents.value.includes(item)) persist(recents.value.filter((p) => p !== item))
    }
  }
}

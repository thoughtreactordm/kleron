import { ref, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'

/**
 * Recently-opened artifacts (WS14-10).
 *
 * Mirrors the wiki store's `recents` — a per-project, localStorage-backed ring
 * of ids, newest first, driving the ArtifactPanel's empty state. It lives in a
 * plain module rather than a Pinia store because artifact panel state already
 * does (see `useArtifactPanel`), and a list of ids does not justify a store of
 * its own.
 *
 * "Opened" is deliberately separate from what `artifactsList()` already tells
 * us: the store's `updated` orders by when an *agent* last wrote, which is not
 * the same as what the user was last looking at.
 */

const MAX_RECENTS = 10

const recents = ref<string[]>([])

/** Project the in-memory list belongs to, so a project switch reloads it. */
let loadedFor: string | null = null

function storageKey(path: string): string {
  return `kleron-artifact-recents:${path}`
}

/**
 * Load the list for the current project if it isn't already in memory. Called
 * from both the reader and the writer — there is no project-open hook here to
 * hang initialisation off, and re-reading localStorage is cheap.
 */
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
      recents.value = parsed.filter((id): id is string => typeof id === 'string')
    }
  } catch {
    // Corrupt entry — an empty recents list is a fine thing to fall back to.
  }
  return path
}

/** Push `artifactId` to the front of the list and persist it. */
export function recordArtifactVisit(artifactId: string): void {
  if (!artifactId) return
  const path = ensureLoaded()
  if (!path) return

  recents.value = [artifactId, ...recents.value.filter((id) => id !== artifactId)].slice(
    0,
    MAX_RECENTS
  )
  try {
    localStorage.setItem(storageKey(path), JSON.stringify(recents.value))
  } catch {
    // Quota or a locked-down storage backend — recents are a nicety, not state
    // anything depends on.
  }
}

export function useArtifactRecents(): { recents: Ref<string[]> } {
  ensureLoaded()
  return { recents }
}

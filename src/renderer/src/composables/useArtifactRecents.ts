import type { Ref } from 'vue'
import { createProjectRecents } from '@renderer/composables/useProjectRecents'

/**
 * Recently-opened artifacts (WS14-10).
 *
 * A per-project ring of ids, newest first, driving the ArtifactPanel's empty
 * state. It lives in a plain module rather than a Pinia store because artifact
 * panel state already does (see `useArtifactPanel`), and a list of ids does not
 * justify a store of its own.
 *
 * "Opened" is deliberately separate from what `artifactsList()` already tells
 * us: the store's `updated` orders by when an *agent* last wrote, which is not
 * the same as what the user was last looking at.
 */

const artifactRecents = createProjectRecents('kleron-artifact-recents', 10)

/** Push `artifactId` to the front of the list and persist it. */
export function recordArtifactVisit(artifactId: string): void {
  artifactRecents.record(artifactId)
}

export function useArtifactRecents(): { recents: Ref<string[]> } {
  return { recents: artifactRecents.use() }
}

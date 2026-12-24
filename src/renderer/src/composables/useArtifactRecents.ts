import type { Ref } from 'vue'
import { createProjectRecents } from '@renderer/composables/useProjectRecents'

/**
 * Per-project ring of recently opened artifact ids, newest first. "Opened" is kept apart from
 * `artifactsList()`: its `updated` tracks when an agent last wrote, not what the user last looked
 * at.
 */

const artifactRecents = createProjectRecents('kleron-artifact-recents', 10)

/** Push `artifactId` to the front of the list and persist it. */
export function recordArtifactVisit(artifactId: string): void {
  artifactRecents.record(artifactId)
}

export function useArtifactRecents(): { recents: Ref<string[]> } {
  return { recents: artifactRecents.use() }
}

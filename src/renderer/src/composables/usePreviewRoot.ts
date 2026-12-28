// Renderer side of the shared rule in `resolvePreviewRootFrom`: the active repo by default, or the
// PM root when `preview.defaultCwd` is 'pmRoot'. Main resolves the agent tools' target with the
// same helper, so the panel and the agent bind the same session.

import { computed, type ComputedRef } from 'vue'
import { resolvePreviewRootFrom } from '@shared/preview/previewRoot'
import type { SpaceId } from '@shared/spaces'
import { useAppStore } from '../stores/app'
import { useWorkspaceStore } from '../stores/workspace'
import { useSettingsStore } from '../stores/settings'
import { useSpaceGrid } from './spaceGrids'

/** Active repo path for a specific live space (or null if its workspace isn't loaded yet). */
function activeRepoPathFor(spaceId: SpaceId): string | null {
  const ws = useWorkspaceStore().workspaceFor(spaceId)
  if (!ws) return null
  if (ws.activeRepo.kind === 'worktree') return ws.activeRepo.path
  return ws.folders.find((f) => f.id === ws.activeRepo.folderId)?.path ?? null
}

/** Plain (non-reactive) resolution — safe to call from stores/actions. */
export function resolvePreviewRoot(spaceId?: SpaceId | null): string | null {
  if (spaceId) {
    return resolvePreviewRootFrom(
      useAppStore().projectFor(spaceId)?.path ?? null,
      activeRepoPathFor(spaceId),
      useSettingsStore().get('preview.defaultCwd')
    )
  }
  return resolvePreviewRootFrom(
    useAppStore().currentProject?.path ?? null,
    useWorkspaceStore().activeRepoPath ?? null,
    useSettingsStore().get('preview.defaultCwd')
  )
}

/**
 * Reactive preview root for component code. Inside a warm space's grid it pins to that grid's own
 * space, so a hidden PreviewPanel never rebinds to the incoming space's session and fights over
 * its native view.
 */
export function usePreviewRoot(): { previewRoot: ComputedRef<string | null> } {
  const grid = useSpaceGrid()
  const previewRoot = computed<string | null>(() => resolvePreviewRoot(grid?.spaceId ?? null))
  return { previewRoot }
}

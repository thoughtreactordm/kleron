// =============================================================================
// usePreviewRoot — resolve which folder the Preview panel targets
// =============================================================================
// Renderer wrapper over the shared rule (`resolvePreviewRootFrom`, WS18-6 D4):
// active repo by default, `preview.defaultCwd: 'pmRoot'` pins the PM root. Main
// resolves the agent tools' target with the same helper, so the panel and the
// agent always bind the same session.
// =============================================================================

import { computed, type ComputedRef } from 'vue'
import { resolvePreviewRootFrom } from '@shared/preview/previewRoot'
import { useAppStore } from '../stores/app'
import { useWorkspaceStore } from '../stores/workspace'
import { useSettingsStore } from '../stores/settings'

/** Plain (non-reactive) resolution — safe to call from stores/actions. */
export function resolvePreviewRoot(): string | null {
  return resolvePreviewRootFrom(
    useAppStore().currentProject?.path ?? null,
    useWorkspaceStore().activeRepoPath ?? null,
    useSettingsStore().get('preview.defaultCwd')
  )
}

/** Reactive preview target root for use in component/computed contexts. */
export function usePreviewRoot(): { previewRoot: ComputedRef<string | null> } {
  const previewRoot = computed<string | null>(() => resolvePreviewRoot())
  return { previewRoot }
}

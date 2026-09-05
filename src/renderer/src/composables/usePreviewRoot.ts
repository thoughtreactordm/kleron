// =============================================================================
// usePreviewRoot — resolve which folder the Preview panel targets
// =============================================================================
// Mirrors the terminal's `resolveNewTerminalCwd` (WS19-14): the preview dev
// server follows the active repo (the Picker target — a workspace folder or the
// active worktree) by default, so with kleron + kleron-site in the workspace and
// kleron-site selected, `npm run dev` runs in kleron-site. Setting
// `preview.defaultCwd` to `pmRoot` pins it to the opened project instead. Both
// scopes fall back to each other, then to null.
// =============================================================================

import { computed, type ComputedRef } from 'vue'
import { useAppStore } from '../stores/app'
import { useWorkspaceStore } from '../stores/workspace'
import { useSettingsStore } from '../stores/settings'

/** Plain (non-reactive) resolution — safe to call from stores/actions. */
export function resolvePreviewRoot(): string | null {
  const pmRoot = useAppStore().currentProject?.path ?? null
  const activeRepo = useWorkspaceStore().activeRepoPath ?? null
  if (useSettingsStore().get('preview.defaultCwd') === 'pmRoot') {
    return pmRoot ?? activeRepo
  }
  return activeRepo ?? pmRoot
}

/** Reactive preview target root for use in component/computed contexts. */
export function usePreviewRoot(): { previewRoot: ComputedRef<string | null> } {
  const previewRoot = computed<string | null>(() => resolvePreviewRoot())
  return { previewRoot }
}

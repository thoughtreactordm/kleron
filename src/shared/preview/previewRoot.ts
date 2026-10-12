// =============================================================================
// Preview target root — the one rule every preview entry point uses (WS18-6, D4)
// =============================================================================
// The preview dev server follows the active repo (a workspace folder or the
// active worktree) by default, mirroring the terminal (WS19-14). Setting
// `preview.defaultCwd` to `pmRoot` pins it to the PM root instead. Both scopes
// fall back to each other, then to null.
//
// Pure so main (projectState + SettingsService) and the renderer (its stores)
// resolve the same folder: the panel, the palette, the Kanban start and the
// agent tools must never disagree about which dev server they mean.
// =============================================================================

import type { WorkingDirScope } from '../settings/types'

export function resolvePreviewRootFrom(
  pmRoot: string | null,
  activeRepo: string | null,
  defaultCwd: WorkingDirScope
): string | null {
  if (defaultCwd === 'pmRoot') return pmRoot ?? activeRepo
  return activeRepo ?? pmRoot
}

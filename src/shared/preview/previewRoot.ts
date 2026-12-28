// Pure so main and the renderer resolve the same folder. `preview.defaultCwd` picks the scope:
// `pmRoot` pins the PM root, otherwise the active repo. Each scope falls back to the other, then
// to null.

import type { WorkingDirScope } from '../settings/types'

export function resolvePreviewRootFrom(
  pmRoot: string | null,
  activeRepo: string | null,
  defaultCwd: WorkingDirScope
): string | null {
  if (defaultCwd === 'pmRoot') return pmRoot ?? activeRepo
  return activeRepo ?? pmRoot
}

// =============================================================================
// archiveFile — soft-delete a file into an `.arch/` sibling folder.
// =============================================================================
// Shared by WikiService and KanbanService so deleting a wiki doc or kanban card
// can preserve it for posterity instead of unlinking. Electron-free (pure fs)
// so both services stay unit-testable in a node environment.
//
// The `.arch/` folder is dot-prefixed on purpose: the vault walker
// (`walkMarkdown`) and the board/vault listers already skip dot entries, so an
// archived file never re-appears in listings, search, or the link index.
// =============================================================================

import fs from 'fs/promises'
import path from 'path'
import { statOrNull } from './fileOps'

/** Name of the soft-delete folder created within an item's parent directory. */
export const ARCHIVE_DIR = '.arch'

/**
 * Move `absFile` into an `.arch/` subfolder of its parent directory, preserving
 * the original filename. On a name collision in `.arch/`, a filesystem-safe
 * timestamp suffix is appended so an earlier archived copy is never clobbered.
 * Returns the archived absolute path.
 */
export async function archiveFile(absFile: string): Promise<string> {
  const archDir = path.join(path.dirname(absFile), ARCHIVE_DIR)
  await fs.mkdir(archDir, { recursive: true })

  const base = path.basename(absFile)
  let dest = path.join(archDir, base)
  if (await statOrNull(dest)) {
    const ext = path.extname(base)
    const stem = base.slice(0, base.length - ext.length)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    dest = path.join(archDir, `${stem}.${stamp}${ext}`)
  }

  await fs.rename(absFile, dest)
  return dest
}

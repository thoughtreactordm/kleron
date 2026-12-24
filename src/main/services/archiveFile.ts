// Soft-deletes files into an `.arch/` sibling folder, shared by WikiService and KanbanService;
// pure fs, no Electron. Dot-prefixed on purpose: `walkMarkdown` and the board/vault listers skip
// dot entries, so archived files stay out of listings, search and the link index.

import fs from 'fs/promises'
import path from 'path'
import { statOrNull } from './fileOps'

export const ARCHIVE_DIR = '.arch'

/**
 * On a name collision a filesystem-safe timestamp suffix is added, so an earlier archived copy is
 * never clobbered. Returns the archived absolute path.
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

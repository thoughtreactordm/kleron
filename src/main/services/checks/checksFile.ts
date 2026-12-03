// =============================================================================
// checks.json loader (WS43-3, spec-spec-to-ship §v1 F, K24)
// =============================================================================
// Reads `<pmRoot>/.kleron/checks.json` per call, so an edit applies on the
// next read without a restart. The KanbanWatcher already watches `.kleron/`,
// so a change to this file refreshes the board snapshot that carries its
// state. Electron-free so the runner and tests can import it.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { KLERON_DIR } from '../../../shared/kanban'
import {
  CHECKS_FILE,
  parseChecksFile,
  serializeChecksFile,
  suggestChecksFile,
  type ChecksState,
  type ChecksSuggestion
} from '../../../shared/checks'
import { readPackageJson } from '../../preview/previewSupportDetection'

export function checksFilePath(root: string): string {
  return path.join(root, KLERON_DIR, CHECKS_FILE)
}

/** True when the project has a `checks.json`, valid or not (K45 keys the Verify column on this). */
export function hasChecksFile(root: string): boolean {
  return fs.existsSync(checksFilePath(root))
}

/** Load and validate the project's checks. */
export function readChecks(root: string): ChecksState {
  let text: string
  try {
    text = fs.readFileSync(checksFilePath(root), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' }
    return { status: 'invalid', error: `could not be read (${(err as Error).message})` }
  }
  const result = parseChecksFile(text)
  return result.ok
    ? { status: 'ok', checks: result.checks }
    : { status: 'invalid', error: result.error }
}

/**
 * The file "Set up checks" would write: null when `checks.json` already
 * exists or package.json has none of the scripts (reuses Preview's
 * package.json reader).
 */
export function suggestChecks(root: string): ChecksSuggestion | null {
  if (hasChecksFile(root)) return null
  const file = suggestChecksFile(readPackageJson(root)?.scripts)
  return file ? { file, text: serializeChecksFile(file) } : null
}

/**
 * Write the suggested `checks.json`. Refuses to overwrite an existing file.
 * The caller adds the Verify column (KanbanService does on its next read).
 */
export function writeSuggestedChecks(root: string): void {
  const suggestion = suggestChecks(root)
  if (!suggestion) {
    throw new Error(
      hasChecksFile(root)
        ? '.kleron/checks.json already exists.'
        : 'package.json has no lint, typecheck, tsc or test script to build checks from.'
    )
  }
  fs.mkdirSync(path.dirname(checksFilePath(root)), { recursive: true })
  fs.writeFileSync(checksFilePath(root), suggestion.text, { encoding: 'utf8', flag: 'wx' })
}

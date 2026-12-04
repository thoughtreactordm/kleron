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
  type ChecksSuggestion,
  type ProjectSignals
} from '../../../shared/checks'
import { isWindows } from '@shared/platform'
import { resolveLoginShellPATH } from '../../platform/environment'
import { resolveExecutable } from '../../platform/executable'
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

function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    // absent: the project doesn't use that tool
    return undefined
  }
}

const PYTHON_CONFIG = /^(pyproject\.toml|setup\.cfg|requirements[\w.-]*\.txt)$/

/** The Python a check runs tools with when no uv/Poetry/PDM lockfile picks one. */
function pythonOnPath(): string {
  if (isWindows()) return 'python'
  const pathEnv = resolveLoginShellPATH() ?? undefined
  return resolveExecutable('python3', { pathEnv }) || !resolveExecutable('python', { pathEnv })
    ? 'python3'
    : 'python'
}

/** What the project root shows "Set up checks" (manifests, lockfiles, tool configs). */
export function projectSignals(root: string): ProjectSignals {
  let files: string[] = []
  try {
    files = fs.readdirSync(root)
  } catch (err) {
    console.warn('[checks] could not list the project root for a checks suggestion', { root }, err)
  }
  const pythonFiles = files.filter((f) => PYTHON_CONFIG.test(f))
  const pythonConfig = pythonFiles.map((f) => readText(path.join(root, f)) ?? '').join('\n')
  const python = pythonFiles.length > 0 || files.includes('conftest.py')
  const locked = ['uv.lock', 'poetry.lock', 'pdm.lock'].some((f) => files.includes(f))
  return {
    scripts: readPackageJson(root)?.scripts,
    files,
    ...(pythonConfig && { pythonConfig }),
    ...(files.includes('Cargo.toml') && { cargoToml: readText(path.join(root, 'Cargo.toml')) }),
    ...(python && !locked && { python: pythonOnPath() })
  }
}

/**
 * The file "Set up checks" would write: null when `checks.json` already
 * exists or the project shows no typecheck, lint or test tooling.
 */
export function suggestChecks(root: string): ChecksSuggestion | null {
  if (hasChecksFile(root)) return null
  const file = suggestChecksFile(projectSignals(root))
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
        : 'Found no typecheck, lint or test setup to build checks from (package.json scripts, pyproject.toml, Cargo.toml or go.mod).'
    )
  }
  fs.mkdirSync(path.dirname(checksFilePath(root)), { recursive: true })
  fs.writeFileSync(checksFilePath(root), suggestion.text, { encoding: 'utf8', flag: 'wx' })
}

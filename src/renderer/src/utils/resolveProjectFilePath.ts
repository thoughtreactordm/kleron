const ABSOLUTE_PATH_RE = /^(?:[a-zA-Z]:[\\/]|[\\/]{2}|\/)/
const WINDOWS_ABSOLUTE_RE = /^(?:[a-zA-Z]:[\\/]|[\\/]{2})/

/**
 * One spelling per file, so the editor's tab dedupe (`filepath ===`) sees
 * `C:/a/b.ts` and `c:\a\b.ts` as the same file. Windows drive and UNC paths
 * take backslashes and an upper-case drive letter, matching what a relative
 * path resolved against a Windows root produces. POSIX paths are unchanged.
 */
export function normalizeFileIdentity(filePath: string): string {
  if (!WINDOWS_ABSOLUTE_RE.test(filePath)) return filePath
  const backslashed = filePath.replace(/\//g, '\\')
  return /^[a-z]:/.test(backslashed)
    ? backslashed[0].toUpperCase() + backslashed.slice(1)
    : backslashed
}

/** Resolve chat- and navigation-provided paths to a stable absolute file identity. */
export function resolveProjectFilePath(filePath: string, projectRoot?: string): string {
  if (ABSOLUTE_PATH_RE.test(filePath)) return normalizeFileIdentity(filePath)
  if (!projectRoot) return filePath

  const separator = projectRoot.includes('\\') && !projectRoot.includes('/') ? '\\' : '/'
  const root = projectRoot.replace(/[\\/]+$/, '')
  const relative = filePath.replace(/^(?:\.([\\/]))+/, '').replace(/^[\\/]+/, '')
  return normalizeFileIdentity(`${root}${separator}${relative.replace(/[\\/]/g, separator)}`)
}

/**
 * The outcome of {@link lookupProjectFile}. A miss says why, so the caller can
 * tell the user the truth: the file is missing, or it exists somewhere Kleron
 * may not read (main refuses paths outside the open workspace).
 */
export type ProjectFileLookup =
  | { path: string }
  | {
      path: null
      reason: 'missing' | 'outside-workspace'
      /** Distinct roots the path was tried against (0 for an absolute path). */
      searchedRoots: number
    }

/**
 * Whether `fs:exists` found the path, or refused it as outside the workspace.
 * With no workspace open there is nothing to search, so that reads as missing.
 */
async function probe(candidate: string): Promise<'found' | 'missing' | 'outside-workspace'> {
  const { exists, reason } = await window.api.fsExists(candidate)
  if (exists) return 'found'
  return reason === 'outside-workspace' ? 'outside-workspace' : 'missing'
}

/**
 * Find `filePath`, trying it against each root in order. Absolute paths are
 * checked as-is first. Roots that are null/undefined/empty or duplicates are
 * skipped. Used so a chat running in an agent worktree can still open files
 * that only exist in the main checkout (gitignored plans, delegate output).
 *
 * A POSIX-rooted path that does not exist (`/src/app.ts`) is retried against
 * the roots: agents often write repo paths with a leading slash.
 */
export async function lookupProjectFile(
  filePath: string,
  roots: ReadonlyArray<string | null | undefined>
): Promise<ProjectFileLookup> {
  let refused = false
  if (ABSOLUTE_PATH_RE.test(filePath)) {
    const identity = normalizeFileIdentity(filePath)
    const result = await probe(identity)
    if (result === 'found') return { path: identity }
    refused = result === 'outside-workspace'
    if (WINDOWS_ABSOLUTE_RE.test(filePath)) {
      return { path: null, reason: refused ? 'outside-workspace' : 'missing', searchedRoots: 0 }
    }
  }

  const seenRoots = new Set<string>()
  const candidates: string[] = []

  for (const root of roots) {
    if (!root || !root.trim()) continue
    if (seenRoots.has(root)) continue
    seenRoots.add(root)

    const resolved = resolveProjectFilePath(filePath.replace(/^\/+/, ''), root)
    if (!candidates.includes(resolved)) {
      candidates.push(resolved)
    }
  }
  const searchedRoots = candidates.length

  if (candidates.length === 0 && !ABSOLUTE_PATH_RE.test(filePath)) candidates.push(filePath)

  for (const candidate of candidates) {
    const result = await probe(candidate)
    if (result === 'found') return { path: candidate }
    if (result === 'outside-workspace') refused = true
  }

  return { path: null, reason: refused ? 'outside-workspace' : 'missing', searchedRoots }
}

/** {@link lookupProjectFile}, reduced to the found path or null. */
export async function findExistingProjectFile(
  filePath: string,
  roots: ReadonlyArray<string | null | undefined>
): Promise<string | null> {
  return (await lookupProjectFile(filePath, roots)).path
}

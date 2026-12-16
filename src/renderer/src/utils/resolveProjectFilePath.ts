const ABSOLUTE_PATH_RE = /^(?:[a-zA-Z]:[\\/]|[\\/]{2}|\/)/
const WINDOWS_ABSOLUTE_RE = /^(?:[a-zA-Z]:[\\/]|[\\/]{2})/

/** The user's own directories, as main hands them over (WS31-9). */
export interface UserDirs {
  home: string
  appData: string
  localAppData: string
}

const HOME_RELATIVE_RE =
  /^(?:~(?:[\\/]|$)|%(?:APPDATA|LOCALAPPDATA|USERPROFILE|HOME)%|\$HOME(?:[\\/]|$)|AppData[\\/])/i

/** True for `~/…`, `%APPDATA%\…`, `$HOME/…`, and a bare `AppData\…` path. */
export function isHomeRelativePath(filePath: string): boolean {
  return HOME_RELATIVE_RE.test(filePath)
}

function joinUserDir(root: string, rest: string): string {
  const separator = root.includes('\\') ? '\\' : '/'
  const trimmed = rest.replace(/^[\\/]+/, '')
  if (!trimmed) return normalizeFileIdentity(root)
  return normalizeFileIdentity(
    `${root.replace(/[\\/]+$/, '')}${separator}${trimmed.replace(/[\\/]/g, separator)}`
  )
}

/**
 * Expand a home-relative path against the user's directories (WS31-9).
 * Expansion only resolves the anchor; whether the file may open is still
 * main's outside-workspace decision. Non-home-relative paths pass through.
 */
export function expandUserPath(filePath: string, dirs: UserDirs): string {
  const env = /^%(APPDATA|LOCALAPPDATA|USERPROFILE|HOME)%[\\/]?(.*)$/i.exec(filePath)
  if (env) {
    const name = env[1].toUpperCase()
    const root =
      name === 'APPDATA' ? dirs.appData : name === 'LOCALAPPDATA' ? dirs.localAppData : dirs.home
    return joinUserDir(root, env[2])
  }
  if (/^~(?:[\\/]|$)/.test(filePath) || /^\$HOME(?:[\\/]|$)/.test(filePath)) {
    return joinUserDir(dirs.home, filePath.replace(/^~|^\$HOME/, ''))
  }
  if (/^AppData[\\/]/i.test(filePath)) return joinUserDir(dirs.home, filePath)
  return filePath
}

const userDirsCache = new WeakMap<() => Promise<unknown>, Promise<UserDirs | undefined>>()

/** Lazily fetch and cache user directories from main once per preload getter. */
async function getUserDirs(): Promise<UserDirs | undefined> {
  const getter = (window.api as { getUserDirs?: () => Promise<unknown> }).getUserDirs
  if (typeof getter !== 'function') return undefined
  let cached = userDirsCache.get(getter)
  if (!cached) {
    cached = getter()
      .then((dirs) => {
        if (!dirs || typeof dirs !== 'object') return undefined
        const { home, appData, localAppData } = dirs as Partial<UserDirs>
        return typeof home === 'string' &&
          typeof appData === 'string' &&
          typeof localAppData === 'string'
          ? { home, appData, localAppData }
          : undefined
      })
      .catch(() => {
        // IPC unavailable or transiently failed; evict so a later lookup can retry.
        userDirsCache.delete(getter)
        return undefined
      })
    userDirsCache.set(getter, cached)
  }
  return cached
}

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
  // WS31-9: expand `~/…`, `%APPDATA%\…`, `$HOME/…` against the user's
  // directories first, so the probe judges the real location (and reports it
  // outside the workspace) instead of missing under the project. A bare
  // `AppData\…` is ambiguous — the project may genuinely hold an `AppData`
  // folder — so it is deferred: the root candidates below get first claim,
  // and only a miss there falls back to the home expansion (see the end).
  const bareAppData = /^AppData[\\/]/i.test(filePath)
  if (!bareAppData && isHomeRelativePath(filePath)) {
    const dirs = await getUserDirs()
    if (dirs) filePath = expandUserPath(filePath, dirs)
  }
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

  // Bare `AppData\…` missed under every root: retry against the user's home,
  // which is the incident spelling WS31-9 exists for (an agent quoting
  // `AppData\Roaming\Kleron-dev\settings.json` from the user profile).
  if (bareAppData) {
    const dirs = await getUserDirs()
    if (dirs) {
      const identity = normalizeFileIdentity(expandUserPath(filePath, dirs))
      const result = await probe(identity)
      if (result === 'found') return { path: identity }
      if (result === 'outside-workspace') refused = true
    }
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

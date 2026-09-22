import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'

export interface ResolveExecutableOptions {
  /** Additional directories to check before searching PATH */
  extraDirs?: string[]
  /** Custom PATH environment string override */
  pathEnv?: string
  /** Custom PATHEXT environment string override (Windows only) */
  pathExt?: string
  /** If true, resolves symlinks via fs.realpathSync (e.g. bundle root discovery) */
  realpath?: boolean
  /** If true, bypasses in-memory caching */
  noCache?: boolean
}

const _executableCache = new Map<string, string | null>()

/**
 * Clears the in-memory executable resolution cache.
 */
export function clearExecutableCache(): void {
  _executableCache.clear()
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

function applyRealpath(filePath: string | null, realpath?: boolean): string | null {
  if (!filePath || !realpath) return filePath
  try {
    return fs.realpathSync(filePath)
  } catch {
    return filePath
  }
}

function buildCacheKey(
  platform: string,
  command: string,
  options?: ResolveExecutableOptions
): string | null {
  // Only cache standard lookups or lookups with serializable simple options
  if (options?.noCache) return null
  const extra = options?.extraDirs?.join(';') ?? ''
  // Key on the *effective* PATH/PATHEXT, not just an explicit override. A
  // GUI-launched app on macOS inherits a minimal PATH, so a lookup made before
  // resolveLoginShellPATH() enriches the environment resolves to null — and
  // keying on '' would return that null forever afterwards, which is precisely
  // the discovery failure this subsystem exists to prevent. Including the PATH
  // makes the enriched environment a different key, so it re-probes.
  //
  // This does not invalidate on a binary being installed or removed under an
  // unchanged PATH; call clearExecutableCache() for that.
  const pEnv = options?.pathEnv ?? process.env.PATH ?? ''
  const pExt = options?.pathExt ?? process.env.PATHEXT ?? ''
  const real = options?.realpath ? '1' : '0'
  return `${platform}:${command}:${extra}:${pEnv}:${pExt}:${real}`
}

/**
 * Resolves an executable on Windows systems by inspecting direct paths,
 * where.exe system resolution, and PATH/PATHEXT directory scanning.
 */
export function resolveWindowsExecutable(
  command: string,
  options?: ResolveExecutableOptions
): string | null {
  if (!command || !command.trim()) return null

  const trimmed = command.trim()
  const cacheKey = buildCacheKey('win32', trimmed, options)
  if (cacheKey && _executableCache.has(cacheKey)) {
    return _executableCache.get(cacheKey)!
  }

  const rawPathExt = options?.pathExt ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD'
  const pathExts = rawPathExt
    .split(';')
    .map((ext) => ext.trim().toLowerCase())
    .filter(Boolean)

  const hasExt = Boolean(path.extname(trimmed))
  const extensionsToTry = hasExt ? [''] : ['', ...pathExts]

  const resolveAndCache = (result: string | null): string | null => {
    const finalResult = applyRealpath(result ? path.normalize(result) : null, options?.realpath)
    if (cacheKey) {
      _executableCache.set(cacheKey, finalResult)
    }
    return finalResult
  }

  // 1. Direct path check if command is absolute or contains path separators
  if (path.isAbsolute(trimmed) || trimmed.includes(path.sep) || trimmed.includes('/')) {
    for (const ext of extensionsToTry) {
      const candidate = ext ? `${trimmed}${ext}` : trimmed
      if (isRegularFile(candidate)) {
        return resolveAndCache(candidate)
      }
    }
    return resolveAndCache(null)
  }

  // 2. Extra directory probing if provided
  if (options?.extraDirs?.length) {
    for (const dir of options.extraDirs) {
      for (const ext of extensionsToTry) {
        const candidate = path.join(dir, ext ? `${trimmed}${ext}` : trimmed)
        if (isRegularFile(candidate)) {
          return resolveAndCache(candidate)
        }
      }
    }
  }

  // 3. Try where.exe for system / PATH / WindowsApps alias resolution
  const queryCandidates = hasExt ? [trimmed] : [`${trimmed}.exe`, trimmed]
  for (const query of queryCandidates) {
    try {
      const out = execFileSync('where.exe', [query], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000
      })
      const lines = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
      for (const line of lines) {
        if (isRegularFile(line)) {
          return resolveAndCache(line)
        }
      }
    } catch {
      // where.exe exits with code 1 if not found or is unavailable (e.g. on non-Windows test runner)
    }
  }

  // 4. Fallback: manual PATH directory scan
  const pathEnv = options?.pathEnv ?? process.env.PATH ?? ''
  const pathDirs = pathEnv
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)

  for (const dir of pathDirs) {
    for (const ext of extensionsToTry) {
      const candidate = path.join(dir, ext ? `${trimmed}${ext}` : trimmed)
      if (isRegularFile(candidate)) {
        return resolveAndCache(candidate)
      }
    }
  }

  return resolveAndCache(null)
}

/**
 * Resolves an executable on POSIX systems (macOS, Linux) using X_OK and PATH scanning.
 */
export function resolvePosixExecutable(
  command: string,
  options?: ResolveExecutableOptions
): string | null {
  if (!command || !command.trim()) return null

  const trimmed = command.trim()
  const cacheKey = buildCacheKey('posix', trimmed, options)
  if (cacheKey && _executableCache.has(cacheKey)) {
    return _executableCache.get(cacheKey)!
  }

  const resolveAndCache = (result: string | null): string | null => {
    const finalResult = applyRealpath(result ? path.normalize(result) : null, options?.realpath)
    if (cacheKey) {
      _executableCache.set(cacheKey, finalResult)
    }
    return finalResult
  }

  function canExecute(target: string): boolean {
    try {
      if (process.platform !== 'win32') {
        fs.accessSync(target, fs.constants.X_OK)
      }
      return isRegularFile(target)
    } catch {
      return false
    }
  }

  // 1. Direct path check if command is absolute or contains path separators
  if (path.isAbsolute(trimmed) || trimmed.includes(path.sep) || trimmed.includes('/')) {
    if (canExecute(trimmed)) {
      return resolveAndCache(trimmed)
    }
    return resolveAndCache(null)
  }

  // 2. Extra directory probing if provided
  if (options?.extraDirs?.length) {
    for (const dir of options.extraDirs) {
      const candidate = path.join(dir, trimmed)
      if (canExecute(candidate)) {
        return resolveAndCache(candidate)
      }
    }
  }

  // 3. Search directories in PATH
  const pathEnv = options?.pathEnv ?? process.env.PATH ?? ''
  const pathDirs = pathEnv
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)

  for (const dir of pathDirs) {
    const candidate = path.join(dir, trimmed)
    if (canExecute(candidate)) {
      return resolveAndCache(candidate)
    }
  }

  return resolveAndCache(null)
}

/**
 * Unified cross-platform executable resolver.
 * Dispatches to Windows or POSIX resolution logic based on process.platform.
 */
export function resolveExecutable(
  command: string,
  options?: ResolveExecutableOptions
): string | null {
  if (process.platform === 'win32') {
    return resolveWindowsExecutable(command, options)
  }
  return resolvePosixExecutable(command, options)
}

/**
 * Resolves an executable and canonicalizes its real filesystem path (following symlinks).
 * Useful for locating bundled resources relative to application roots.
 */
export function resolveRealExecutable(
  command: string,
  options?: Omit<ResolveExecutableOptions, 'realpath'>
): string | null {
  return resolveExecutable(command, { ...options, realpath: true })
}

/**
 * Verifies if an executable can be invoked successfully with given arguments.
 */
export function canRunExecutable(command: string, args: string[] = ['--version']): boolean {
  try {
    execFileSync(command, args, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

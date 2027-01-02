import { isWindows } from '@shared/platform'
import fs from 'fs'
import path from 'path'
import { execFileSync } from './process'
import { homedir } from 'os'

export interface ResolveExecutableOptions {
  /** Additional directories to check before searching PATH */
  extraDirs?: string[]
  pathEnv?: string
  /** Custom PATHEXT environment string override (Windows only) */
  pathExt?: string
  noCache?: boolean
  /** Lets one scan for many commands list each PATH directory once (see `createDirLister`). */
  dirLister?: DirLister
}

/** Whether `dir` may hold `name`. Only a false is certain. */
export type DirLister = (dir: string, name: string) => boolean

/**
 * Lists each directory once and answers from that. On Windows, looking up ten commands costs over
 * ten thousand failed stat calls (200 to 300 ms of blocked main process), against one listing per
 * PATH entry (about 10 ms). Keep it for one scan only: it misses later installs.
 */
export function createDirLister(): DirLister {
  const listings = new Map<string, Set<string> | null>()
  return (dir, name) => {
    let names = listings.get(dir)
    if (names === undefined) {
      try {
        names = new Set(fs.readdirSync(dir).map((entry) => entry.toLowerCase()))
      } catch (err) {
        // A directory that exists but can't be listed may still hold files that can be opened.
        names = (err as NodeJS.ErrnoException).code === 'ENOENT' ? new Set() : null
      }
      listings.set(dir, names)
    }
    return names === null || names.has(name.toLowerCase())
  }
}

/**
 * Fixed install dirs for a command, checked even when the app's PATH lacks them. A GUI inherits
 * PATH as of logon, so a CLI installed mid-session, like Muse's muse.cmd, is invisible to a
 * PATH-only probe until the next logon. Empty for commands with no known home.
 */
export function wellKnownExecutableDirs(command: string): string[] {
  if (command !== 'muse') return []
  const localAppData = process.env.LOCALAPPDATA
  const appData = process.env.APPDATA
  const userProfile = process.env.USERPROFILE
  const home = homedir()
  const dirs = [
    // Env-driven Windows install locations (absent env = skipped, so these
    // are inert on POSIX unless a user deliberately sets the variables).
    localAppData && path.join(localAppData, 'Programs', 'muse'),
    localAppData && path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
    appData && path.join(appData, 'npm'),
    userProfile && path.join(userProfile, 'scoop', 'shims'),
    // POSIX per-user bin (also the usual Linux/WSL home for `muse` installs).
    home && path.join(home, '.local', 'bin'),
    isWindows() && 'C:\\ProgramData\\chocolatey\\bin'
  ]
  return [...new Set(dirs.filter((d): d is string => typeof d === 'string' && d.length > 0))]
}

const _executableCache = new Map<string, string | null>()
const _cacheClearHooks = new Set<() => void>()

export function onExecutableCacheClear(fn: () => void): void {
  _cacheClearHooks.add(fn)
}

export function clearExecutableCache(): void {
  _executableCache.clear()
  for (const hook of _cacheClearHooks) {
    hook()
  }
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    // path does not exist or is unreadable: not a regular file
    return false
  }
}

export function isExecutableFile(filePath: string): boolean {
  try {
    if (!isWindows()) {
      fs.accessSync(filePath, fs.constants.X_OK)
    }
    return isRegularFile(filePath)
  } catch {
    // accessSync throws when the file lacks the execute bit or is missing
    return false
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
  // Keyed on the effective PATH and PATHEXT. Under a GUI launch's minimal PATH a lookup resolves to
  // null, and keying on '' would replay that null after resolveLoginShellPATH() enriches the
  // environment. Install or removal under an unchanged PATH needs clearExecutableCache().
  const pEnv = options?.pathEnv ?? process.env.PATH ?? ''
  const pExt = options?.pathExt ?? process.env.PATHEXT ?? ''
  return `${platform}:${command}:${extra}:${pEnv}:${pExt}`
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
  // PATHEXT matches win over an extensionless file: npm installs a POSIX shell
  // script named `codex` beside `codex.cmd`, and Windows cannot execute it.
  const extensionsToTry = hasExt ? [''] : [...pathExts, '']
  const hasPathExt = (file: string): boolean => pathExts.includes(path.extname(file).toLowerCase())

  const resolveAndCache = (result: string | null): string | null => {
    const finalResult = result ? path.normalize(result) : null
    if (cacheKey) {
      _executableCache.set(cacheKey, finalResult)
    }
    return finalResult
  }

  if (path.isAbsolute(trimmed) || trimmed.includes(path.sep) || trimmed.includes('/')) {
    for (const ext of extensionsToTry) {
      const candidate = ext ? `${trimmed}${ext}` : trimmed
      if (isRegularFile(candidate)) {
        return resolveAndCache(candidate)
      }
    }
    return resolveAndCache(null)
  }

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

  const pathEnv = options?.pathEnv ?? process.env.PATH ?? ''
  const pathDirs = pathEnv
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)

  for (const dir of pathDirs) {
    for (const ext of extensionsToTry) {
      if (options?.dirLister && !options.dirLister(dir, `${trimmed}${ext}`)) continue
      const candidate = path.join(dir, ext ? `${trimmed}${ext}` : trimmed)
      if (isRegularFile(candidate)) {
        return resolveAndCache(candidate)
      }
    }
  }

  // where.exe is a last resort for WindowsApps aliases the PATH scan cannot see. It searches the
  // real process PATH, so it is skipped when the caller supplies pathEnv, which must not leak the
  // system one.
  const queryCandidates =
    options?.pathEnv !== undefined ? [] : hasExt ? [trimmed] : [`${trimmed}.exe`, trimmed]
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
      const ordered = hasExt
        ? lines
        : [...lines.filter(hasPathExt), ...lines.filter((l) => !hasPathExt(l))]
      for (const line of ordered) {
        if (isRegularFile(line)) {
          return resolveAndCache(line)
        }
      }
    } catch {
      // where.exe exits with code 1 if not found or is unavailable (e.g. on non-Windows test runner)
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
    const finalResult = result ? path.normalize(result) : null
    if (cacheKey) {
      _executableCache.set(cacheKey, finalResult)
    }
    return finalResult
  }

  if (path.isAbsolute(trimmed) || trimmed.includes(path.sep) || trimmed.includes('/')) {
    if (isExecutableFile(trimmed)) {
      return resolveAndCache(trimmed)
    }
    return resolveAndCache(null)
  }

  if (options?.extraDirs?.length) {
    for (const dir of options.extraDirs) {
      const candidate = path.join(dir, trimmed)
      if (isExecutableFile(candidate)) {
        return resolveAndCache(candidate)
      }
    }
  }

  const pathEnv = options?.pathEnv ?? process.env.PATH ?? ''
  const pathDirs = pathEnv
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)

  for (const dir of pathDirs) {
    const candidate = path.join(dir, trimmed)
    if (isExecutableFile(candidate)) {
      return resolveAndCache(candidate)
    }
  }

  return resolveAndCache(null)
}

export function resolveExecutable(
  command: string,
  options?: ResolveExecutableOptions
): string | null {
  if (isWindows()) {
    return resolveWindowsExecutable(command, options)
  }
  return resolvePosixExecutable(command, options)
}

export interface SpawnTarget {
  command: string
  args: string[]
}

// Cursor's `agent.cmd` hops through powershell into cursor-agent.ps1, which runs
// `versions\<latest>\node.exe index.js`. Version dirs are `YYYY.MM.DD-commit`,
// or `YYYY.MM.DD-HH-MM-SS-commit` on newer builds.
const CURSOR_VERSION_DIR = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-(\d{2})-(\d{2})-(\d{2}))?-[a-f0-9]+$/i

function resolveCursorLauncher(shim: string, dir: string, args: string[]): SpawnTarget | null {
  if (!/cursor-agent\.ps1/i.test(shim)) return null
  let entries: string[]
  try {
    entries = fs.readdirSync(path.join(dir, 'versions'))
  } catch {
    // no versions dir: not a Cursor install layout we can unwrap
    return null
  }
  const versionKey = (name: string): number[] =>
    (CURSOR_VERSION_DIR.exec(name) ?? []).slice(1, 7).map((part) => Number(part ?? 0))
  const latest = entries
    .filter((name) => CURSOR_VERSION_DIR.test(name))
    .sort((a, b) => {
      const ka = versionKey(a)
      const kb = versionKey(b)
      const i = ka.findIndex((v, idx) => v !== kb[idx])
      return i === -1 ? 0 : kb[i] - ka[i]
    })
    .find((name) => {
      const versionDir = path.join(dir, 'versions', name)
      return (
        isRegularFile(path.join(versionDir, 'node.exe')) &&
        isRegularFile(path.join(versionDir, 'index.js'))
      )
    })
  if (!latest) return null
  const versionDir = path.join(dir, 'versions', latest)
  return {
    command: path.join(versionDir, 'node.exe'),
    args: [path.join(versionDir, 'index.js'), ...args]
  }
}

// npm's cmd-shim launches its target as `"%dp0%\node_modules\...\bin\cli.js"`
// (older shims: `"%~dp0\..."`).
const CMD_SHIM_SCRIPT = /"%~?dp0%?\\([^"]+?\.[cm]?js)"/i

// Muse's `muse.cmd` hops through powershell into a sibling launcher script
// (`-File "%~dp0.muse-launcher.ps1"`), which picks the real binary. Run that
// script under powershell directly, mirroring the shim's own flags.
const POWERSHELL_SHIM_SCRIPT = /-File\s+"%~dp0\\?([^"]+?\.ps1)"/i

function resolvePowerShellLauncher(shim: string, dir: string, args: string[]): SpawnTarget | null {
  const match = POWERSHELL_SHIM_SCRIPT.exec(shim)
  if (!match) return null
  const script = path.join(dir, match[1])
  if (!isRegularFile(script)) return null
  const powershell = resolveWindowsExecutable('powershell') ?? 'powershell.exe'
  return {
    command: powershell,
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args]
  }
}

/**
 * Node refuses to spawn a .cmd or .bat without shell: true since CVE-2024-27980 (EINVAL), and a
 * shell mangles agent args containing quotes, = or brackets. npm shims are run as node plus their
 * script, and Cursor's agent.cmd as its bundled node plus script. Anything else, and non-Windows,
 * passes through.
 */
export function resolveSpawnTarget(
  command: string,
  args: string[],
  options?: ResolveExecutableOptions
): SpawnTarget {
  if (!isWindows()) {
    if (options?.extraDirs?.length) {
      const resolved = resolvePosixExecutable(command, options)
      if (resolved) return { command: resolved, args }
    }
    return { command, args }
  }
  const resolved = resolveWindowsExecutable(command, options)
  if (!resolved || !/\.(cmd|bat)$/i.test(resolved)) return { command, args }

  let shim: string
  try {
    shim = fs.readFileSync(resolved, 'utf8')
  } catch {
    // shim unreadable: pass the original command through unchanged
    return { command, args }
  }
  const dir = path.dirname(resolved)
  const match = CMD_SHIM_SCRIPT.exec(shim)
  if (!match) {
    return (
      resolveCursorLauncher(shim, dir, args) ??
      resolvePowerShellLauncher(shim, dir, args) ?? { command, args }
    )
  }

  const script = path.join(dir, match[1])
  if (!isRegularFile(script)) return { command, args }

  // Mirror the shim: prefer a node.exe beside it, else node on PATH.
  const localNode = path.join(dir, 'node.exe')
  const node = isRegularFile(localNode) ? localNode : (resolveWindowsExecutable('node') ?? 'node')
  return { command: node, args: [script, ...args] }
}

/**
 * Verifies if an executable can be invoked successfully with given arguments.
 * Synchronous, so it is time-boxed: a probe that stalls must not hang the main
 * process. `windowsHide` stops each probe flashing a console window.
 */
export function canRunExecutable(command: string, args: string[] = ['--version']): boolean {
  try {
    execFileSync(command, args, { stdio: 'ignore', timeout: 5000, windowsHide: true })
    return true
  } catch {
    // the probe is the question: a spawn error or non-zero exit means it cannot run
    return false
  }
}

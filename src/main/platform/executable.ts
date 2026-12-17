import { isWindows } from '@shared/platform'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { homedir } from 'os'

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

/**
 * Directories a command is commonly installed into even when the app's own
 * PATH does not have them yet — a GUI launched from Explorer inherits the
 * shell's PATH as of logon, so a CLI installed mid-session (Muse's installer
 * drops `muse.cmd` in `%LOCALAPPDATA%\Programs\muse` and adds it to the
 * *user* PATH) is invisible to a PATH-only probe until the next logon.
 * Empty for commands with no known fixed home; PATH remains the first stop
 * that matters for everything else.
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

/**
 * Registers a callback invoked whenever clearExecutableCache() runs.
 */
export function onExecutableCacheClear(fn: () => void): void {
  _cacheClearHooks.add(fn)
}

/**
 * Clears the in-memory executable resolution cache.
 */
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

function applyRealpath(filePath: string | null, realpath?: boolean): string | null {
  if (!filePath || !realpath) return filePath
  try {
    return fs.realpathSync(filePath)
  } catch {
    // dangling link or unreadable path: keep the unresolved path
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
  // PATHEXT matches win over an extensionless file: npm installs a POSIX shell
  // script named `codex` beside `codex.cmd`, and Windows cannot execute it.
  const extensionsToTry = hasExt ? [''] : [...pathExts, '']
  const hasPathExt = (file: string): boolean => pathExts.includes(path.extname(file).toLowerCase())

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

  // 3. Manual PATH directory scan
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

  // 4. Last resort: where.exe, for WindowsApps aliases the scan can't see. It
  // searches the real process PATH, so skip it when the caller supplied its own
  // `pathEnv`: an explicit search path must not leak the system one.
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
    const finalResult = applyRealpath(result ? path.normalize(result) : null, options?.realpath)
    if (cacheKey) {
      _executableCache.set(cacheKey, finalResult)
    }
    return finalResult
  }

  // 1. Direct path check if command is absolute or contains path separators
  if (path.isAbsolute(trimmed) || trimmed.includes(path.sep) || trimmed.includes('/')) {
    if (isExecutableFile(trimmed)) {
      return resolveAndCache(trimmed)
    }
    return resolveAndCache(null)
  }

  // 2. Extra directory probing if provided
  if (options?.extraDirs?.length) {
    for (const dir of options.extraDirs) {
      const candidate = path.join(dir, trimmed)
      if (isExecutableFile(candidate)) {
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
    if (isExecutableFile(candidate)) {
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
  if (isWindows()) {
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
 * Rewrites a spawn so it can run on Windows without a shell. Since the
 * CVE-2024-27980 fix, Node refuses to `spawn`/`execFile` a `.cmd`/`.bat`
 * without `shell: true` (EINVAL) — and a shell is no answer for agent CLIs
 * whose args carry quotes, `=`, `[`/`{` that cmd.exe would mangle. npm-installed
 * CLIs (e.g. `codex.cmd`) are just a shim around `node <script>`, so run that
 * directly; Cursor's `agent.cmd` likewise resolves to its bundled node + script.
 * Anything else, and every non-Windows platform, passes through.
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

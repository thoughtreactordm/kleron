// Platform predicates both processes can use (WS22-1). Main-only helpers
// (login shell, executable resolution, keep-awake, login items) live in
// src/main/platform/.
//
// The predicates are functions, not constants, so a test that stubs
// `process.platform` or `window.api` after import still steers them.

/**
 * The host OS. The renderer has no `process`, so it reads the value the
 * preload bridge exposes on `window.api`; main and tests read `process`.
 */
export function currentPlatform(): NodeJS.Platform {
  const bridged = (globalThis as { api?: { platform?: NodeJS.Platform } }).api?.platform
  if (bridged) return bridged
  if (typeof process !== 'undefined' && process.platform) return process.platform
  return 'linux'
}

export const isMac = (): boolean => currentPlatform() === 'darwin'
export const isWindows = (): boolean => currentPlatform() === 'win32'
export const isLinux = (): boolean => currentPlatform() === 'linux'

/** Modifier flags from a DOM keyboard/mouse event or an Electron `Input`. */
export interface ModifierState {
  metaKey?: boolean
  ctrlKey?: boolean
  meta?: boolean
  control?: boolean
}

/** The platform's primary shortcut modifier is held: Cmd on macOS, Ctrl elsewhere. */
export function isPrimaryModifier(e: ModifierState): boolean {
  return isMac() ? Boolean(e.metaKey ?? e.meta) : Boolean(e.ctrlKey ?? e.control)
}

/** Backslashes to forward slashes, for comparing or displaying paths. */
export function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/')
}

/**
 * Fold a path for equality checks: Windows paths are case-insensitive, so they
 * compare lowercased; POSIX paths are returned unchanged.
 */
export function foldPathCase(p: string): string {
  return isWindows() ? p.toLowerCase() : p
}

export function pathBasename(p: string): string {
  const segments = p.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? p
}

export function canonicalLocalPath(p: string): string {
  const win = isWindows()
  const slashes = win ? toPosixPath(p) : p
  const collapsed =
    win && /^\/\/[^/]/.test(slashes)
      ? '//' + slashes.slice(2).replace(/\/+/g, '/')
      : slashes.replace(/\/+/g, '/')
  const trimmed =
    collapsed.length > 1 && !/^[A-Za-z]:\/$/.test(collapsed)
      ? collapsed.replace(/\/+$/, '')
      : collapsed
  return foldPathCase(trimmed)
}

export function sameLocalPath(a: string, b: string): boolean {
  return a === b || canonicalLocalPath(a) === canonicalLocalPath(b)
}

export function hasLocalPath(paths: readonly string[], target: string): boolean {
  const key = canonicalLocalPath(target)
  return paths.some((p) => canonicalLocalPath(p) === key)
}

export function uniqueLocalPaths(paths: Iterable<string>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of paths) {
    const key = canonicalLocalPath(p)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out
}

export function findLocalPathKey<T>(map: Record<string, T>, target: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(map, target)) return target
  const key = canonicalLocalPath(target)
  return Object.keys(map).find((k) => canonicalLocalPath(k) === key)
}

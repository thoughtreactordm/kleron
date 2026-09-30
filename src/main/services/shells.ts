import fs from 'fs'
import path from 'path'

import type {
  ResolvedTerminalShellId,
  TerminalShellDialect,
  TerminalShellId,
  TerminalShellInfo
} from '@shared/terminalShell'

import {
  resolveExecutable,
  resolveLoginShellPATH,
  getLoginShellPath,
  onExecutableCacheClear,
  canRunExecutable
} from '../platform'

// Compatibility re-export. ~10 modules still import resolveLoginShellPATH from
// here (two of them via a lazy require()), so migrating them to '../platform'
// is its own change — tracked on the platform backlog. New code should import
// from '../platform' directly.
export { resolveExecutable, resolveLoginShellPATH, getLoginShellPath }

interface ShellCandidate {
  id: ResolvedTerminalShellId
  label: string
  paths: string[]
  dialect: TerminalShellDialect
}

export interface ShellSpawnConfig {
  shell: TerminalShellInfo
  args: string[]
}

const WINDOWS_CANDIDATES: ShellCandidate[] = [
  {
    id: 'pwsh',
    label: 'PowerShell 7',
    paths: [
      'pwsh.exe',
      'pwsh',
      ...(process.env.ProgramFiles
        ? [path.join(process.env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe')]
        : []),
      ...(process.env['ProgramFiles(x86)']
        ? [path.join(process.env['ProgramFiles(x86)'], 'PowerShell', '7', 'pwsh.exe')]
        : []),
      ...(process.env.LOCALAPPDATA
        ? [path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe')]
        : [])
    ],
    dialect: 'powershell'
  },
  {
    id: 'powershell',
    label: 'Windows PowerShell',
    paths: [
      'powershell.exe',
      'powershell',
      ...(process.env.SystemRoot
        ? [
            path.join(
              process.env.SystemRoot,
              'System32',
              'WindowsPowerShell',
              'v1.0',
              'powershell.exe'
            )
          ]
        : ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'])
    ],
    dialect: 'powershell'
  },
  {
    id: 'bash',
    label: 'Git Bash',
    paths: [
      ...(process.env.ProgramFiles
        ? [path.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe')]
        : ['C:\\Program Files\\Git\\bin\\bash.exe']),
      ...(process.env['ProgramFiles(x86)']
        ? [path.join(process.env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe')]
        : []),
      ...(process.env.LOCALAPPDATA
        ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe')]
        : []),
      'bash.exe'
    ],
    dialect: 'posix'
  }
]

const POSIX_CANDIDATES: ShellCandidate[] = [
  {
    id: 'zsh',
    label: 'Zsh',
    paths: ['/bin/zsh', '/usr/bin/zsh', '/usr/local/bin/zsh', '/opt/homebrew/bin/zsh'],
    dialect: 'posix'
  },
  {
    id: 'bash',
    label: 'Bash',
    paths: ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash', '/opt/homebrew/bin/bash'],
    dialect: 'posix'
  },
  {
    id: 'fish',
    label: 'Fish',
    paths: ['/usr/local/bin/fish', '/opt/homebrew/bin/fish', '/bin/fish', '/usr/bin/fish'],
    dialect: 'fish'
  },
  { id: 'sh', label: 'sh', paths: ['/bin/sh', '/usr/bin/sh'], dialect: 'posix' },
  {
    id: 'pwsh',
    label: 'PowerShell 7',
    paths: [
      '/usr/local/bin/pwsh',
      '/opt/homebrew/bin/pwsh',
      '/usr/bin/pwsh',
      '/opt/microsoft/powershell/7/pwsh',
      '/snap/bin/pwsh'
    ],
    dialect: 'powershell'
  }
]

// Windows PowerShell 5.1 has no --version flag: it parses `--version` as a
// script, fails, and exits 1 — which silently dropped it from the shell list.
const POWERSHELL_PROBE_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0']

/**
 * A failed probe is retried after this long. Nothing in production clears the
 * executable cache, so a negative cached for good would hide a shell that
 * failed once (busy disk, AV scan, a first-run profile) until restart, and a
 * pwsh installed while Kleron runs would never appear.
 */
const FAILED_PROBE_TTL_MS = 60_000

const _shellProbeCache = new Map<string, { ok: boolean; at: number }>()

onExecutableCacheClear(() => {
  _shellProbeCache.clear()
})

function canRun(command: string): boolean {
  const cacheKey = process.platform === 'win32' ? command.toLowerCase() : command
  const cached = _shellProbeCache.get(cacheKey)
  if (cached && (cached.ok || Date.now() - cached.at < FAILED_PROBE_TTL_MS)) {
    return cached.ok
  }

  const args =
    getShellDialect(getShellId(command)) === 'powershell' ? POWERSHELL_PROBE_ARGS : ['--version']
  const ok = canRunExecutable(command, args)
  _shellProbeCache.set(cacheKey, { ok, at: Date.now() })
  return ok
}

function canExecute(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function realpathOrSelf(filePath: string): string {
  try {
    return fs.realpathSync(filePath)
  } catch {
    return filePath
  }
}

function getShellId(shellPath: string): ResolvedTerminalShellId {
  const name = path
    .basename(shellPath)
    .toLowerCase()
    .replace(/\.exe$/, '')
  if (name === 'pwsh') return 'pwsh'
  if (name === 'powershell') return 'powershell'
  if (name === 'zsh') return 'zsh'
  if (name === 'fish') return 'fish'
  if (name === 'sh') return 'sh'
  return 'bash'
}

function getShellLabel(id: ResolvedTerminalShellId): string {
  switch (id) {
    case 'pwsh':
      return 'PowerShell 7'
    case 'powershell':
      return 'Windows PowerShell'
    case 'zsh':
      return 'Zsh'
    case 'bash':
      return process.platform === 'win32' ? 'Git Bash' : 'Bash'
    case 'fish':
      return 'Fish'
    case 'sh':
      return 'sh'
  }
}

function getShellDialect(id: ResolvedTerminalShellId): TerminalShellDialect {
  if (id === 'pwsh' || id === 'powershell') return 'powershell'
  if (id === 'fish') return 'fish'
  return 'posix'
}

function pushUniqueShell(
  shells: TerminalShellInfo[],
  seenPaths: Set<string>,
  shellPath: string,
  defaultShell: boolean
): void {
  // POSIX dedupes on the real binary: on UsrMerge distros /bin is a link to
  // /usr/bin, so $SHELL=/usr/bin/zsh and the /bin/zsh candidate are one shell.
  const normalizedPath =
    process.platform === 'win32' ? shellPath.toLowerCase() : realpathOrSelf(shellPath)
  if (seenPaths.has(normalizedPath)) return

  const id = getShellId(shellPath)
  shells.push({
    id,
    label: getShellLabel(id),
    path: shellPath,
    available: true,
    default: defaultShell,
    dialect: getShellDialect(id)
  })
  seenPaths.add(normalizedPath)
}

export function listAvailableShells(): TerminalShellInfo[] {
  const shells: TerminalShellInfo[] = []
  const seenPaths = new Set<string>()

  if (process.platform === 'win32') {
    const seenResolved = new Set<string>()
    for (const candidate of WINDOWS_CANDIDATES) {
      let resolvedCommand: string | null = null
      for (const p of candidate.paths) {
        const resolved = resolveExecutable(p)
        if (!resolved) continue
        const normalized = resolved.toLowerCase()
        if (seenResolved.has(normalized)) continue
        seenResolved.add(normalized)
        if (canRun(resolved)) {
          resolvedCommand = resolved
          break
        }
      }
      if (resolvedCommand) {
        pushUniqueShell(shells, seenPaths, resolvedCommand, shells.length === 0)
      }
    }
    return shells
  }

  const loginShell = getLoginShellPath()
  if (loginShell) {
    pushUniqueShell(shells, seenPaths, loginShell, true)
  }

  for (const candidate of POSIX_CANDIDATES) {
    const shellPath = candidate.paths.find((p) => canExecute(p))
    if (shellPath) {
      pushUniqueShell(shells, seenPaths, shellPath, !loginShell && shells.length === 0)
    }
  }

  return shells
}

export function resolveShell(requested?: string): TerminalShellInfo {
  const shells = listAvailableShells()
  const normalized = requested === 'auto' ? undefined : requested
  const match = normalized
    ? shells.find((shell) => shell.id === normalized || shell.path === normalized)
    : undefined
  const dialectFallback =
    normalized === 'zsh' || normalized === 'bash' || normalized === 'sh'
      ? shells.find((shell) => shell.dialect === 'posix')
      : normalized === 'fish'
        ? shells.find((shell) => shell.id === 'fish')
        : normalized === 'pwsh' || normalized === 'powershell'
          ? shells.find((shell) => shell.dialect === 'powershell')
          : undefined
  const fallback =
    match ??
    dialectFallback ??
    shells.find((shell) => shell.default) ??
    shells[0] ??
    (process.platform === 'win32'
      ? {
          id: 'powershell',
          label: 'Windows PowerShell',
          path: resolveExecutable('powershell.exe') ?? 'powershell.exe',
          available: true,
          default: true,
          dialect: 'powershell'
        }
      : {
          id: 'sh',
          label: 'sh',
          path: '/bin/sh',
          available: true,
          default: true,
          dialect: 'posix'
        })

  if (!normalized) return fallback

  if (match) return match

  if (path.isAbsolute(normalized) || normalized.includes(path.sep) || normalized.includes('/')) {
    const resolved =
      process.platform === 'win32' ? (resolveExecutable(normalized) ?? normalized) : normalized
    const id = getShellId(resolved)
    return {
      id,
      label: getShellLabel(id),
      path: resolved,
      available: true,
      default: false,
      dialect: getShellDialect(id)
    }
  }

  // A bare name (`pwsh`, `nu`) is looked up on PATH on every platform; on POSIX
  // that is the login-shell PATH, since a Dock launch lacks Homebrew's bin.
  const onPath =
    process.platform === 'win32'
      ? resolveExecutable(normalized)
      : resolveExecutable(normalized, { pathEnv: resolveLoginShellPATH() ?? undefined })
  if (onPath) {
    const id = getShellId(onPath)
    return {
      id,
      label: getShellLabel(id),
      path: onPath,
      available: true,
      default: false,
      dialect: getShellDialect(id)
    }
  }

  return fallback
}

export function getShellSpawnConfig(
  requested?: TerminalShellId | string,
  command?: string
): ShellSpawnConfig {
  const shell = resolveShell(requested)

  if (shell.dialect === 'powershell') {
    return {
      shell,
      args: command ? ['-NoLogo', '-Command', command] : ['-NoLogo']
    }
  }

  if (command) {
    const shouldUseLoginCommand =
      process.platform === 'darwin' && (shell.id === 'zsh' || shell.id === 'bash')
    return {
      shell,
      args: shouldUseLoginCommand ? ['-lc', command] : ['-c', command]
    }
  }

  return {
    shell,
    args: ['-i']
  }
}

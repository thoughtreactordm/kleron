import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'

import type {
  ResolvedTerminalShellId,
  TerminalShellDialect,
  TerminalShellId,
  TerminalShellInfo
} from '@shared/terminalShell'

let _cachedLoginPATH: string | null = null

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
  { id: 'pwsh', label: 'PowerShell 7', paths: ['pwsh'], dialect: 'powershell' },
  {
    id: 'powershell',
    label: 'Windows PowerShell',
    paths: ['powershell.exe'],
    dialect: 'powershell'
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
  { id: 'sh', label: 'sh', paths: ['/bin/sh', '/usr/bin/sh'], dialect: 'posix' }
]

function canRun(command: string): boolean {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function canExecute(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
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
      return 'Bash'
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

function getLoginShellPath(): string | null {
  if (process.platform === 'win32') return null

  const envShell = process.env.SHELL
  if (envShell && path.isAbsolute(envShell) && canExecute(envShell)) return envShell

  const userInfo = os.userInfo() as os.UserInfo<string> & { shell?: string }
  if (userInfo.shell && path.isAbsolute(userInfo.shell) && canExecute(userInfo.shell)) {
    return userInfo.shell
  }

  if (process.platform === 'darwin') {
    try {
      const raw = execFileSync('dscl', ['.', '-read', `/Users/${userInfo.username}`, 'UserShell'], {
        encoding: 'utf8'
      })
      const match = raw.match(/UserShell:\s*(\S+)/)
      if (match?.[1] && canExecute(match[1])) return match[1]
    } catch {
      // Fall through to candidates.
    }
  }

  return null
}

export function resolveLoginShellPATH(): string | null {
  if (process.platform === 'win32') return null
  if (_cachedLoginPATH !== null) return _cachedLoginPATH

  const shellPath = getLoginShellPath()
  if (!shellPath) return null

  try {
    const raw = execFileSync(shellPath, ['-ilc', 'echo -n "__PATH__:$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
      env: { ...process.env }
    })
    const marker = raw.indexOf('__PATH__:')
    if (marker !== -1) {
      _cachedLoginPATH = raw.slice(marker + 9).trim()
      return _cachedLoginPATH
    }
  } catch {
    // Shell timed out or errored — fall back to process.env.PATH
  }
  return null
}

function pushUniqueShell(
  shells: TerminalShellInfo[],
  seenPaths: Set<string>,
  shellPath: string,
  defaultShell: boolean
): void {
  const normalizedPath = process.platform === 'win32' ? shellPath.toLowerCase() : shellPath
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
    for (const candidate of WINDOWS_CANDIDATES) {
      const command = candidate.paths.find((p) => canRun(p))
      if (command) {
        pushUniqueShell(shells, seenPaths, command, shells.length === 0)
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
          path: 'powershell.exe',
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

  if (path.isAbsolute(normalized) || normalized.includes(path.sep)) {
    const id = getShellId(normalized)
    return {
      id,
      label: getShellLabel(id),
      path: normalized,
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

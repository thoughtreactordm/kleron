/**
 * Targeted termination of background commands spawned by the language server.
 *
 * When a user cancels or stops a turn, Kleron must terminate the specific
 * shell command started on the agent's behalf without disturbing the parent
 * language server or any unrelated sibling processes.
 *
 * We identify the target command tree by descending from the server process ID,
 * filtering matching command lines and start times, and ending only the topmost
 * matching root process. Executable tokens are normalized to strip paths and
 * binary extensions, and orphaned processes whose parent exited are matched if
 * their start time is within the activity window.
 */
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/**
 * How long before the task was registered its process may have started. Kleron
 * only learns of a task once the command goes async, after the agent's
 * `WaitMsBeforeAsync` (10s seen live), so the window is generous. It only
 * keeps an older run of the same command from matching.
 */
const START_SLACK_MS = 5 * 60_000

const WIN32_LIST_COMMAND =
  "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,@{n='Start';e={[DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds()}} | ConvertTo-Json -Compress"

export interface ProcessRow {
  pid: number
  ppid: number
  /** Unix epoch ms the process started, or null when unknown. */
  startedAtMs: number | null
  commandLine: string
}

export interface EndCommandDeps {
  platform: NodeJS.Platform
  listProcesses(): Promise<ProcessRow[]>
  /** End `pid` and every process under it. */
  killTree(pid: number): Promise<void>
}

/** Nothing under the server matched, which almost always means the command already finished. */
export const NO_MATCH_REASON = 'no running process matched the command'

export interface EndCommandResult {
  /** Root pids that were ended (the topmost matching process of each match). */
  ended: number[]
  /** Set when nothing was ended, saying why in plain words. */
  reason?: string
}

/**
 * True if a process with this pid currently exists. process.kill(pid, 0) sends
 * no signal; it just probes existence. EPERM means it exists but we may not
 * signal it, which still counts as alive.
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Normalizes command line text: lowercase, remove double quotes, collapse runs
 * of whitespace to a single space, and trim ends.
 */
function normalizeCommandLine(commandLine: string): string {
  // A quoted executable path can hold spaces ("C:\Program Files\nodejs\node.exe"
  // server.js). Once the quotes are gone the first-token split below cuts it at
  // `C:\Program`, so it is reduced to its bare name while they still mark its end.
  const quoted = /^\s*"([^"]+)"/.exec(commandLine)
  const text = quoted
    ? bareExecutable(quoted[1]) + commandLine.slice(quoted[0].length)
    : commandLine
  return text.toLowerCase().replace(/"/g, '').replace(/\s+/g, ' ').trim()
}

/** `C:\tools\node.exe` -> `node`: no directory, no .exe, .cmd, .bat or .com. */
function bareExecutable(token: string): string {
  const lastSep = Math.max(token.lastIndexOf('/'), token.lastIndexOf('\\'))
  const basename = lastSep === -1 ? token : token.slice(lastSep + 1)
  return basename.replace(/\.(exe|cmd|bat|com)$/i, '')
}

/**
 * Rewrites the first whitespace-separated token of a normalized command line:
 * strips any directory path and trailing .exe, .cmd, .bat, or .com extension.
 */
export function normalizeExecutableToken(commandLine: string): string {
  if (!commandLine) return ''
  const firstSpace = commandLine.indexOf(' ')
  const firstToken = firstSpace === -1 ? commandLine : commandLine.slice(0, firstSpace)
  const rest = firstSpace === -1 ? '' : commandLine.slice(firstSpace)

  return bareExecutable(firstToken) + rest
}

/**
 * Parses elapsed time in [[dd-]hh:]mm:ss format into total elapsed seconds.
 * Returns null if etime does not match any valid format.
 */
function parseElapsedSeconds(etime: string): number | null {
  const dayMatch = etime.match(/^(\d+)-(\d+):(\d+):(\d+)$/)
  if (dayMatch) {
    const d = parseInt(dayMatch[1], 10)
    const h = parseInt(dayMatch[2], 10)
    const m = parseInt(dayMatch[3], 10)
    const s = parseInt(dayMatch[4], 10)
    return d * 86400 + h * 3600 + m * 60 + s
  }
  const hourMatch = etime.match(/^(\d+):(\d+):(\d+)$/)
  if (hourMatch) {
    const h = parseInt(hourMatch[1], 10)
    const m = parseInt(hourMatch[2], 10)
    const s = parseInt(hourMatch[3], 10)
    return h * 3600 + m * 60 + s
  }
  const minMatch = etime.match(/^(\d+):(\d+)$/)
  if (minMatch) {
    const m = parseInt(minMatch[1], 10)
    const s = parseInt(minMatch[2], 10)
    return m * 60 + s
  }
  return null
}

interface AncestorWalkResult {
  ancestors: number[]
  isOrphan: boolean
}

/**
 * Walks parent process links starting from `pid` toward `serverPid`.
 * Returns the list of ancestor PIDs strictly below `serverPid`, or notes if
 * the process dead-ended on a missing parent (an orphan). Returns null if
 * `pid` is not a descendant of `serverPid` (e.g. cycle, reached a different live root).
 *
 * On Windows, the parent PID of an orphan is stale and not updated upon parent
 * exit. If that PID is later reused by the OS, the ancestor walk lands on an
 * unrelated live process chain and correctly skips the row when reaching a different root.
 *
 * On POSIX an orphan is re-parented to pid 1 (or a subreaper) rather than left
 * with a missing parent, and every daemon on the machine also hangs off pid 1,
 * so a chain that reaches pid 0 or 1 is treated as a different root, not as an
 * orphan. Orphan matching is therefore a Windows behaviour in practice.
 */
function getAncestorsBelowServer(
  pid: number,
  serverPid: number,
  rowMap: Map<number, ProcessRow>
): AncestorWalkResult | null {
  const ancestors: number[] = []
  const seen = new Set<number>([pid])
  let curr = pid

  while (true) {
    const row = rowMap.get(curr)
    if (!row) {
      return { ancestors, isOrphan: true }
    }
    const ppid = row.ppid
    if (ppid === serverPid) {
      return { ancestors, isOrphan: false }
    }
    if (ppid <= 1 || ppid === curr || seen.has(ppid)) {
      return null
    }
    if (!rowMap.has(ppid)) {
      return { ancestors, isOrphan: true }
    }
    seen.add(ppid)
    ancestors.push(ppid)
    curr = ppid
  }
}

/** Pure. Topmost descendants of serverPid whose command line contains commandLine. */
export function findCommandRoots(
  rows: ProcessRow[],
  serverPid: number,
  commandLine: string,
  startedAtMs: number
): number[] {
  const target = normalizeExecutableToken(normalizeCommandLine(commandLine))
  if (!target || !Number.isInteger(serverPid) || serverPid <= 0) return []

  const rowMap = new Map<number, ProcessRow>()
  for (const row of rows) {
    rowMap.set(row.pid, row)
  }

  const matchingPids = new Set<number>()
  const ancestorsMap = new Map<number, number[]>()

  for (const row of rows) {
    if (row.pid === serverPid) continue

    if (row.startedAtMs !== null && row.startedAtMs < startedAtMs - START_SLACK_MS) {
      continue
    }

    const normCmd = normalizeExecutableToken(normalizeCommandLine(row.commandLine))
    if (!normCmd.includes(target)) {
      continue
    }

    const walk = getAncestorsBelowServer(row.pid, serverPid, rowMap)
    if (walk === null) {
      continue
    }

    if (walk.isOrphan && row.startedAtMs === null) {
      continue
    }

    matchingPids.add(row.pid)
    ancestorsMap.set(row.pid, walk.ancestors)
  }

  const roots: number[] = []
  for (const pid of matchingPids) {
    const ancestors = ancestorsMap.get(pid)!
    const hasMatchingAncestor = ancestors.some((anc) => matchingPids.has(anc))
    if (!hasMatchingAncestor) {
      roots.push(pid)
    }
  }

  return roots.sort((a, b) => a - b)
}

/** Pure. Parse the JSON printed by the Windows listing command below. */
export function parseWindowsProcesses(json: string): ProcessRow[] {
  if (!json || typeof json !== 'string') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return []
  }
  if (!parsed || (typeof parsed !== 'object' && !Array.isArray(parsed))) {
    return []
  }
  const items = Array.isArray(parsed) ? parsed : [parsed]
  const rows: ProcessRow[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const rawPid = record.ProcessId ?? record.processId
    if (typeof rawPid !== 'number' || !Number.isInteger(rawPid)) continue

    const rawPpid = record.ParentProcessId ?? record.parentProcessId
    const ppid = typeof rawPpid === 'number' && Number.isInteger(rawPpid) ? rawPpid : 0

    const rawStart = record.Start ?? record.start
    const startedAtMs = typeof rawStart === 'number' && Number.isFinite(rawStart) ? rawStart : null

    const rawCmd = record.CommandLine ?? record.commandLine
    const commandLine = typeof rawCmd === 'string' ? rawCmd : ''

    rows.push({
      pid: rawPid,
      ppid,
      startedAtMs,
      commandLine
    })
  }
  return rows
}

/** Pure. Parse `ps -A -o pid=,ppid=,etime=,args=` output. nowMs converts elapsed time to a start time. */
export function parsePsProcesses(text: string, nowMs: number): ProcessRow[] {
  if (!text || typeof text !== 'string') return []
  const lines = text.split(/\r?\n/)
  const rows: ProcessRow[] = []
  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!trimmed) continue
    const match = trimmed.match(/^(\d+)\s+(\d+)\s+(\S+)(?:\s+(.*))?$/)
    if (!match) continue
    const pid = parseInt(match[1], 10)
    const ppid = parseInt(match[2], 10)
    const etime = match[3]
    const commandLine = match[4] ?? ''
    const elapsed = parseElapsedSeconds(etime)
    const startedAtMs = elapsed !== null ? nowMs - elapsed * 1000 : null
    rows.push({
      pid,
      ppid,
      startedAtMs,
      commandLine
    })
  }
  return rows
}

async function defaultListProcesses(platform: NodeJS.Platform): Promise<ProcessRow[]> {
  if (platform === 'win32') {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', WIN32_LIST_COMMAND],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true }
    )
    return parseWindowsProcesses(stdout)
  }
  // `-ww`: BSD-derived ps (macOS) can clip the args column to a terminal width
  // when stdout is not a tty; the matcher needs the whole command line.
  // procps (Linux) accepts it too.
  const { stdout } = await execFileAsync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,etime=,args='], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
  return parsePsProcesses(stdout, Date.now())
}

async function defaultKillTree(
  pid: number,
  platform: NodeJS.Platform,
  listProcesses: () => Promise<ProcessRow[]>
): Promise<void> {
  if (platform === 'win32') {
    await execFileAsync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true })
    return
  }

  const rows = await listProcesses()
  const childrenMap = new Map<number, number[]>()
  for (const row of rows) {
    const list = childrenMap.get(row.ppid) ?? []
    list.push(row.pid)
    childrenMap.set(row.ppid, list)
  }

  const pidsWithDepth: { pid: number; depth: number }[] = []
  const visited = new Set<number>()

  function collect(current: number, depth: number): void {
    if (visited.has(current)) return
    visited.add(current)
    pidsWithDepth.push({ pid: current, depth })
    const children = childrenMap.get(current) ?? []
    for (const child of children) {
      collect(child, depth + 1)
    }
  }

  collect(pid, 0)
  const orderedPids = pidsWithDepth.sort((a, b) => b.depth - a.depth).map((item) => item.pid)

  for (const p of orderedPids) {
    try {
      process.kill(p, 'SIGTERM')
    } catch {
      // ignore errors
    }
  }

  await new Promise((resolve) => setTimeout(resolve, 1500))

  for (const p of orderedPids) {
    if (isProcessAlive(p)) {
      try {
        process.kill(p, 'SIGKILL')
      } catch {
        // ignore errors
      }
    }
  }
}

export async function endBackgroundCommand(
  serverPid: number,
  commandLine: string,
  startedAtMs: number,
  deps?: Partial<EndCommandDeps>
): Promise<EndCommandResult> {
  if (!Number.isInteger(serverPid) || serverPid <= 0) {
    return { ended: [], reason: 'the language server process is unknown' }
  }

  try {
    const platform = deps?.platform ?? process.platform
    const listProcesses = deps?.listProcesses ?? (() => defaultListProcesses(platform))
    const killTree =
      deps?.killTree ?? ((pid: number) => defaultKillTree(pid, platform, listProcesses))

    let rows: ProcessRow[]
    try {
      rows = await listProcesses()
    } catch {
      return { ended: [], reason: 'the process list could not be read' }
    }

    const roots = findCommandRoots(rows, serverPid, commandLine, startedAtMs)
    if (roots.length === 0) {
      return { ended: [], reason: NO_MATCH_REASON }
    }

    const ended: number[] = []
    for (const root of roots) {
      try {
        await killTree(root)
        ended.push(root)
      } catch {
        // process could not be ended
      }
    }

    if (ended.length === 0) {
      return { ended: [], reason: 'the process could not be ended' }
    }

    return { ended }
  } catch {
    return { ended: [], reason: 'the process could not be ended' }
  }
}

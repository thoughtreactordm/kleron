import os from 'os'
import path from 'path'
import fs from 'fs'

export const DEFAULT_TASK_LOG_POLL_INTERVAL_MS = 3_000
const MAX_TAIL_BYTES = 4096
const MAX_TAIL_LINE_CHARS = 120
// Strip CSI ANSI color/cursor sequences so live log tails stay legible in chat pills.
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

export interface TaskLogFileStat {
  path: string
  sizeBytes: number
  mtimeMs: number
}

export interface TaskLogOversizeHit {
  filePath: string
  sizeBytes: number
  limitBytes: number
}

export interface TaskLogActivity {
  taskId: string
  filePath: string
  sizeBytes: number
  lastLine: string | null
  isNew: boolean
  atMs: number
}

export interface TaskLogWatchdogOptions {
  sessionId: string
  getLimitBytes: () => number
  onOversize: (hit: TaskLogOversizeHit) => void | Promise<void>
  onActivity?: (activity: TaskLogActivity) => void
  pollIntervalMs?: number
  homeDir?: string
  now?: () => number
  scan?: (dirs: readonly string[]) => Promise<TaskLogFileStat[]>
  readTailLine?: (filePath: string, sizeBytes: number) => Promise<string | null>
}

export async function readTaskLogTailLine(
  filePath: string,
  sizeBytes?: number
): Promise<string | null> {
  let handle: fs.promises.FileHandle | null = null
  try {
    handle = await fs.promises.open(filePath, 'r')
    const total = typeof sizeBytes === 'number' ? sizeBytes : (await handle.stat()).size
    if (total <= 0) return null
    const readLen = Math.min(total, MAX_TAIL_BYTES)
    const offset = Math.max(0, total - readLen)
    const buf = Buffer.allocUnsafe(readLen)
    const { bytesRead } = await handle.read(buf, 0, readLen, offset)
    if (bytesRead <= 0) return null
    const text = buf.subarray(0, bytesRead).toString('utf8').replace(ANSI_ESCAPE_RE, '')
    const lines = text.split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0; i--) {
      const cleaned = lines[i].replace(/\s+/g, ' ').trim()
      if (!cleaned) continue
      return cleaned.length > MAX_TAIL_LINE_CHARS
        ? `${cleaned.slice(0, MAX_TAIL_LINE_CHARS - 1)}…`
        : cleaned
    }
    return null
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

export function antigravityTaskLogDirs(
  sessionId: string,
  homeDir: string = os.homedir()
): string[] {
  if (!sessionId || sessionId.includes('..') || /[\\/]/.test(sessionId)) {
    return []
  }
  return [
    path.join(
      homeDir,
      '.gemini',
      'antigravity-cli',
      'brain',
      sessionId,
      '.system_generated',
      'tasks'
    ),
    path.join(homeDir, '.gemini', 'antigravity', 'brain', sessionId, '.system_generated', 'tasks')
  ]
}

export async function scanTaskLogs(dirs: readonly string[]): Promise<TaskLogFileStat[]> {
  const perDir = await Promise.all(
    dirs.map(async (dir) => {
      try {
        const entries = await fs.promises.readdir(dir)
        const matching = entries.filter((entry) => /^task-.*\.log$/i.test(entry))
        const stats = await Promise.all(
          matching.map(async (entry) => {
            const fullPath = path.join(dir, entry)
            try {
              const st = await fs.promises.stat(fullPath)
              return { path: fullPath, sizeBytes: st.size, mtimeMs: st.mtimeMs }
            } catch {
              // file may disappear mid-poll
              return null
            }
          })
        )
        return stats.filter((s): s is TaskLogFileStat => s !== null)
      } catch {
        // directory may not exist yet
        return []
      }
    })
  )
  return perDir.flat()
}

export class TaskLogWatchdog {
  private readonly sessionId: string
  private readonly getLimitBytes: () => number
  private readonly onOversize: (hit: TaskLogOversizeHit) => void | Promise<void>
  private readonly onActivity: ((activity: TaskLogActivity) => void) | undefined
  private readonly pollIntervalMs: number
  private readonly homeDir: string
  private readonly now: () => number
  private readonly scan: (dirs: readonly string[]) => Promise<TaskLogFileStat[]>
  private readonly readTailLine: (filePath: string, sizeBytes: number) => Promise<string | null>
  private readonly dirs: string[]
  private intervalId: ReturnType<typeof setInterval> | null = null
  private disposed = false
  private checking = false
  private seeded = false
  private lastActivityMs: number | null = null
  private startedAtMs: number
  private seen = new Map<string, { sizeBytes: number; mtimeMs: number }>()
  private reportedTasks = new Set<string>()
  private triggered = new Set<string>()

  constructor(options: TaskLogWatchdogOptions) {
    this.sessionId = options.sessionId
    this.getLimitBytes = options.getLimitBytes
    this.onOversize = options.onOversize
    this.onActivity = options.onActivity
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_TASK_LOG_POLL_INTERVAL_MS
    this.homeDir = options.homeDir ?? os.homedir()
    this.now = options.now ?? (() => Date.now())
    this.scan = options.scan ?? scanTaskLogs
    this.readTailLine = options.readTailLine ?? readTaskLogTailLine
    this.dirs = antigravityTaskLogDirs(this.sessionId, this.homeDir)
    this.startedAtMs = this.now()
  }

  start(): void {
    if (this.disposed || this.dirs.length === 0 || this.intervalId !== null) {
      return
    }
    // Seed pre-existing task logs immediately so tasks created right after turn
    // start are detected as new on the very next poll.
    void this.checkNow()
    this.intervalId = setInterval(() => void this.checkNow(), this.pollIntervalMs)
    this.intervalId.unref?.()
  }

  dispose(): void {
    this.disposed = true
    if (this.intervalId !== null) {
      clearInterval(this.intervalId)
      this.intervalId = null
    }
  }

  hasRecentActivity(withinMs: number): boolean {
    return this.lastActivityMs !== null && this.now() - this.lastActivityMs <= withinMs
  }

  private async emitActivity(file: TaskLogFileStat): Promise<void> {
    if (!this.onActivity || this.disposed) return
    const taskId = path.basename(file.path, path.extname(file.path))
    const isNew = !this.reportedTasks.has(taskId)
    this.reportedTasks.add(taskId)
    const lastLine = await this.readTailLine(file.path, file.sizeBytes)
    if (this.disposed) return
    try {
      this.onActivity({
        taskId,
        filePath: file.path,
        sizeBytes: file.sizeBytes,
        lastLine,
        isNew,
        atMs: this.now()
      })
    } catch {
      // activity listeners must not crash the poll loop
    }
  }

  async checkNow(): Promise<void> {
    if (this.checking || this.disposed) {
      return
    }
    this.checking = true
    try {
      const files = (await this.scan(this.dirs)) ?? []
      const activeFiles: TaskLogFileStat[] = []
      if (!this.seeded) {
        this.seeded = true
        for (const file of files) {
          this.seen.set(file.path, { sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs })
          if (file.mtimeMs >= this.startedAtMs) {
            this.lastActivityMs = this.now()
            activeFiles.push(file)
          }
        }
      } else {
        for (const file of files) {
          const prev = this.seen.get(file.path)
          if (!prev || file.sizeBytes > prev.sizeBytes || file.mtimeMs > prev.mtimeMs) {
            this.seen.set(file.path, { sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs })
            this.lastActivityMs = this.now()
            activeFiles.push(file)
          }
        }
      }

      if (activeFiles.length > 0 && this.onActivity) {
        await Promise.all(activeFiles.map((file) => this.emitActivity(file)))
      }

      const limitBytes = this.getLimitBytes()
      if (Number.isFinite(limitBytes) && limitBytes > 0) {
        for (const file of files) {
          if (file.sizeBytes >= limitBytes && !this.triggered.has(file.path)) {
            this.triggered.add(file.path)
            try {
              await this.onOversize({ filePath: file.path, sizeBytes: file.sizeBytes, limitBytes })
            } catch {
              // handler errors must not crash the poll loop
            }
          }
        }
      }
    } finally {
      this.checking = false
    }
  }
}

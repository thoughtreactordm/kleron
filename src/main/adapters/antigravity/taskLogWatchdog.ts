import os from 'os'
import path from 'path'
import fs from 'fs'

export const DEFAULT_TASK_LOG_POLL_INTERVAL_MS = 3_000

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

export interface TaskLogWatchdogOptions {
  sessionId: string
  getLimitBytes: () => number
  onOversize: (hit: TaskLogOversizeHit) => void | Promise<void>
  pollIntervalMs?: number
  homeDir?: string
  now?: () => number
  scan?: (dirs: readonly string[]) => Promise<TaskLogFileStat[]>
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
  private readonly pollIntervalMs: number
  private readonly homeDir: string
  private readonly now: () => number
  private readonly scan: (dirs: readonly string[]) => Promise<TaskLogFileStat[]>
  private readonly dirs: string[]
  private intervalId: ReturnType<typeof setInterval> | null = null
  private disposed = false
  private checking = false
  private seeded = false
  private lastActivityMs: number | null = null
  private startedAtMs: number
  private seen = new Map<string, { sizeBytes: number; mtimeMs: number }>()
  private triggered = new Set<string>()

  constructor(options: TaskLogWatchdogOptions) {
    this.sessionId = options.sessionId
    this.getLimitBytes = options.getLimitBytes
    this.onOversize = options.onOversize
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_TASK_LOG_POLL_INTERVAL_MS
    this.homeDir = options.homeDir ?? os.homedir()
    this.now = options.now ?? (() => Date.now())
    this.scan = options.scan ?? scanTaskLogs
    this.dirs = antigravityTaskLogDirs(this.sessionId, this.homeDir)
    this.startedAtMs = this.now()
  }

  start(): void {
    if (this.disposed || this.dirs.length === 0 || this.intervalId !== null) {
      return
    }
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

  async checkNow(): Promise<void> {
    if (this.checking) {
      return
    }
    this.checking = true
    try {
      const files = await this.scan(this.dirs)
      if (!this.seeded) {
        this.seeded = true
        for (const file of files) {
          this.seen.set(file.path, { sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs })
          if (file.mtimeMs >= this.startedAtMs) {
            this.lastActivityMs = this.now()
          }
        }
      } else {
        for (const file of files) {
          const prev = this.seen.get(file.path)
          if (!prev || file.sizeBytes > prev.sizeBytes || file.mtimeMs > prev.mtimeMs) {
            this.seen.set(file.path, { sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs })
            this.lastActivityMs = this.now()
          }
        }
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

// @vitest-environment node

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  antigravityTaskLogDirs,
  TaskLogWatchdog,
  scanTaskLogs,
  type TaskLogOversizeHit
} from '../taskLogWatchdog'

describe('antigravityTaskLogDirs', () => {
  it('returns both antigravity-cli and antigravity dirs for valid session ID', () => {
    const sessionId = 'test-session'
    const homeDir = '/home/user'
    const dirs = antigravityTaskLogDirs(sessionId, homeDir)
    expect(dirs).toEqual([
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
    ])
  })

  it('returns empty array for invalid session ID', () => {
    expect(antigravityTaskLogDirs('')).toEqual([])
    expect(antigravityTaskLogDirs('../test')).toEqual([])
    expect(antigravityTaskLogDirs('test\\path')).toEqual([])
    expect(antigravityTaskLogDirs('test/path')).toEqual([])
  })
})

describe('scanTaskLogs', () => {
  beforeEach(() => {
    vi.spyOn(fs.promises, 'readdir').mockImplementation((async (dir: fs.PathLike) => {
      if (String(dir).includes('no-such-dir')) {
        throw new Error('ENOENT')
      }
      return ['task-1.log', 'task-2.log', 'other-file.txt']
    }) as typeof fs.promises.readdir)
    vi.spyOn(fs.promises, 'stat').mockImplementation((async (fullPath: fs.PathLike) => {
      if (String(fullPath).includes('error')) {
        throw new Error('ENOENT')
      }
      return { size: 100, mtimeMs: 1234567890 } as fs.Stats
    }) as typeof fs.promises.stat)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('scans directories and returns stats for task log files', async () => {
    const dirs = ['/some/dir']
    const result = await scanTaskLogs(dirs)
    expect(result).toEqual([
      { path: path.join('/some/dir', 'task-1.log'), sizeBytes: 100, mtimeMs: 1234567890 },
      { path: path.join('/some/dir', 'task-2.log'), sizeBytes: 100, mtimeMs: 1234567890 }
    ])
  })

  it('ignores errors when reading directories or files', async () => {
    const dirs = ['/no-such-dir']
    const result = await scanTaskLogs(dirs)
    expect(result).toEqual([])
  })
})

describe('TaskLogWatchdog', () => {
  let mockNow: ReturnType<typeof vi.fn<() => number>>
  let mockScan: ReturnType<
    typeof vi.fn<
      (
        dirs: readonly string[]
      ) => Promise<Array<{ path: string; sizeBytes: number; mtimeMs: number }>>
    >
  >
  let mockOnOversize: ReturnType<typeof vi.fn<(hit: TaskLogOversizeHit) => void | Promise<void>>>

  beforeEach(() => {
    mockNow = vi.fn<() => number>().mockReturnValue(1000)
    mockScan = vi.fn()
    mockOnOversize = vi.fn<(hit: TaskLogOversizeHit) => void | Promise<void>>()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('detects recent activity when a task log grows', async () => {
    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 1000,
      onOversize: mockOnOversize,
      now: mockNow,
      scan: mockScan
    })

    mockScan.mockResolvedValue([
      { path: '/task1.log', sizeBytes: 500, mtimeMs: 500 },
      { path: '/task2.log', sizeBytes: 600, mtimeMs: 600 }
    ])

    await watchdog.checkNow()
    expect(watchdog.hasRecentActivity(100)).toBe(false)

    mockScan.mockResolvedValue([
      { path: '/task1.log', sizeBytes: 500, mtimeMs: 500 },
      { path: '/task2.log', sizeBytes: 700, mtimeMs: 600 }
    ])

    await watchdog.checkNow()
    expect(watchdog.hasRecentActivity(100)).toBe(true)

    mockNow.mockReturnValue(1200)
    expect(watchdog.hasRecentActivity(100)).toBe(false)
  })

  it('treats a file appearing after an empty initial poll as recent activity even with coarse mtime', async () => {
    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 1000,
      onOversize: mockOnOversize,
      now: mockNow,
      scan: mockScan
    })

    // First poll sees no task logs yet (seeds baseline even though seen map is empty).
    mockScan.mockResolvedValue([])
    await watchdog.checkNow()
    expect(watchdog.hasRecentActivity(100)).toBe(false)

    // Next poll discovers a new log whose filesystem mtime is coarser than startedAtMs.
    mockNow.mockReturnValue(1050)
    mockScan.mockResolvedValue([{ path: '/task-new.log', sizeBytes: 256, mtimeMs: 900 }])
    await watchdog.checkNow()
    expect(watchdog.hasRecentActivity(100)).toBe(true)
  })

  it('fires onOversize once when size reaches limit', async () => {
    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 1000,
      onOversize: mockOnOversize,
      now: mockNow,
      scan: mockScan
    })

    mockScan.mockResolvedValue([{ path: '/task.log', sizeBytes: 1200, mtimeMs: 500 }])

    await watchdog.checkNow()
    expect(mockOnOversize).toHaveBeenCalledWith({
      filePath: '/task.log',
      sizeBytes: 1200,
      limitBytes: 1000
    })

    // Second call should not trigger again
    mockScan.mockResolvedValue([{ path: '/task.log', sizeBytes: 1300, mtimeMs: 500 }])

    await watchdog.checkNow()
    expect(mockOnOversize).toHaveBeenCalledTimes(1)
  })

  it('ignores oversize when limit is not positive', async () => {
    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => -1,
      onOversize: mockOnOversize,
      now: mockNow,
      scan: mockScan
    })

    mockScan.mockResolvedValue([{ path: '/task.log', sizeBytes: 1200, mtimeMs: 500 }])

    await watchdog.checkNow()
    expect(mockOnOversize).not.toHaveBeenCalled()
  })

  it('swallows handler errors', async () => {
    mockOnOversize.mockImplementation(() => {
      throw new Error('Handler error')
    })
    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 1000,
      onOversize: mockOnOversize,
      now: mockNow,
      scan: mockScan
    })

    mockScan.mockResolvedValue([{ path: '/task.log', sizeBytes: 1200, mtimeMs: 500 }])

    await expect(watchdog.checkNow()).resolves.not.toThrow()
  })

  it('stops interval polling after dispose', async () => {
    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 1000,
      onOversize: mockOnOversize,
      now: mockNow,
      scan: mockScan
    })

    vi.useFakeTimers()
    watchdog.start()
    expect(watchdog['intervalId']).not.toBeNull()

    watchdog.dispose()
    vi.runAllTimers()
    expect(watchdog['intervalId']).toBeNull()
    vi.useRealTimers()
  })
})

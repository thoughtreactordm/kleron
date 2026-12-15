// @vitest-environment node

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  antigravityTaskLogDirs,
  defaultHasStepOutput,
  readTaskLogTailLine,
  stepOutputPathForTaskLog,
  TaskLogWatchdog,
  scanTaskLogs,
  type TaskLogActivity,
  type TaskLogDone,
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
    mockScan = vi.fn().mockResolvedValue([])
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

  it('emits onActivity with tail lines for new and growing logs and seeds immediately on start', async () => {
    const onActivity = vi.fn<(activity: TaskLogActivity) => void>()
    const readTailLine = vi
      .fn<(filePath: string, sizeBytes: number) => Promise<string | null>>()
      .mockResolvedValueOnce('Step 1 of 3')
      .mockResolvedValueOnce('Step 2 of 3')
    mockScan.mockResolvedValueOnce([])

    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 10_000,
      onOversize: mockOnOversize,
      onActivity,
      now: mockNow,
      scan: mockScan,
      readTailLine
    })

    // start() immediately seeds baseline before any interval fires.
    vi.useFakeTimers()
    watchdog.start()
    await Promise.resolve()
    expect(mockScan).toHaveBeenCalledTimes(1)
    expect(onActivity).not.toHaveBeenCalled()
    watchdog.dispose()
    vi.useRealTimers()

    const liveWatchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 10_000,
      onOversize: mockOnOversize,
      onActivity,
      now: mockNow,
      scan: mockScan,
      readTailLine
    })
    mockScan.mockResolvedValueOnce([])
    await liveWatchdog.checkNow()

    mockNow.mockReturnValue(2000)
    mockScan.mockResolvedValueOnce([{ path: '/logs/task-631.log', sizeBytes: 512, mtimeMs: 2000 }])
    await liveWatchdog.checkNow()
    expect(onActivity).toHaveBeenLastCalledWith({
      taskId: 'task-631',
      filePath: '/logs/task-631.log',
      sizeBytes: 512,
      lastLine: 'Step 1 of 3',
      isNew: true,
      atMs: 2000
    })

    mockNow.mockReturnValue(5000)
    mockScan.mockResolvedValueOnce([{ path: '/logs/task-631.log', sizeBytes: 1024, mtimeMs: 5000 }])
    await liveWatchdog.checkNow()
    expect(onActivity).toHaveBeenLastCalledWith({
      taskId: 'task-631',
      filePath: '/logs/task-631.log',
      sizeBytes: 1024,
      lastLine: 'Step 2 of 3',
      isNew: false,
      atMs: 5000
    })
  })

  it('retires a task immediately when sibling step output appears and does not re-emit while quiet', async () => {
    const onActivity = vi.fn<(activity: TaskLogActivity) => void>()
    const onTaskDone = vi.fn<(done: TaskLogDone) => void>()
    const hasStepOutput = vi.fn<(filePath: string) => Promise<boolean>>().mockResolvedValue(false)
    const logPath = path.join('/brain', 's1', '.system_generated', 'tasks', 'task-17.log')

    const watchdog = new TaskLogWatchdog({
      sessionId: 's1',
      getLimitBytes: () => 10_000,
      onOversize: mockOnOversize,
      onActivity,
      onTaskDone,
      taskIdleMs: 45_000,
      now: mockNow,
      scan: mockScan,
      readTailLine: vi.fn().mockResolvedValue('done'),
      hasStepOutput
    })

    // Seed empty
    mockScan.mockResolvedValueOnce([])
    await watchdog.checkNow()

    // Task starts and writes
    mockNow.mockReturnValue(2_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 512, mtimeMs: 2_000 }])
    await watchdog.checkNow()
    expect(onActivity).toHaveBeenCalledTimes(1)
    expect(onTaskDone).not.toHaveBeenCalled()

    // Task finishes: log stops growing and steps/17/output.txt now exists
    mockNow.mockReturnValue(5_000)
    hasStepOutput.mockResolvedValueOnce(true)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 512, mtimeMs: 2_000 }])
    await watchdog.checkNow()
    expect(onTaskDone).toHaveBeenCalledTimes(1)
    expect(onTaskDone).toHaveBeenCalledWith({
      taskId: 'task-17',
      filePath: logPath,
      reason: 'completed',
      atMs: 5_000
    })

    // Next quiet poll should not re-emit or re-probe the retired task
    mockNow.mockReturnValue(8_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 512, mtimeMs: 2_000 }])
    await watchdog.checkNow()
    expect(onTaskDone).toHaveBeenCalledTimes(1)
    expect(hasStepOutput).toHaveBeenCalledTimes(1)
  })

  it('retires a task immediately when its log file disappears and detects it again if recreated', async () => {
    const onActivity = vi.fn<(activity: TaskLogActivity) => void>()
    const onTaskDone = vi.fn<(done: TaskLogDone) => void>()
    const logPath = path.join('/logs', 'task-9.log')

    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 10_000,
      onOversize: mockOnOversize,
      onActivity,
      onTaskDone,
      now: mockNow,
      scan: mockScan,
      readTailLine: vi.fn().mockResolvedValue('running'),
      hasStepOutput: vi.fn().mockResolvedValue(false)
    })

    mockScan.mockResolvedValueOnce([])
    await watchdog.checkNow()

    mockNow.mockReturnValue(2_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 128, mtimeMs: 2_000 }])
    await watchdog.checkNow()
    expect(onActivity).toHaveBeenCalledTimes(1)

    mockNow.mockReturnValue(5_000)
    mockScan.mockResolvedValueOnce([])
    await watchdog.checkNow()
    expect(onTaskDone).toHaveBeenCalledWith({
      taskId: 'task-9',
      filePath: logPath,
      reason: 'removed',
      atMs: 5_000
    })

    // Recreated later with smaller size is detected as new again
    mockNow.mockReturnValue(8_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 64, mtimeMs: 8_000 }])
    await watchdog.checkNow()
    expect(onActivity).toHaveBeenCalledTimes(2)
    expect(onActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskId: 'task-9', isNew: true, atMs: 8_000 })
    )
  })

  it('retires a silent task after taskIdleMs and re-activates it if new output arrives later', async () => {
    const onActivity = vi.fn<(activity: TaskLogActivity) => void>()
    const onTaskDone = vi.fn<(done: TaskLogDone) => void>()
    const logPath = path.join('/logs', 'task-24.log')

    const watchdog = new TaskLogWatchdog({
      sessionId: 'test',
      getLimitBytes: () => 10_000,
      onOversize: mockOnOversize,
      onActivity,
      onTaskDone,
      taskIdleMs: 45_000,
      now: mockNow,
      scan: mockScan,
      readTailLine: vi.fn().mockResolvedValue('output'),
      hasStepOutput: vi.fn().mockResolvedValue(false)
    })

    mockScan.mockResolvedValueOnce([])
    await watchdog.checkNow()

    mockNow.mockReturnValue(10_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 256, mtimeMs: 10_000 }])
    await watchdog.checkNow()
    expect(onActivity).toHaveBeenCalledTimes(1)

    // Quiet for 30s (e.g. silent npm ci): still active, not retired yet
    mockNow.mockReturnValue(40_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 256, mtimeMs: 10_000 }])
    await watchdog.checkNow()
    expect(onTaskDone).not.toHaveBeenCalled()

    // Quiet for 45s: retired as idle, while turn liveness (120s window) remains true
    mockNow.mockReturnValue(55_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 256, mtimeMs: 10_000 }])
    await watchdog.checkNow()
    expect(onTaskDone).toHaveBeenCalledWith({
      taskId: 'task-24',
      filePath: logPath,
      reason: 'idle',
      atMs: 55_000
    })
    expect(watchdog.hasRecentActivity(120_000)).toBe(true)

    // Resumes printing later: seamlessly re-activates with isNew: true
    mockNow.mockReturnValue(65_000)
    mockScan.mockResolvedValueOnce([{ path: logPath, sizeBytes: 512, mtimeMs: 65_000 }])
    await watchdog.checkNow()
    expect(onActivity).toHaveBeenCalledTimes(2)
    expect(onActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskId: 'task-24', isNew: true, sizeBytes: 512, atMs: 65_000 })
    )
  })
})

describe('stepOutputPathForTaskLog and defaultHasStepOutput', () => {
  it('resolves sibling steps/<N>/output.txt for numeric task logs inside tasks/ only', () => {
    const valid = path.join('/brain', 'conv-1', '.system_generated', 'tasks', 'task-24.log')
    expect(stepOutputPathForTaskLog(valid)).toBe(
      path.join('/brain', 'conv-1', '.system_generated', 'steps', '24', 'output.txt')
    )
    expect(stepOutputPathForTaskLog(path.join('/other', 'task-24.log'))).toBeNull()
    expect(stepOutputPathForTaskLog(path.join('/brain', 'tasks', 'task-abc.log'))).toBeNull()
  })

  it('detects sibling steps/<N>/output.txt on disk across platforms', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-step-out-'))
    try {
      const tasksDir = path.join(tmp, '.system_generated', 'tasks')
      const stepDir = path.join(tmp, '.system_generated', 'steps', '42')
      fs.mkdirSync(tasksDir, { recursive: true })
      const logPath = path.join(tasksDir, 'task-42.log')
      fs.writeFileSync(logPath, 'running...\n')

      expect(await defaultHasStepOutput(logPath)).toBe(false)

      fs.mkdirSync(stepDir, { recursive: true })
      fs.writeFileSync(path.join(stepDir, 'output.txt'), 'done\n')
      expect(await defaultHasStepOutput(logPath)).toBe(true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('readTaskLogTailLine', () => {
  it('reads the last non-empty line, strips ANSI escapes, and bounds large files to tail bytes', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-tail-test-'))
    try {
      const logPath = path.join(tmp, 'task-99.log')
      const padding = 'x'.repeat(8192) + '\n'
      fs.writeFileSync(logPath, `${padding}\x1b[32mMapped 48/93 addresses\x1b[0m\r\n   \r\n`)
      expect(await readTaskLogTailLine(logPath)).toBe('Mapped 48/93 addresses')
      expect(await readTaskLogTailLine(path.join(tmp, 'missing.log'))).toBeNull()
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

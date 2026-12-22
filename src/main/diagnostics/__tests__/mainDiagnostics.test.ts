// =============================================================================
// installMainDiagnostics — settings-driven console tee gating.
// =============================================================================
// Mode resolution itself (`auto`/`on`/`off` × packaged/unpackaged) is pure and
// covered directly against `resolveDiagnosticsConfig` in DiagnosticsLog.test.ts.
// This file covers the one thing that needs the real wiring: that
// `diagnostics.consoleTee` actually gates `console.*` mirroring once installed,
// while explicit `record()` calls (crash hooks, structured reports) keep
// working regardless.
//
// `electron` and SettingsService are mocked to the narrowest surface this
// needs — see kleronMcpService.antigravityRouting.test.ts for the same
// narrowest-module-mock precedent. `vi.resetModules()` per test works around
// `installMainDiagnostics`'s own `installed` latch (see mainDiagnostics.ts).
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagnosticsLog } from '../DiagnosticsLog'

let dir: string
let settingsMock: { mode: 'auto' | 'on' | 'off'; consoleTee: boolean }
let isPackagedMock: boolean

vi.mock('electron', () => ({
  app: {
    getPath: () => dir,
    get isPackaged() {
      return isPackagedMock
    },
    getVersion: () => '0.0.0-test'
  },
  dialog: {
    showErrorBox: vi.fn()
  },
  ipcMain: {
    on: vi.fn(),
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      registeredHandlers.set(channel, fn)
    }
  }
}))

const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    load: vi.fn(),
    get: (key: string) => (key === 'diagnostics.mode' ? settingsMock.mode : settingsMock.consoleTee)
  }
}))

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-maindiag-'))
  settingsMock = { mode: 'on', consoleTee: true }
  isPackagedMock = false
  vi.resetModules()
})

afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(dir, { recursive: true, force: true })
})

async function installFresh(): Promise<{
  installMainDiagnostics: () => void
  getDiagnosticsLog: () => DiagnosticsLog
}> {
  const mod = await import('../mainDiagnostics')
  mod.installMainDiagnostics()
  return mod
}

describe('installMainDiagnostics — consoleTee', () => {
  it('mirrors console output into the log when consoleTee is on', async () => {
    settingsMock = { mode: 'on', consoleTee: true }
    const { getDiagnosticsLog } = await installFresh()

    console.log('mirrored line')

    const entry = getDiagnosticsLog()
      .dump()
      .entries.find((e) => e.tag === 'console')
    expect(entry?.msg).toContain('mirrored line')
  })

  it('stops console mirroring when consoleTee is off, while explicit records still land', async () => {
    settingsMock = { mode: 'on', consoleTee: false }
    const { getDiagnosticsLog } = await installFresh()
    const diag = getDiagnosticsLog()

    console.log('should not be mirrored')
    diag.record({ src: 'main', level: 'info', tag: 'explicit', msg: 'still lands' })

    const tags = diag.dump().entries.map((e) => e.tag)
    expect(tags).not.toContain('console')
    expect(tags).toContain('explicit')
  })

  it('mode off disables the disk sink and console tee, while explicit records still populate the ring', async () => {
    settingsMock = { mode: 'off', consoleTee: true }
    const { getDiagnosticsLog } = await installFresh()
    const diag = getDiagnosticsLog()

    console.log('never recorded')
    diag.record({ src: 'main', level: 'error', tag: 'explicit', msg: 'buffered in ring' })

    expect(fs.existsSync(path.join(dir, 'logs'))).toBe(false)
    expect(diag.writable).toBe(false)
    expect(diag.dump().entries.map((e) => e.tag)).toEqual(['explicit'])
  })

  it('auto in a packaged build skips disk writes while keeping the ring populated for bug reports', async () => {
    isPackagedMock = true
    settingsMock = { mode: 'auto', consoleTee: true }
    const { getDiagnosticsLog } = await installFresh()
    const diag = getDiagnosticsLog()

    diag.record({ src: 'renderer', level: 'error', tag: 'vue:error', msg: 'boom in packaged' })

    expect(fs.existsSync(path.join(dir, 'logs'))).toBe(false)
    expect(diag.writable).toBe(false)
    expect(diag.dump().entries).toHaveLength(1)
    expect(diag.dump().entries[0]).toMatchObject({ tag: 'vue:error', msg: 'boom in packaged' })
  })
})

describe('main-process stall probe', () => {
  it('reports only lateness past the threshold', async () => {
    const { loopStallMs } = await import('../mainDiagnostics')
    expect(loopStallMs(1000, 1050)).toBeNull()
    expect(loopStallMs(1000, 1100)).toBeNull()
    expect(loopStallMs(1000, 1640.4)).toBe(640)
  })

  it('records a main:stall entry when the event loop is blocked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    settingsMock = { mode: 'on', consoleTee: false }
    const { getDiagnosticsLog } = await installFresh()

    // On-time ticks record nothing.
    vi.advanceTimersByTime(1000)
    expect(
      getDiagnosticsLog()
        .dump()
        .entries.some((e) => e.tag === 'main:stall')
    ).toBe(false)

    // Block for 600 ms: the clock jumps without the timer getting to run.
    vi.setSystemTime(Date.now() + 600)
    vi.advanceTimersByTime(250)
    const stall = getDiagnosticsLog()
      .dump()
      .entries.find((e) => e.tag === 'main:stall')
    expect(stall?.data).toEqual(expect.objectContaining({ ms: 600 }))
  })

  it('summarises IPC activity per window and resets after each take', async () => {
    const { createIpcActivityTracker } = await import('../mainDiagnostics')
    let t = 0
    const tracker = createIpcActivityTracker(() => t)
    expect(tracker.take()).toBeNull()

    let end = tracker.begin('git:status')
    t += 40
    end()
    end = tracker.begin('git:status')
    t += 10
    end()
    end = tracker.begin('fs:read')
    t += 5
    end()
    let settle!: () => void
    tracker.trackPending(
      'chat:send',
      new Promise<void>((resolve) => {
        settle = resolve
      }),
      true
    )
    // A handled rejection clears its pending entry too.
    tracker.trackPending('fs:write', Promise.reject(new Error('disk full')), true)
    await Promise.resolve()
    t += 300

    expect(tracker.take()).toEqual({
      calls: 3,
      top: [
        { channel: 'git:status', calls: 2, syncMs: 50, maxSyncMs: 40 },
        { channel: 'fs:read', calls: 1, syncMs: 5, maxSyncMs: 5 }
      ],
      pending: [{ channel: 'chat:send', ageMs: 300 }]
    })

    // Ran-handler counts reset; the still-pending handler carries over until it settles.
    expect(tracker.take()).toEqual({
      calls: 0,
      top: [],
      pending: [{ channel: 'chat:send', ageMs: 300 }]
    })
    settle()
    await Promise.resolve()
    await Promise.resolve()
    expect(tracker.take()).toBeNull()
  })

  it('drain resets recorded calls without reporting them while preserving pending activity', async () => {
    const { createIpcActivityTracker } = await import('../mainDiagnostics')
    let t = 0
    const tracker = createIpcActivityTracker(() => t)

    let end = tracker.begin('git:status')
    t += 20
    end()
    tracker.drain()
    expect(tracker.take()).toBeNull()

    end = tracker.begin('fs:read')
    t += 10
    end()
    let settle!: () => void
    tracker.trackPending(
      'chat:send',
      new Promise<void>((resolve) => {
        settle = resolve
      }),
      true
    )
    t += 200

    tracker.drain()

    expect(tracker.take()).toEqual({
      calls: 0,
      top: [],
      pending: [{ channel: 'chat:send', ageMs: 200 }]
    })

    settle()
    await Promise.resolve()
    await Promise.resolve()
    expect(tracker.take()).toBeNull()
  })

  it('attaches the IPC handlers that ran to the main:stall entry', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    settingsMock = { mode: 'on', consoleTee: false }
    const { getDiagnosticsLog } = await installFresh()
    const { ipcMain } = await import('electron')

    const handler = vi.fn(() => 'ok')
    ipcMain.handle('test:slow', handler)
    const registered = registeredHandlers.get('test:slow')
    expect(registered).not.toBe(handler)
    expect(registered?.({}, 'arg')).toBe('ok')
    expect(handler).toHaveBeenCalledWith({}, 'arg')

    vi.setSystemTime(Date.now() + 600)
    vi.advanceTimersByTime(250)
    const stall = getDiagnosticsLog()
      .dump()
      .entries.find((e) => e.tag === 'main:stall')
    expect(stall?.data).toMatchObject({
      ms: 600,
      ipc: { calls: 1, top: [{ channel: 'test:slow', calls: 1 }], pending: [] }
    })
  })

  it('does not run when diagnostics are off', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    settingsMock = { mode: 'off', consoleTee: false }
    await installFresh()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('IPC handler failures', () => {
  const failures = (diag: DiagnosticsLog): Array<{ tag: string; msg: string; data?: unknown }> =>
    diag.dump().entries.filter((e) => e.tag.startsWith('ipc:'))

  it('collapses repeats of one cause into a single line with a count', async () => {
    const { createRepeatCollapser } = await import('@shared/diagnostics')
    const collapse = createRepeatCollapser(1000)
    expect(collapse('a', 0)).toEqual({ report: true, repeats: 0 })
    expect(collapse('a', 10).report).toBe(false)
    expect(collapse('a', 20).report).toBe(false)
    expect(collapse('b', 30)).toEqual({ report: true, repeats: 0 })
    expect(collapse('a', 1500)).toEqual({ report: true, repeats: 2 })
  })

  it('summarises arguments without their contents', async () => {
    const { summarizeIpcArgs } = await import('../mainDiagnostics')
    expect(
      summarizeIpcArgs([
        '/repo/a.ts',
        'x'.repeat(500),
        3,
        null,
        [1, 2],
        new Uint8Array(4),
        { a: 1, b: 2 }
      ])
    ).toEqual(['/repo/a.ts', 'string(500)', 3, null, 'array(2)', 'bytes(4)', '{a,b}'])
  })

  it('records a throwing or rejecting handler once per cause and keeps the rejection', async () => {
    settingsMock = { mode: 'on', consoleTee: true }
    const { getDiagnosticsLog } = await installFresh()
    const { ipcMain } = await import('electron')
    ipcMain.handle('test:sync-throw', () => {
      throw new Error('boom')
    })
    ipcMain.handle('test:reject', async () => {
      throw new Error('disk full')
    })
    const event = {}
    expect(() => registeredHandlers.get('test:sync-throw')!(event, 'a')).toThrow('boom')
    for (let i = 0; i < 3; i++) {
      await expect(registeredHandlers.get('test:reject')!(event, '/repo')).rejects.toThrow(
        'disk full'
      )
    }
    // Electron's own unstructured line is dropped from the file.
    console.error("Error occurred in handler for 'test:reject':", new Error('disk full'))

    const diag = getDiagnosticsLog()
    const lines = failures(diag)
    expect(lines.map((l) => l.msg)).toEqual(['test:sync-throw: boom', 'test:reject: disk full'])
    expect(lines[1].data).toMatchObject({ channel: 'test:reject', args: ['/repo'] })
    expect(diag.dump().entries.some((e) => e.msg.startsWith('Error occurred in handler'))).toBe(
      false
    )
  })

  it('records { ok: false, error } results as warnings and leaves { ok: false, reason } quiet', async () => {
    settingsMock = { mode: 'on', consoleTee: false }
    const { getDiagnosticsLog } = await installFresh()
    const { ipcMain } = await import('electron')
    ipcMain.handle('test:refused', async () => ({ ok: false, error: 'no model' }))
    ipcMain.handle('test:claimed', () => ({ ok: false, reason: 'claimed' }))
    await registeredHandlers.get('test:refused')!({})
    registeredHandlers.get('test:claimed')!({})
    await Promise.resolve()

    const lines = failures(getDiagnosticsLog())
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ tag: 'ipc:handler-error', msg: 'test:refused: no model' })
  })
})

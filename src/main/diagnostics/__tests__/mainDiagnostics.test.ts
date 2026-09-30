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
    on: vi.fn()
  }
}))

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

  it('mode off disables the JSONL sink outright — no logs directory, dump stays empty', async () => {
    settingsMock = { mode: 'off', consoleTee: true }
    const { getDiagnosticsLog } = await installFresh()
    const diag = getDiagnosticsLog()

    console.log('never recorded')
    diag.record({ src: 'main', level: 'info', tag: 'explicit', msg: 'also dropped' })

    expect(fs.existsSync(path.join(dir, 'logs'))).toBe(false)
    expect(diag.dump().entries).toEqual([])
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
    expect(stall?.data).toEqual({ ms: 600 })
  })

  it('does not run when diagnostics are off', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    settingsMock = { mode: 'off', consoleTee: false }
    await installFresh()
    expect(vi.getTimerCount()).toBe(0)
  })
})

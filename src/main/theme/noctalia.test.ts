import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { noctaliaTemplate } from '@shared/theme/noctalia'

const host = vi.hoisted(() => ({
  root: '',
  source: 'noctalia',
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))
const settings = Object.assign(new EventEmitter(), { get: () => host.source })
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: (...args: unknown[]) => unknown) => host.handlers.set(name, fn)
  }
}))
vi.mock('../services/SettingsService', () => ({ settingsService: settings }))
vi.mock('../services/windowBroadcast', () => ({ broadcast: vi.fn() }))

let stop: (() => void) | undefined
afterEach(async () => {
  stop?.()
  settings.removeAllListeners()
  vi.unstubAllEnvs()
  if (host.root) fs.rmSync(host.root, { recursive: true, force: true })
})

describe.skipIf(process.platform !== 'linux')('live Noctalia import', () => {
  it('handles creation, atomic replacement, malformed content, disable and re-enable', async () => {
    host.root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-noctalia-watch-'))
    vi.stubEnv('XDG_STATE_HOME', host.root)
    const { installNoctaliaThemeSync, getNoctaliaStatus, stopNoctaliaThemeSync } =
      await import('./noctalia')
    stop = stopNoctaliaThemeSync
    installNoctaliaThemeSync()
    expect(getNoctaliaStatus().state).toBe('waiting')
    const target = getNoctaliaStatus().palettePath
    const palette = (color: string): string => noctaliaTemplate().replace(/\{\{[^}]+\}\}/g, color)
    fs.writeFileSync(target, palette('#123456'))
    await vi.waitFor(() => expect(getNoctaliaStatus().state).toBe('synced'), { timeout: 3000 })

    fs.writeFileSync(`${target}.tmp`, palette('#abcdef'))
    fs.renameSync(`${target}.tmp`, target)
    await vi.waitFor(() => expect(getNoctaliaStatus().palette?.dark?.primary).toBe('#abcdef'), {
      timeout: 3000
    })

    fs.writeFileSync(target, '{"version":')
    await vi.waitFor(() => expect(getNoctaliaStatus().state).toBe('error'), { timeout: 3000 })
    expect(getNoctaliaStatus().palette?.dark?.primary).toBe('#abcdef')

    host.source = 'kleron'
    settings.emit('changed')
    expect(getNoctaliaStatus().state).toBe('disabled')
    expect(getNoctaliaStatus().palette).toBeNull()
    fs.writeFileSync(target, palette('#eeeeee'))
    host.source = 'noctalia'
    settings.emit('changed')
    expect(getNoctaliaStatus().state).toBe('synced')
    expect(getNoctaliaStatus().palette?.light?.surface).toBe('#eeeeee')
  })
})

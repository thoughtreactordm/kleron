import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  openExternal: vi.fn(async () => {}),
  openWindow: null as ((details: { url: string }) => { action: string }) | null
}))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('events')
  class BrowserWindow extends Emitter {
    webContents = Object.assign(new Emitter(), {
      setWindowOpenHandler: (fn: typeof h.openWindow) => (h.openWindow = fn)
    })
    loadFile = vi.fn()
    isDestroyed = (): boolean => false
    getBounds = (): object => ({ x: 1, y: 2, width: 300, height: 400 })
    close(): void {
      this.emit('closed')
    }
  }
  return { BrowserWindow, shell: { openExternal: h.openExternal } }
})
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: vi.fn(), set: vi.fn() }
}))
vi.mock('../../ipc/typedIpc', () => ({ handleIpc: vi.fn() }))
vi.mock('../mainWindowRef', () => ({ getMainWindow: () => null }))
vi.mock('../windowTheme', () => ({
  currentWindowChrome: () => ({}),
  markSeeThrough: vi.fn(),
  POPOUT_TITLEBAR_OVERLAY_HEIGHT: 32,
  seeThroughWindowOptions: () => ({}),
  titleBarOverlayOptions: () => ({})
}))
vi.mock('../appZoom', () => ({ installAppZoom: vi.fn() }))
vi.mock('../editContextMenu', () => ({ forwardEditContextMenu: vi.fn() }))
vi.mock('../rendererUrl', () => ({ devRendererUrl: () => null }))

import { settingsService } from '../../services/SettingsService'
import { closeAllPopoutWindows, createPopoutWindow } from '../PopoutWindowManager'

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  closeAllPopoutWindows()
  vi.clearAllMocks()
})

describe('PopoutWindowManager', () => {
  it('opens mail links in the mail app, as the main window does', () => {
    createPopoutWindow('chat')
    expect(h.openWindow!({ url: 'mailto:someone@example.com' })).toEqual({ action: 'deny' })
    expect(h.openExternal).toHaveBeenCalledWith('mailto:someone@example.com')

    h.openExternal.mockClear()
    h.openWindow!({ url: 'file:///etc/passwd' })
    expect(h.openExternal).not.toHaveBeenCalled()
  })

  it('saves a moved window without changing the object the settings returned', () => {
    vi.useFakeTimers()
    const stored = {}
    vi.mocked(settingsService.get).mockReturnValue(stored as never)

    createPopoutWindow('chat')!.emit('move')
    vi.advanceTimersByTime(500)

    expect(settingsService.set).toHaveBeenCalledWith('layout.popoutBounds', {
      chat: { x: 1, y: 2, width: 300, height: 400 }
    })
    expect(stored).toEqual({})
  })
})

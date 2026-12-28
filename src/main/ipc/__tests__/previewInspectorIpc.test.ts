import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { PREVIEW_CHANNELS } from '@shared/preview/types'

const manager = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('electron', () => ({ BrowserWindow: class {}, ipcMain: { handle: vi.fn() } }))
vi.mock('../../preview/PreviewSessionManager', () => ({
  getPreviewSessionManager: () => manager.current
}))

import { registerPreviewInspectorHandlers } from '../previewInspectorIpc'

it('tells the renderer when a preview session crashes', () => {
  const events = Object.assign(new EventEmitter(), { onCdpEvent: () => () => {} })
  manager.current = events
  const send = vi.fn()
  registerPreviewInspectorHandlers(
    () => ({ isDestroyed: () => false, webContents: { send } }) as unknown as BrowserWindow
  )

  events.emit('session:crashed', { session: { id: 's1' }, reason: 'exit 1' })

  expect(send).toHaveBeenCalledWith(PREVIEW_CHANNELS.SESSION_CRASHED, {
    sessionId: 's1',
    reason: 'exit 1'
  })
})

// =============================================================================
// Phase X — Builder Mode — Preview IPC handlers (WS-A slice)
// =============================================================================
// Registers `builder:preview:*` channels that delegate to the
// PreviewSessionManager singleton. HMR push lands with its owning card.
//
// Reference: WS-A — Preview Session Layer §IPC channels.
// =============================================================================

import { ipcMain, BrowserWindow } from 'electron'
import { getPreviewSessionManager } from '../builder/PreviewSessionManager'
import type {
  CreatePreviewSessionOptions,
  PreviewFailure,
  PreviewSession
} from '@shared/builder/preview'

/**
 * Wire the manager's lifecycle EventEmitter to a renderer push channel.
 * Renderer subscribes to `builder:preview:event` and discriminates on `.type`.
 *
 * Forwarding listeners are installed exactly once per call (idempotent guard
 * via the `forwardingInstalled` flag) so re-registering during tests / HMR
 * does not stack duplicate listeners on the manager.
 */
let forwardingInstalled = false

export function registerBuilderPreviewHandlers(getMainWindow: () => BrowserWindow | null): void {
  const manager = getPreviewSessionManager()

  ipcMain.handle('builder:preview:detectSupport', async (_event, projectRoot: string) => {
    return manager.detectSupport(projectRoot)
  })

  ipcMain.handle(
    'builder:preview:create',
    (_event, opts: CreatePreviewSessionOptions): PreviewSession => {
      return manager.create(opts)
    }
  )

  ipcMain.handle('builder:preview:start', async (_event, sessionId: string) => {
    return manager.start(sessionId)
  })

  ipcMain.handle('builder:preview:stop', async (_event, sessionId: string) => {
    await manager.stop(sessionId)
  })

  ipcMain.handle('builder:preview:restart', async (_event, sessionId: string) => {
    return manager.restart(sessionId)
  })

  ipcMain.handle('builder:preview:sleep', async (_event, sessionId: string) => {
    await manager.sleep(sessionId)
  })

  ipcMain.handle('builder:preview:wake', async (_event, sessionId: string) => {
    return manager.wake(sessionId)
  })

  ipcMain.handle('builder:preview:list', () => manager.list())

  ipcMain.on(
    'builder:preview:setBounds',
    (
      _event,
      payload: {
        sessionId: string
        bounds: { x: number; y: number; width: number; height: number }
      }
    ) => {
      manager.setBounds(payload.sessionId, payload.bounds)
    }
  )

  ipcMain.on(
    'builder:preview:setVisible',
    (_event, payload: { sessionId: string; visible: boolean }) => {
      manager.setVisible(payload.sessionId, payload.visible)
    }
  )

  ipcMain.handle(
    'builder:preview:sendCommand',
    async (
      _event,
      payload: { sessionId: string; method: string; params?: object }
    ): Promise<unknown> => {
      return manager.sendCommand(payload.sessionId, payload.method, payload.params)
    }
  )

  ipcMain.handle(
    'builder:preview:capturePage',
    async (_event, sessionId: string): Promise<string | null> => {
      return manager.capturePage(sessionId)
    }
  )

  if (forwardingInstalled) return
  forwardingInstalled = true

  type EventType = 'changed' | 'url-detected' | 'crashed' | 'failed'
  function push(type: EventType, payload: unknown): void {
    const window = getMainWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send('builder:preview:event', { type, payload })
  }

  manager.on('session:changed', (session: PreviewSession) => push('changed', session))
  manager.on('session:url-detected', (data: { session: PreviewSession; url: string }) =>
    push('url-detected', data)
  )
  manager.on('session:crashed', (data: { session: PreviewSession; reason: string }) =>
    push('crashed', data)
  )
  manager.on('session:failed', (data: { session: PreviewSession; failure: PreviewFailure }) =>
    push('failed', data)
  )
}

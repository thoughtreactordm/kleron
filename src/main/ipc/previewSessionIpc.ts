// =============================================================================
// Phase X — Preview Mode — Preview IPC handlers (WS-A slice)
// =============================================================================
// Registers `preview:*` channels that delegate to the
// PreviewSessionManager singleton. HMR push lands with its owning card.
//
// Reference: WS-A — Preview Session Layer §IPC channels.
// =============================================================================

import { ipcMain, BrowserWindow } from 'electron'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { revokeAgentPreviewControl } from '../adapters/http-agentic/tools/kleronTools'
import type {
  CreatePreviewSessionOptions,
  PreviewFailure,
  PreviewSession
} from '@shared/preview/preview'

/**
 * Wire the manager's lifecycle EventEmitter to a renderer push channel.
 * Renderer subscribes to `preview:event` and discriminates on `.type`.
 *
 * Forwarding listeners are installed exactly once per call (idempotent guard
 * via the `forwardingInstalled` flag) so re-registering during tests / HMR
 * does not stack duplicate listeners on the manager.
 */
let forwardingInstalled = false

export function registerPreviewSessionHandlers(getMainWindow: () => BrowserWindow | null): void {
  const manager = getPreviewSessionManager()

  ipcMain.handle('preview:detectSupport', async (_event, projectRoot: string) => {
    return manager.detectSupport(projectRoot)
  })

  ipcMain.handle('preview:create', (_event, opts: CreatePreviewSessionOptions): PreviewSession => {
    return manager.create(opts)
  })

  ipcMain.handle('preview:start', async (_event, sessionId: string) => {
    return manager.start(sessionId)
  })

  ipcMain.handle('preview:stop', async (_event, sessionId: string) => {
    await manager.stop(sessionId)
  })

  ipcMain.handle('preview:restart', async (_event, sessionId: string) => {
    return manager.restart(sessionId)
  })

  ipcMain.handle('preview:sleep', async (_event, sessionId: string) => {
    await manager.sleep(sessionId)
  })

  ipcMain.handle('preview:wake', async (_event, sessionId: string) => {
    return manager.wake(sessionId)
  })

  ipcMain.handle('preview:list', () => manager.list())

  // WS18-2: user-initiated revoke of a conversation's preview-control grant.
  ipcMain.handle('preview:revokeAgentControl', (_event, conversationId: string): void => {
    revokeAgentPreviewControl(conversationId)
  })

  ipcMain.on(
    'preview:setBounds',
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

  ipcMain.on('preview:setVisible', (_event, payload: { sessionId: string; visible: boolean }) => {
    manager.setVisible(payload.sessionId, payload.visible)
  })

  ipcMain.on('preview:setZoom', (_event, payload: { sessionId: string; factor: number }) => {
    manager.setZoom(payload.sessionId, payload.factor)
  })

  ipcMain.handle(
    'preview:sendCommand',
    async (
      _event,
      payload: { sessionId: string; method: string; params?: object }
    ): Promise<unknown> => {
      return manager.sendCommand(payload.sessionId, payload.method, payload.params)
    }
  )

  ipcMain.handle(
    'preview:capturePage',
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
    window.webContents.send('preview:event', { type, payload })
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

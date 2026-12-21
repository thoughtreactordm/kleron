// =============================================================================
// Phase X — Preview Mode — Preview IPC handlers (WS-A slice)
// =============================================================================
// Registers `preview:*` channels that delegate to the
// PreviewSessionManager singleton. HMR push lands with its owning card.
//
// Reference: WS-A — Preview Session Layer §IPC channels.
// =============================================================================

import { BrowserWindow, ipcMain } from 'electron'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { revokeAgentPreviewControl } from '../preview/previewAgentControl'
import type {
  BrowserTab,
  CreateBrowserTabOptions,
  CreatePreviewSessionOptions,
  PreviewFailure,
  PreviewSession,
  ViewportSpec
} from '@shared/preview/preview'
import { handleIpc, handleSyncIpc, onIpcMessage } from './typedIpc'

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

  handleIpc('preview:detectSupport', async (_event, projectRoot: string) => {
    return manager.detectSupport(projectRoot)
  })

  handleIpc('preview:create', (_event, opts: CreatePreviewSessionOptions): PreviewSession => {
    return manager.create(opts)
  })

  handleIpc('preview:start', async (_event, sessionId: string) => {
    return manager.start(sessionId)
  })

  handleIpc('preview:stop', async (_event, sessionId: string) => {
    await manager.stop(sessionId)
  })

  handleIpc('preview:restart', async (_event, sessionId: string) => {
    return manager.restart(sessionId)
  })

  handleIpc('preview:sleep', async (_event, sessionId: string) => {
    await manager.sleep(sessionId)
  })

  handleIpc('preview:wake', async (_event, sessionId: string) => {
    return manager.wake(sessionId)
  })

  handleIpc('preview:list', () => manager.list())

  // WS18-2: user-initiated revoke of a conversation's preview-control grant.
  handleIpc('preview:revokeAgentControl', (_event, conversationId: string): void => {
    revokeAgentPreviewControl(conversationId)
  })

  onIpcMessage(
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

  onIpcMessage('preview:setVisible', (_event, payload: { sessionId: string; visible: boolean }) => {
    manager.setVisible(payload.sessionId, payload.visible)
  })

  handleSyncIpc(
    'preview:setVisibleSync',
    (_event, payload: { sessionId: string; visible: boolean }): boolean => {
      manager.setVisible(payload.sessionId, payload.visible)
      return true
    }
  )

  onIpcMessage('preview:setZoom', (_event, payload: { sessionId: string; factor: number }) => {
    manager.setZoom(payload.sessionId, payload.factor)
  })

  handleIpc(
    'preview:setViewport',
    async (
      _event,
      payload: { sessionId: string; viewport: ViewportSpec | null; fitScale?: number }
    ): Promise<ViewportSpec | null> => {
      await manager.setViewportOverride(payload.sessionId, payload.viewport, payload.fitScale)
      return manager.getViewportOverride(payload.sessionId)
    }
  )

  onIpcMessage(
    'preview:setViewportScale',
    (_event, payload: { sessionId: string; scale: number }) => {
      void manager.setViewportFitScale(payload.sessionId, payload.scale).catch((err) => {
        console.warn('[preview:setViewportScale] failed:', err)
      })
    }
  )

  handleIpc(
    'preview:sendCommand',
    async (
      _event,
      payload: { sessionId: string; method: string; params?: object }
    ): Promise<unknown> => {
      return manager.sendCommand(payload.sessionId, payload.method, payload.params)
    }
  )

  handleIpc('preview:go-back', (_event, sessionId: string) => {
    manager.goBack(sessionId)
  })

  handleIpc('preview:go-forward', (_event, sessionId: string) => {
    manager.goForward(sessionId)
  })

  handleIpc('preview:capturePage', async (_event, sessionId: string): Promise<string | null> => {
    return manager.capturePage(sessionId)
  })

  handleIpc(
    'preview:tab:create',
    async (
      _event,
      payload: { sessionId: string; opts?: CreateBrowserTabOptions }
    ): Promise<BrowserTab> => {
      return manager.createTab(payload.sessionId, payload.opts)
    }
  )

  handleIpc(
    'preview:tab:switch',
    async (_event, payload: { sessionId: string; tabId: string }): Promise<BrowserTab> => {
      return manager.switchTab(payload.sessionId, payload.tabId)
    }
  )

  handleIpc(
    'preview:tab:close',
    async (_event, payload: { sessionId: string; tabId: string }): Promise<void> => {
      await manager.closeTab(payload.sessionId, payload.tabId)
    }
  )

  handleIpc(
    'preview:tab:reorder',
    (_event, payload: { sessionId: string; tabId: string; toIndex: number }): BrowserTab[] => {
      return manager.reorderTab(payload.sessionId, payload.tabId, payload.toIndex)
    }
  )

  if (forwardingInstalled) return
  forwardingInstalled = true

  ipcMain.on('preview:tab:auxclick-open', (event, payload: { url?: unknown }) => {
    if (!payload || typeof payload.url !== 'string') return
    const owner = manager.findSessionByWebContents(event.sender)
    if (!owner) return
    void manager
      .openLinkInNewTab(owner.sessionId, payload.url, {
        activate: false,
        disposition: 'background-tab'
      })
      .catch((err) => {
        console.warn(`[PreviewSession ${owner.sessionId}] auxclick open failed:`, err)
      })
  })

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

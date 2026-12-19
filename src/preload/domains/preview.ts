import { invokeIpc, sendIpc, sendSyncIpc, onIpc } from '../ipc'
import type {
  BrowserTab,
  CreateBrowserTabOptions,
  CreatePreviewSessionOptions,
  ViewportSpec
} from '@shared/preview/preview'
import type { PreviewBuildConfig, ProjectPreviewConfig } from '@shared/previewConfig'

export const previewPanelApi = {
  // Preview Mode (Phase X — WS-A) — preview session lifecycle.
  // detectSupport, create/start/stop/sleep/wake/list, mount surface
  // (setBounds/setVisible), and the raw CDP escape hatch are wired here.
  previewDetectSupport: (projectRoot: string) => invokeIpc('preview:detectSupport', projectRoot),
  previewCreate: (opts: CreatePreviewSessionOptions) => invokeIpc('preview:create', opts),
  previewStart: (sessionId: string) => invokeIpc('preview:start', sessionId),
  previewStop: (sessionId: string) => invokeIpc('preview:stop', sessionId),
  previewSleep: (sessionId: string) => invokeIpc('preview:sleep', sessionId),
  previewWake: (sessionId: string) => invokeIpc('preview:wake', sessionId),
  previewRestart: (sessionId: string) => invokeIpc('preview:restart', sessionId),
  previewList: () => invokeIpc('preview:list'),
  previewSetBounds: (
    sessionId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ) => sendIpc('preview:setBounds', { sessionId, bounds }),
  previewSetVisible: (sessionId: string, visible: boolean) =>
    sendIpc('preview:setVisible', { sessionId, visible }),
  /**
   * Synchronous hide/show for splitter drag start so Chromium unmaps the
   * WebContentsView before `pointerdown` returns and cannot steal `pointermove`/`pointerup`.
   */
  previewSetVisibleSync: (sessionId: string, visible: boolean): boolean =>
    sendSyncIpc('preview:setVisibleSync', { sessionId, visible }),
  /** Page zoom for the embedded view (1 = 100%); main clamps and re-applies across navigations. */
  previewSetZoom: (sessionId: string, factor: number) =>
    sendIpc('preview:setZoom', { sessionId, factor }),
  /** Emulate a responsive viewport / DPR override on the active tab, or clear with null. */
  previewSetViewport: (
    sessionId: string,
    viewport: ViewportSpec | null,
    fitScale?: number
  ): Promise<ViewportSpec | null> =>
    invokeIpc('preview:setViewport', { sessionId, viewport, fitScale }),
  /** Update zoom-to-fit scale for an emulated viewport during panel resize. */
  previewSetViewportScale: (sessionId: string, scale: number) =>
    sendIpc('preview:setViewportScale', { sessionId, scale }),
  previewSendCommand: (sessionId: string, method: string, params?: object) =>
    invokeIpc('preview:sendCommand', {
      sessionId,
      method,
      params
    }),
  previewGoBack: (sessionId: string) => invokeIpc('preview:go-back', sessionId),
  previewGoForward: (sessionId: string) => invokeIpc('preview:go-forward', sessionId),
  previewCapturePage: (sessionId: string) => invokeIpc('preview:capturePage', sessionId),
  previewCreateTab: (sessionId: string, opts?: CreateBrowserTabOptions): Promise<BrowserTab> =>
    invokeIpc('preview:tab:create', { sessionId, opts }),
  previewSwitchTab: (sessionId: string, tabId: string): Promise<BrowserTab> =>
    invokeIpc('preview:tab:switch', { sessionId, tabId }),
  previewCloseTab: (sessionId: string, tabId: string): Promise<void> =>
    invokeIpc('preview:tab:close', { sessionId, tabId }),
  previewReorderTab: (sessionId: string, tabId: string, toIndex: number): Promise<BrowserTab[]> =>
    invokeIpc('preview:tab:reorder', { sessionId, tabId, toIndex }),
  /**
   * Subscribe to lifecycle events pushed from the manager. Discriminate on
   * `payload.type` — see PreviewSessionEvents in @shared/preview/preview for
   * the per-event payload shape.
   */
  onPreviewEvent: (callback: (event: { type: string; payload: unknown }) => void): (() => void) =>
    onIpc('preview:event', callback),
  /** Subscribe to agent preview-control grant changes (WS18-2 "agent is driving" indicator). */
  onPreviewAgentControl: (
    callback: (payload: { conversationId: string; active: boolean; tiers: string[] }) => void
  ): (() => void) => onIpc('preview:agent-control', callback),
  /** User-initiated revoke of a conversation's preview-control grant. */
  previewRevokeAgentControl: (conversationId: string): Promise<void> =>
    invokeIpc('preview:revokeAgentControl', conversationId),

  // Preview build config IPC (per-folder — pass the active repo path so each
  // workspace folder keeps its own configs; omitting it targets the PM root)
  previewConfigGet: (projectPath?: string) => invokeIpc('preview-config:get', projectPath),
  previewConfigSetConfigs: (configs: PreviewBuildConfig[], projectPath?: string) =>
    invokeIpc('preview-config:setConfigs', configs, projectPath),
  previewConfigSetActive: (id: string, projectPath?: string) =>
    invokeIpc('preview-config:setActive', id, projectPath),
  onPreviewConfigChanged: (
    callback: (payload: { projectPath: string; config: ProjectPreviewConfig }) => void
  ): (() => void) => onIpc('preview-config:changed', callback)
}

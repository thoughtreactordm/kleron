import type {
  WidgetBackendEvent,
  WidgetBackendStatusEvent,
  WidgetCallRequest,
  WidgetDevLinkRequest,
  WidgetInstallRequest,
  WidgetMcpStatusEvent
} from '../../shared/widgets'
import type { WidgetScaffoldRequest } from '../../shared/widgetScaffold'
import { invokeIpc, onIpc } from '../ipc'

export const widgetsApi = {
  // Widget plugin IPC
  widgetsDiscover: () => invokeIpc('widgets:discover'),
  widgetsReload: () => invokeIpc('widgets:reload'),
  widgetsOpenExternal: (url: string) => invokeIpc('widgets:openExternal', url),
  widgetsOpenFolder: (id?: string) => invokeIpc('widgets:openFolder', id),
  // W5 consent: record the grants the user approved, then rescan.
  // `hash`: a project widget's folder hash, as its trust prompt showed it (W4).
  widgetsApprove: (id: string, permissions: string[], hash?: string) =>
    invokeIpc('widgets:approve', id, permissions, hash),
  // A live space's `.kleron/widgets/` changed, or a project widget was revoked.
  onWidgetsChanged: (callback: () => void): (() => void) => onIpc('widgets:changed', callback),
  // WS3-3 capability dispatcher — the renderer forwards origin-checked widget
  // calls here; main authorizes (deny-by-default) and executes.
  widgetsCall: (req: WidgetCallRequest) => invokeIpc('widgets:call', req),
  // WS3-21: kleron_widget_reload re-read a changed manifest; re-register custom widgets.
  onWidgetsRediscover: (callback: () => void): (() => void) =>
    onIpc('widgets:rediscover', callback),
  // WS3-22: draft a new widget (from an artifact or a template), then create it
  // with the grants its consent step showed.
  widgetsDraft: (req: WidgetScaffoldRequest) => invokeIpc('widgets:draft', req),
  widgetsCreate: (req: WidgetScaffoldRequest, permissions: string[]) =>
    invokeIpc('widgets:create', req, permissions),
  // WS55-4: dev-mode-only live widget loader (watched dist/ + Vite HMR).
  widgetsLinkDev: (req: WidgetDevLinkRequest) => invokeIpc('widgets:linkDev', req),
  widgetsUnlinkDev: (id: string) => invokeIpc('widgets:unlinkDev', id),
  widgetsListDevLinks: () => invokeIpc('widgets:listDevLinks'),
  onWidgetsDevReload: (callback: (widgetId: string) => void): (() => void) =>
    onIpc('widgets:devReload', callback),
  // WS55-5: one-click staged widget install (local folder, .zip, or git URL).
  widgetsInstall: (req: WidgetInstallRequest) => invokeIpc('widgets:install', req),
  widgetsPickZip: () => invokeIpc('widgets:pickZip'),
  // WS55-6: companion backend control, status, and push streams.
  widgetsRestartBackend: (widgetId: string) => invokeIpc('widgets:restartBackend', widgetId),
  widgetsBackendStatus: (widgetId: string) => invokeIpc('widgets:backendStatus', widgetId),
  onWidgetsBackendEvent: (callback: (payload: WidgetBackendEvent) => void): (() => void) =>
    onIpc('widgets:backendEvent', callback),
  onWidgetsBackendStatus: (callback: (payload: WidgetBackendStatusEvent) => void): (() => void) =>
    onIpc('widgets:backendStatus', callback),
  // WS55-7: companion MCP server status query & push stream.
  widgetsMcpStatus: (widgetId: string) => invokeIpc('widgets:mcpStatus', widgetId),
  onWidgetsMcpStatus: (callback: (payload: WidgetMcpStatusEvent) => void): (() => void) =>
    onIpc('widgets:mcpStatus', callback)
}

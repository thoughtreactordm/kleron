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
  widgetsDiscover: () => invokeIpc('widgets:discover'),
  widgetsReload: () => invokeIpc('widgets:reload'),
  widgetsOpenExternal: (url: string) => invokeIpc('widgets:openExternal', url),
  widgetsOpenFolder: (id?: string) => invokeIpc('widgets:openFolder', id),
  // Consent: record the grants the user approved, then rescan. `hash`: a project widget's folder
  // hash, as its trust prompt showed it.
  widgetsApprove: (id: string, permissions: string[], hash?: string) =>
    invokeIpc('widgets:approve', id, permissions, hash),
  // A live space's `.kleron/widgets/` changed, or a project widget was revoked.
  onWidgetsChanged: (callback: () => void): (() => void) => onIpc('widgets:changed', callback),
  // Capability dispatcher: the renderer forwards origin-checked widget calls here; main authorizes
  // (deny-by-default) and executes.
  widgetsCall: (req: WidgetCallRequest) => invokeIpc('widgets:call', req),
  // kleron_widget_reload re-read a changed manifest; re-register custom widgets.
  onWidgetsRediscover: (callback: () => void): (() => void) =>
    onIpc('widgets:rediscover', callback),
  // Draft a new widget (from an artifact or a template), then create it with the grants its
  // consent step showed.
  widgetsDraft: (req: WidgetScaffoldRequest) => invokeIpc('widgets:draft', req),
  widgetsCreate: (req: WidgetScaffoldRequest, permissions: string[]) =>
    invokeIpc('widgets:create', req, permissions),
  // Dev-mode-only live widget loader (watched dist/ + Vite HMR).
  widgetsLinkDev: (req: WidgetDevLinkRequest) => invokeIpc('widgets:linkDev', req),
  widgetsUnlinkDev: (id: string) => invokeIpc('widgets:unlinkDev', id),
  widgetsListDevLinks: () => invokeIpc('widgets:listDevLinks'),
  onWidgetsDevReload: (callback: (widgetId: string) => void): (() => void) =>
    onIpc('widgets:devReload', callback),
  // One-click staged widget install (local folder, .zip, or git URL).
  widgetsInstall: (req: WidgetInstallRequest) => invokeIpc('widgets:install', req),
  widgetsPickZip: () => invokeIpc('widgets:pickZip'),
  // Companion backend control, status, and push streams.
  widgetsRestartBackend: (widgetId: string) => invokeIpc('widgets:restartBackend', widgetId),
  widgetsBackendStatus: (widgetId: string) => invokeIpc('widgets:backendStatus', widgetId),
  onWidgetsBackendEvent: (callback: (payload: WidgetBackendEvent) => void): (() => void) =>
    onIpc('widgets:backendEvent', callback),
  onWidgetsBackendStatus: (callback: (payload: WidgetBackendStatusEvent) => void): (() => void) =>
    onIpc('widgets:backendStatus', callback),
  // Companion MCP server status query and push stream.
  widgetsMcpStatus: (widgetId: string) => invokeIpc('widgets:mcpStatus', widgetId),
  onWidgetsMcpStatus: (callback: (payload: WidgetMcpStatusEvent) => void): (() => void) =>
    onIpc('widgets:mcpStatus', callback)
}

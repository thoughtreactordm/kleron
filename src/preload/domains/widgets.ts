import type { WidgetCallRequest } from '../../shared/widgets'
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
  onWidgetsRediscover: (callback: () => void): (() => void) => onIpc('widgets:rediscover', callback)
}

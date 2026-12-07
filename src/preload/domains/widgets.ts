import type { WidgetCallRequest } from '../../shared/widgets'
import { invokeIpc, onIpc } from '../ipc'

export const widgetsApi = {
  // Widget plugin IPC
  widgetsDiscover: () => invokeIpc('widgets:discover'),
  widgetsReload: () => invokeIpc('widgets:reload'),
  widgetsOpenExternal: (url: string) => invokeIpc('widgets:openExternal', url),
  widgetsOpenFolder: (id?: string) => invokeIpc('widgets:openFolder', id),
  // W5 consent: record the grants the user approved, then rescan.
  widgetsApprove: (id: string, permissions: string[]) =>
    invokeIpc('widgets:approve', id, permissions),
  // WS3-3 capability dispatcher — the renderer forwards origin-checked widget
  // calls here; main authorizes (deny-by-default) and executes.
  widgetsCall: (req: WidgetCallRequest) => invokeIpc('widgets:call', req),
  // WS3-21: kleron_widget_reload re-read a changed manifest; re-register custom widgets.
  onWidgetsRediscover: (callback: () => void): (() => void) => onIpc('widgets:rediscover', callback)
}

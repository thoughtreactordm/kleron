import { invokeIpc, onIpc } from '../ipc'
import type { PopoutDispatch } from '@shared/popout'

export const popoutApi = {
  // Popout window IPC (Phase 3)
  popoutCreate: (
    panelId: string,
    bounds?: Partial<{ x: number; y: number; width: number; height: number }>,
    params?: Record<string, unknown>
  ) => invokeIpc('popout:create', panelId, bounds, params),
  popoutClose: (panelId: string) => invokeIpc('popout:close', panelId),
  popoutDockBack: (panelId: string) => invokeIpc('popout:dockBack', panelId),
  popoutGetParams: (panelId: string) => invokeIpc('popout:getParams', panelId),
  popoutList: () => invokeIpc('popout:list'),
  popoutCloseAll: () => invokeIpc('popout:closeAll'),
  onPopoutClosed: (callback: (panelId: string) => void): (() => void) =>
    onIpc('popout:closed', callback),
  onPopoutDockBack: (
    callback: (panelId: string, params?: Record<string, unknown>) => void
  ): (() => void) => onIpc('popout:dockBack', callback),
  popoutDispatch: (payload: PopoutDispatch) => invokeIpc('popout:dispatch', payload),
  onPopoutDispatch: (callback: (payload: PopoutDispatch) => void): (() => void) =>
    onIpc('popout:dispatch', callback)
}

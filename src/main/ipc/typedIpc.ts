import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { createIpcHost } from '@shared/ipc/contract'

/**
 * `ipcMain` is read when a handler registers, not at import: modules across main load this one,
 * including under test `electron` mocks that don't provide `ipcMain`. Every channel registers
 * through these, checked against the typed contract in src/shared/ipc/contract.ts.
 */
export const {
  handleIpc,
  onIpc: onIpcMessage,
  handleSyncIpc
} = createIpcHost<IpcMainInvokeEvent, IpcMainEvent>({
  handle: (channel, listener) => ipcMain.handle(channel, listener),
  on: (channel, listener) => ipcMain.on(channel, listener)
})

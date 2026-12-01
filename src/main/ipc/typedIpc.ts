import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { createIpcHost } from '@shared/ipc/contract'

/**
 * `ipcMain.handle` / `ipcMain.on` checked against the typed contract in
 * src/shared/ipc/contract.ts (WS47-1). Every channel the preload bridge uses
 * registers through these, so a handler's args and result can't drift from
 * what `window.api` sends and expects.
 *
 * `ipcMain` is read when a handler registers, not at import: modules imported
 * all over main (e.g. mainDiagnostics) load this one, including under test
 * `electron` mocks that don't provide `ipcMain`.
 */
export const {
  handleIpc,
  onIpc: onIpcMessage,
  handleSyncIpc
} = createIpcHost<IpcMainInvokeEvent, IpcMainEvent>({
  handle: (channel, listener) => ipcMain.handle(channel, listener),
  on: (channel, listener) => ipcMain.on(channel, listener)
})

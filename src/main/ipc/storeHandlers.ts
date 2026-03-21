import { ipcMain } from 'electron'
import { store } from '../store'

export function registerStoreHandlers(): void {
  ipcMain.handle('store:get', (_event, { key }: { key: string }) => store.get(key))
  ipcMain.handle('store:set', (_event, { key, value }: { key: string; value: unknown }) =>
    store.set(key, value)
  )

  // Synchronous store:set for beforeunload flush — electron-store.set() is sync (writes to disk)
  // so this guarantees data is persisted before the renderer tears down.
  ipcMain.on('store:setSync', (event, { key, value }: { key: string; value: unknown }) => {
    try {
      store.set(key, value)
      event.returnValue = { ok: true }
    } catch (err) {
      event.returnValue = { ok: false, error: String(err) }
    }
  })
}

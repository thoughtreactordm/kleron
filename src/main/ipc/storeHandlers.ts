import { ipcMain } from 'electron'
import { store } from '../store'

export function registerStoreHandlers(): void {
  ipcMain.handle('store:get', (_event, { key }: { key: string }) => store.get(key))
  ipcMain.handle('store:set', (_event, { key, value }: { key: string; value: unknown }) =>
    store.set(key, value)
  )
}

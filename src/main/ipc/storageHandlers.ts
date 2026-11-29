// Storage IPC (WS20-13): storage:usage / chatDetail / run / compact for the Settings Storage tab.
import { ipcMain } from 'electron'
import type { StorageAction } from '../../shared/storage'
import {
  chatDbDetail,
  compactChatDb,
  measureStorage,
  runStorageAction
} from '../services/storage/StorageService'

export function registerStorageHandlers(): void {
  ipcMain.handle('storage:usage', () => measureStorage())
  ipcMain.handle('storage:chatDetail', (_event, hash: string) => chatDbDetail(hash))
  ipcMain.handle('storage:run', (_event, action: StorageAction) => runStorageAction(action))
  ipcMain.handle('storage:compact', (_event, hash: string) => compactChatDb(hash))
}

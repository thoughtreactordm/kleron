// Storage IPC (WS20-13): storage:usage / chatDetail / run / compact for the Settings Storage tab.
import type { StorageAction } from '../../shared/storage'
import {
  chatDbDetail,
  compactChatDb,
  measureStorage,
  runStorageAction
} from '../services/storage/StorageService'
import { handleIpc } from './typedIpc'

export function registerStorageHandlers(): void {
  handleIpc('storage:usage', () => measureStorage())
  handleIpc('storage:chatDetail', (_event, hash: string) => chatDbDetail(hash))
  handleIpc('storage:run', (_event, action: StorageAction) => runStorageAction(action))
  handleIpc('storage:compact', (_event, hash: string) => compactChatDb(hash))
}

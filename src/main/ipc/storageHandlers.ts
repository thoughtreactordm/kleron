// Storage IPC for the Settings Storage tab: storage:usage / chatDetail / run / compact.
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

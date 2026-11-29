// =============================================================================
// Storage (WS20-13) — what Kleron keeps in its userData folder, and the actions
// that reclaim it. Measured on demand by `storage:usage`, never in the background.
// =============================================================================

/** The rows of the Storage tab, in display order. */
export const STORAGE_CATEGORIES = [
  'cache',
  'speech',
  'delegate',
  'chat',
  'backups',
  'logs',
  'config',
  'other'
] as const

export type StorageCategoryId = (typeof STORAGE_CATEGORIES)[number]

export interface StorageCategoryUsage {
  id: StorageCategoryId
  bytes: number
  /**
   * What the row's action would free: all of it for caches, only the orphaned
   * dbs for chat history, rotated files for logs. 0 for rows with no action.
   */
  reclaimableBytes: number
}

/** Who a `chat/<hash>/chat.db` folder belongs to. */
export type ChatDbOwner = 'space' | 'hub' | 'orphan'

export interface ChatDbUsage {
  /** The folder name under `chat/`: `hashProjectPath(pmRoot)`. */
  hash: string
  owner: ChatDbOwner
  /** The space's name, "Hub", or the bare hash for an orphan. */
  name: string
  spaceId: string | null
  /** The space's PM root, when it is known on this machine. */
  pmRoot: string | null
  /** The space is open in this window, so its db is held open. */
  live: boolean
  /** chat.db plus its -wal and -shm files. */
  bytes: number
}

export interface SpeechModelUsage {
  /** e.g. `ggml-small.en.bin` */
  file: string
  bytes: number
}

export interface StorageUsage {
  /** `app.getPath('userData')`, shown so the user can find it. */
  root: string
  categories: StorageCategoryUsage[]
  /** Largest first. */
  chats: ChatDbUsage[]
  speechModels: SpeechModelUsage[]
  /** Sum of every category. */
  total: number
}

/** Stored size of one part type in a chat db. */
export interface ChatPartUsage {
  type: string
  count: number
  bytes: number
}

export interface ChatDbDetail {
  hash: string
  /** Largest first. */
  parts: ChatPartUsage[]
  /** `freelist_count × page_size`: what Compact gives back. */
  reclaimableBytes: number
}

/** Actions on a whole category (Compact is per chat db, on its own channel). */
export type StorageAction =
  | 'clear-cache'
  | 'clean-delegates'
  | 'remove-speech-models'
  | 'delete-backups'
  | 'delete-old-logs'
  | 'delete-orphans'

export type StorageActionResult =
  | {
      ok: true
      freedBytes: number
      /** What was left alone and why, e.g. a delegate that is running. */
      skipped?: string
    }
  | { ok: false; reason: string }

/** `1536` → `1.5 KB`, up to TB (the Insights `formatBytes` stops at MB). */
export function formatDiskSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`
}

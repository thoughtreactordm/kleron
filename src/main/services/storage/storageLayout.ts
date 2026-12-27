// =============================================================================
// Storage layout (WS20-13) — which userData entries belong to which Storage
// row, and how big each is. Electron-free so vitest can drive it: the caller
// passes the userData root, the known spaces and the chat-db hash.
// =============================================================================

import fs from 'fs/promises'
import path from 'path'
import type {
  ChatDbUsage,
  SpeechModelUsage,
  StorageCategoryId,
  StorageCategoryUsage,
  StorageUsage
} from '../../../shared/storage'
import { STORAGE_CATEGORIES } from '../../../shared/storage'

/** Chromium's HTTP, code and GPU caches. `clearCache` and a delete rebuild them. */
export const CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'GPUPersistentCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache'
] as const

/** GPU shader caches: no session API clears them, so they are deleted. */
export const GPU_CACHE_DIRS = CACHE_DIRS.filter((d) => d !== 'Cache' && d !== 'Code Cache')

export const CHAT_DIR = 'chat'
export const SPEECH_MODELS_DIR = path.join('speech', 'whisper-models')
export const CURSOR_DELEGATE_DIR = 'cursor-delegate'
/** Where the Cursor CLI keeps each delegate run's `store.db`; the rest is its config. */
export const CURSOR_CHATS_SUBDIR = 'chats'
export const FAMILIAR_DIR = 'familiar'
export const LOGS_DIR = 'logs'
/** The log the running session writes (`mainDiagnostics.ts`); rotated ones are `diagnostics.N.jsonl`. */
export const CURRENT_LOG = 'diagnostics.jsonl'

/** Kleron's own settings and small app data. */
const CONFIG_ENTRIES = new Set([
  'settings.json',
  'kleron-config.json',
  'open-projects.json',
  'mcp',
  'preview-configs',
  'delegate',
  'delegate-gate',
  'familiar-gate',
  'chat-shell-hook'
])

/** `chat/<hash>/`: `hashProjectPath` is a sha256 prefix of 16 hex chars. */
const CHAT_HASH = /^[0-9a-f]{16}$/

export function isChatHash(name: string): boolean {
  return CHAT_HASH.test(name)
}

/** The Storage row a top-level userData entry counts toward. `familiar/` is split by file. */
export function categoryOfEntry(name: string): StorageCategoryId {
  if ((CACHE_DIRS as readonly string[]).includes(name)) return 'cache'
  if (name === 'speech') return 'speech'
  if (name === CURSOR_DELEGATE_DIR) return 'delegate'
  if (name === CHAT_DIR) return 'chat'
  if (name === LOGS_DIR) return 'logs'
  if (CONFIG_ENTRIES.has(name)) return 'config'
  return 'other'
}

/** A stale backup Kleron left behind (`familiar.db.ws31-90.bak`). */
export function isBackupFile(name: string): boolean {
  return name.endsWith('.bak')
}

/** Log files from earlier sessions: everything in `logs/` but the one being written. */
export function isOldLog(name: string): boolean {
  return name !== CURRENT_LOG
}

/** An unfinished whisper download (`<file>.<rand>.part`): never removed, it is being written. */
export function isPartialDownload(name: string): boolean {
  return name.endsWith('.part')
}

/** Bytes under `p`, following no symlinks. A missing path is 0. */
export async function pathSize(p: string): Promise<number> {
  let stat: Awaited<ReturnType<typeof fs.lstat>>
  try {
    stat = await fs.lstat(p)
  } catch {
    // missing path counts as 0 bytes
    return 0
  }
  if (!stat.isDirectory()) return stat.isFile() ? stat.size : 0
  let names: string[]
  try {
    names = await fs.readdir(p)
  } catch {
    // folder vanished or is unreadable mid-scan: count it as 0 bytes
    return 0
  }
  const sizes = await Promise.all(names.map((n) => pathSize(path.join(p, n))))
  return sizes.reduce((a, b) => a + b, 0)
}

/** A folder's entries, or none when it is missing. */
export async function listDir(p: string): Promise<string[]> {
  try {
    return await fs.readdir(p)
  } catch {
    // documented above: a missing folder has no entries
    return []
  }
}

/** A space as the Storage tab names its chat db. */
export interface KnownSpace {
  id: string
  name: string
  /** Null when its PM root can't be found on this machine (remote, or a missing workspace file). */
  pmRoot: string | null
  live: boolean
}

export interface ChatDbOwnerInfo {
  owner: ChatDbUsage['owner']
  name: string
  spaceId: string | null
  pmRoot: string | null
  live: boolean
}

/**
 * Name each `chat/<hash>` folder by the space whose PM root hashes to it. The
 * hash is one-way, so this hashes every known PM root and looks the folder up.
 * A folder matching no space, the Hub, or a db held open is an orphan.
 */
export function classifyChatDbs(
  hashes: readonly string[],
  spaces: readonly KnownSpace[],
  hubKey: string,
  hash: (projectPath: string) => string,
  /** Hashes of dbs open right now, which are never orphans even without a space. */
  openHashes: ReadonlySet<string> = new Set()
): Map<string, ChatDbOwnerInfo> {
  const bySpace = new Map<string, KnownSpace>()
  for (const s of spaces) {
    if (!s.pmRoot) continue
    const h = hash(s.pmRoot)
    // Two spaces can share a PM root (a project and a workspace on it): the live one names it.
    const prev = bySpace.get(h)
    if (!prev || (!prev.live && s.live)) bySpace.set(h, s)
  }
  const hub = hash(hubKey)
  const out = new Map<string, ChatDbOwnerInfo>()
  for (const h of hashes) {
    const space = bySpace.get(h)
    if (h === hub) {
      out.set(h, { owner: 'hub', name: 'Hub', spaceId: null, pmRoot: null, live: true })
    } else if (space) {
      out.set(h, {
        owner: 'space',
        name: space.name,
        spaceId: space.id,
        pmRoot: space.pmRoot,
        live: space.live
      })
    } else {
      const open = openHashes.has(h)
      out.set(h, {
        owner: open ? 'space' : 'orphan',
        name: open ? `Open project (${h})` : h,
        spaceId: null,
        pmRoot: null,
        live: open
      })
    }
  }
  return out
}

export interface MeasureDeps {
  spaces: readonly KnownSpace[]
  hubKey: string
  hash: (projectPath: string) => string
  openHashes?: ReadonlySet<string>
}

/** Measure every Storage row under `root` in one walk of its top-level entries. */
export async function measureUserData(root: string, deps: MeasureDeps): Promise<StorageUsage> {
  const bytes = Object.fromEntries(STORAGE_CATEGORIES.map((c) => [c, 0])) as Record<
    StorageCategoryId,
    number
  >
  const reclaimable = { ...bytes }

  const entries = await listDir(root)
  await Promise.all(
    entries.map(async (name) => {
      // familiar/ holds squad.db (app data) and stale backups, which have their own row.
      if (name === FAMILIAR_DIR) {
        const dir = path.join(root, name)
        for (const file of await listDir(dir)) {
          const size = await pathSize(path.join(dir, file))
          if (isBackupFile(file)) {
            bytes.backups += size
            reclaimable.backups += size
          } else bytes.config += size
        }
        return
      }
      // Sized before adding: `+= await` would read the total before the await
      // and lose the entries measured in parallel with it.
      const size = await pathSize(path.join(root, name))
      bytes[categoryOfEntry(name)] += size
    })
  )

  // Rows whose action frees only part of them.
  reclaimable.cache = bytes.cache
  reclaimable.speech = bytes.speech
  const logsDir = path.join(root, LOGS_DIR)
  for (const file of await listDir(logsDir)) {
    if (isOldLog(file)) reclaimable.logs += await pathSize(path.join(logsDir, file))
  }
  const cursorDir = path.join(root, CURSOR_DELEGATE_DIR)
  for (const sub of await listDir(cursorDir)) {
    reclaimable.delegate += await pathSize(path.join(cursorDir, sub, CURSOR_CHATS_SUBDIR))
  }

  const chats = await measureChatDbs(path.join(root, CHAT_DIR), deps)
  reclaimable.chat = chats.filter((c) => c.owner === 'orphan').reduce((a, c) => a + c.bytes, 0)

  const modelsDir = path.join(root, SPEECH_MODELS_DIR)
  const speechModels: SpeechModelUsage[] = []
  for (const file of await listDir(modelsDir)) {
    if (isPartialDownload(file)) continue
    speechModels.push({ file, bytes: await pathSize(path.join(modelsDir, file)) })
  }

  const categories: StorageCategoryUsage[] = STORAGE_CATEGORIES.map((id) => ({
    id,
    bytes: bytes[id],
    reclaimableBytes: reclaimable[id]
  }))
  return {
    root,
    categories,
    chats,
    speechModels: speechModels.sort((a, b) => b.bytes - a.bytes),
    total: categories.reduce((a, c) => a + c.bytes, 0)
  }
}

async function measureChatDbs(chatRoot: string, deps: MeasureDeps): Promise<ChatDbUsage[]> {
  const hashes = (await listDir(chatRoot)).filter(isChatHash)
  const owners = classifyChatDbs(hashes, deps.spaces, deps.hubKey, deps.hash, deps.openHashes)
  const rows = await Promise.all(
    hashes.map(async (hash): Promise<ChatDbUsage> => {
      // The whole folder, so a stray file in it still counts.
      const size = await pathSize(path.join(chatRoot, hash))
      return { hash, bytes: size, ...owners.get(hash)! }
    })
  )
  return rows.sort((a, b) => b.bytes - a.bytes)
}

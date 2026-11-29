// =============================================================================
// Storage service (WS20-13) — measure the userData folder and reclaim space.
// =============================================================================
// Sizes come from storageLayout's async walk, run only when the Storage tab
// asks. Every action re-measures what it touched, so the freed size it reports
// is what actually left the disk. Nothing here touches data a live space or a
// running delegate is using.
// =============================================================================

import { app, session } from 'electron'
import fs from 'fs/promises'
import path from 'path'
import type {
  ChatDbDetail,
  ChatPartUsage,
  StorageAction,
  StorageActionResult,
  StorageUsage
} from '../../../shared/storage'
import {
  chatDbDir,
  hashProjectPath,
  openChatDbByHash,
  openChatDbHashes,
  openDetachedChatDb
} from '../ChatDatabase'
import { SCRATCH_PROJECT_KEY, chatDbRouter } from '../chatDbRouting'
import { isSpaceLive, listLiveSpaces } from '../projectState'
import { listSpaceEntries, spacePmRoot } from '../../kleron-tools/spaces'
import { agentSessionService } from '../AgentSessionService'
import { delegateJobService } from '../delegate'
import {
  CACHE_DIRS,
  CHAT_DIR,
  CURSOR_CHATS_SUBDIR,
  CURSOR_DELEGATE_DIR,
  FAMILIAR_DIR,
  GPU_CACHE_DIRS,
  LOGS_DIR,
  SPEECH_MODELS_DIR,
  classifyChatDbs,
  isBackupFile,
  isChatHash,
  isOldLog,
  isPartialDownload,
  listDir,
  measureUserData,
  pathSize,
  type KnownSpace
} from './storageLayout'

function root(): string {
  return app.getPath('userData')
}

/** Every space this machine knows, live ones first, with the PM root its chat db is keyed by. */
function knownSpaces(): KnownSpace[] {
  const entries = listSpaceEntries()
  const known: KnownSpace[] = entries.map((e) => ({
    id: e.id,
    name: e.name,
    pmRoot: spacePmRoot(e),
    live: isSpaceLive(e.id)
  }))
  // A live space removed from the registry while open still owns its db.
  for (const live of listLiveSpaces()) {
    if (live.pmRoot && !entries.some((e) => e.id === live.id)) {
      known.push({ id: live.id, name: path.basename(live.pmRoot), pmRoot: live.pmRoot, live: true })
    }
  }
  return known
}

export function measureStorage(): Promise<StorageUsage> {
  return measureUserData(root(), {
    spaces: knownSpaces(),
    hubKey: SCRATCH_PROJECT_KEY,
    hash: hashProjectPath,
    openHashes: openChatDbHashes()
  })
}

async function sizeOf(paths: string[]): Promise<number> {
  const sizes = await Promise.all(paths.map(pathSize))
  return sizes.reduce((a, b) => a + b, 0)
}

/** Delete `paths`, returning the bytes that left and the names that could not be removed. */
async function removeAll(paths: string[]): Promise<{ freed: number; failed: string[] }> {
  const before = await sizeOf(paths)
  const failed: string[] = []
  for (const p of paths) {
    try {
      await fs.rm(p, { recursive: true, force: true })
    } catch {
      // surfaced: collected in `failed` and shown to the user as "Couldn't remove ..."
      failed.push(path.basename(p))
    }
  }
  return { freed: before - (await sizeOf(paths)), failed }
}

function done(freedBytes: number, failed: string[] = []): StorageActionResult {
  return failed.length > 0
    ? { ok: true, freedBytes, skipped: `Couldn't remove ${failed.join(', ')}.` }
    : { ok: true, freedBytes }
}

/** The chat-db hash each conversation with a running turn writes to. */
function hashesWithRunningTurn(): Set<string> {
  const hashes = new Set<string>()
  for (const id of agentSessionService.conversationsWithActiveTurn()) {
    hashes.add(hashProjectPath(chatDbRouter.homeOf(id) ?? chatDbRouter.visibleKey()))
  }
  return hashes
}

// ── Actions ─────────────────────────────────────────────────────────────────

async function clearCache(): Promise<StorageActionResult> {
  const dirs = CACHE_DIRS.map((d) => path.join(root(), d))
  const before = await sizeOf(dirs)
  // HTTP and V8 code caches go through the session, which owns those files.
  // Preview's dev-server pages use the default session; artifact partitions
  // are in-memory, so they leave nothing on disk.
  await session.defaultSession.clearCache()
  await session.defaultSession.clearCodeCaches({})
  // No API clears the GPU shader caches; Chromium rebuilds them when missing.
  const { failed } = await removeAll(GPU_CACHE_DIRS.map((d) => path.join(root(), d)))
  return done(before - (await sizeOf(dirs)), failed)
}

async function cleanDelegates(): Promise<StorageActionResult> {
  const running = delegateJobService.activeModels().filter((m) => m.startsWith('cursor:'))
  if (running.length > 0) {
    return {
      ok: false,
      reason: `A Cursor delegate is running (${running.join(', ')}). Try again when it finishes.`
    }
  }
  // Each policy dir keeps its cli-config.json (rewritten every run anyway);
  // only the per-run chat stores go.
  const dir = path.join(root(), CURSOR_DELEGATE_DIR)
  const chats = (await listDir(dir)).map((sub) => path.join(dir, sub, CURSOR_CHATS_SUBDIR))
  const { freed, failed } = await removeAll(chats)
  return done(freed, failed)
}

async function removeSpeechModels(): Promise<StorageActionResult> {
  const dir = path.join(root(), SPEECH_MODELS_DIR)
  const files = (await listDir(dir)).filter((f) => !isPartialDownload(f))
  const { freed, failed } = await removeAll(files.map((f) => path.join(dir, f)))
  return done(freed, failed)
}

async function deleteBackups(): Promise<StorageActionResult> {
  const dir = path.join(root(), FAMILIAR_DIR)
  const files = (await listDir(dir)).filter(isBackupFile)
  const { freed, failed } = await removeAll(files.map((f) => path.join(dir, f)))
  return done(freed, failed)
}

async function deleteOldLogs(): Promise<StorageActionResult> {
  const dir = path.join(root(), LOGS_DIR)
  const files = (await listDir(dir)).filter(isOldLog)
  const { freed, failed } = await removeAll(files.map((f) => path.join(dir, f)))
  return done(freed, failed)
}

async function deleteOrphans(): Promise<StorageActionResult> {
  const chatRoot = path.join(root(), CHAT_DIR)
  const hashes = (await listDir(chatRoot)).filter(isChatHash)
  // Classified now, not from the tab's last measure: a space opened since then keeps its db.
  const owners = classifyChatDbs(
    hashes,
    knownSpaces(),
    SCRATCH_PROJECT_KEY,
    hashProjectPath,
    openChatDbHashes()
  )
  const orphans = hashes.filter((h) => owners.get(h)?.owner === 'orphan')
  const { freed, failed } = await removeAll(orphans.map((h) => path.join(chatRoot, h)))
  return done(freed, failed)
}

const ACTIONS: Record<StorageAction, () => Promise<StorageActionResult>> = {
  'clear-cache': clearCache,
  'clean-delegates': cleanDelegates,
  'remove-speech-models': removeSpeechModels,
  'delete-backups': deleteBackups,
  'delete-old-logs': deleteOldLogs,
  'delete-orphans': deleteOrphans
}

export async function runStorageAction(action: StorageAction): Promise<StorageActionResult> {
  const run = ACTIONS[action]
  if (!run) return { ok: false, reason: `Unknown storage action "${action}".` }
  try {
    return await run()
  } catch (err) {
    // surfaced: returned as ok:false with the reason for the Storage tab to show
    return { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
}

// ── One chat db ─────────────────────────────────────────────────────────────

/** Run `job` on the held connection, or on a one-off one that is closed after. */
function withChatDb<T>(
  hash: string,
  readonly: boolean,
  job: (db: ReturnType<typeof openDetachedChatDb>) => T
): T {
  const held = openChatDbByHash(hash)
  if (held) return job(held)
  const db = openDetachedChatDb(hash, readonly)
  try {
    return job(db)
  } finally {
    db.close()
  }
}

/** Part sizes by type and the free pages Compact would return. */
export function chatDbDetail(hash: string): ChatDbDetail {
  if (!isChatHash(hash)) throw new Error(`"${hash}" is not a chat history folder.`)
  return withChatDb(hash, true, (db) => {
    const parts = db
      .prepare(
        `SELECT type, COUNT(*) AS count, COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) AS bytes
         FROM message_parts GROUP BY type ORDER BY bytes DESC`
      )
      .all() as ChatPartUsage[]
    const freePages = db.pragma('freelist_count', { simple: true }) as number
    const pageSize = db.pragma('page_size', { simple: true }) as number
    return { hash, parts, reclaimableBytes: freePages * pageSize }
  })
}

/** VACUUM one chat db, refusing while a turn is writing to it. */
export async function compactChatDb(hash: string): Promise<StorageActionResult> {
  if (!isChatHash(hash)) return { ok: false, reason: `"${hash}" is not a chat history folder.` }
  if (hashesWithRunningTurn().has(hash)) {
    return {
      ok: false,
      reason: 'A chat in this space has a turn running. Compact it once the turn finishes.'
    }
  }
  const dir = chatDbDir(hash)
  const before = await pathSize(dir)
  try {
    withChatDb(hash, false, (db) => {
      db.exec('VACUUM')
      // VACUUM writes the rebuilt db through the WAL; fold it back so the space shows up as freed.
      db.pragma('wal_checkpoint(TRUNCATE)')
    })
  } catch (err) {
    // surfaced: returned as ok:false with the reason for the Storage tab to show
    return {
      ok: false,
      reason: `SQLite couldn't compact it: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  const freed = Math.max(0, before - (await pathSize(dir)))
  return { ok: true, freedBytes: freed }
}

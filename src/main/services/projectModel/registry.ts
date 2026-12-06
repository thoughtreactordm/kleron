// =============================================================================
// Project models — one ProjectModelService per live space's PM root (WS3-15)
// =============================================================================
// pmWatchers.ts starts and stops a root's model alongside its kanban and wiki
// watchers, so a hidden space keeps its model live (spec-hub H2). This module
// wires each service to the app: better-sqlite3 for SQLite sources, the
// fs:changed broadcast tap for file changes, the project's gitignore, and the
// `model:changed` broadcast tagged with the spaces whose PM root it is.
// A service does no I/O until its first request.
// =============================================================================

import fs from 'fs'
import Database from 'better-sqlite3'
import type { ModelChangedEvent } from '../../../shared/projectModel'
import type { SpaceId } from '../../../shared/spaces'
import { createProjectIgnore } from '../../util/projectIgnore'
import {
  getPmRoot,
  getSpacePmRoot,
  getVisibleSpaceId,
  spaceIdForPmRoot,
  spacesWithPmRoot
} from '../projectState'
import { broadcast, onBroadcast } from '../windowBroadcast'
import { ProjectModelService } from './ProjectModelService'
import type { SqliteConnection } from './sqliteSource'

const services = new Map<string, ProjectModelService>()

/** Read-only, fails on a missing file, gives up on a write lock after 50 ms (§7.4). */
function openSqlite(absPath: string): SqliteConnection {
  return new Database(absPath, { readonly: true, fileMustExist: true, timeout: 50 })
}

function watchDir(absDir: string, recursive: boolean, onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let watcher: fs.FSWatcher
  try {
    watcher = fs.watch(absDir, { recursive, persistent: false }, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(onChange, 150)
    })
  } catch (err) {
    console.warn('[projectModel] could not watch a gitignored source', { dir: absDir, err })
    return () => {}
  }
  watcher.on('error', (err) =>
    console.warn('[projectModel] source watcher failed', { dir: absDir, err })
  )
  return () => {
    if (timer) clearTimeout(timer)
    watcher.close()
  }
}

function createService(root: string): ProjectModelService {
  const ignore = createProjectIgnore(root)
  return new ProjectModelService(root, {
    openSqlite,
    isIgnored: (abs) => ignore.ignores(abs),
    watchDir,
    emit: (event) => {
      const payload: ModelChangedEvent = { ...event, ...spacesWithPmRoot(root) }
      broadcast('model:changed', payload)
    },
    warn: (msg, data) => console.warn(`[projectModel] ${msg}`, { root, ...data })
  })
}

/** Start serving `root`'s model (called from pmWatchers when the root goes live). */
export function startProjectModel(root: string): void {
  if (!services.has(root)) services.set(root, createService(root))
}

/** The root's last space closed: stop polling and watching, close SQLite. */
export function stopProjectModel(root: string): void {
  services.get(root)?.dispose()
  services.delete(root)
}

/**
 * The model service for `spaceId`, or the visible space's when omitted, and
 * the space id records are stamped with.
 */
export function projectModelFor(spaceId?: SpaceId | null): {
  service: ProjectModelService
  spaceId: SpaceId
  root: string
} {
  const id = spaceId || getVisibleSpaceId()
  const root = spaceId ? getSpacePmRoot(spaceId) : getPmRoot()
  const service = root ? services.get(root) : undefined
  if (!id || !service) {
    throw new Error('No open space has a project model here. Open the project first.')
  }
  return { service, spaceId: id, root: service.root }
}

/**
 * The model service serving the PM root `root`, for the agent model tools
 * (WS3-17), which resolve a root rather than a space id. Null when no live
 * space has that PM root: a model is served only while its space is open.
 */
export function projectModelForRoot(
  root: string
): { service: ProjectModelService; spaceId: SpaceId } | null {
  const service = services.get(root)
  const spaceId = spaceIdForPmRoot(root)
  return service && spaceId ? { service, spaceId } : null
}

let stopTap: (() => void) | null = null

/**
 * Feed FileWatcherService's `fs:changed` batches to the model of the root
 * they came from (§7.5). Installed once at startup.
 */
export function installProjectModelFsTap(): void {
  stopTap ??= onBroadcast((channel, args) => {
    if (channel !== 'fs:changed') return
    const payload = args[0] as { dirs?: string[]; root?: string } | undefined
    const service = payload?.root ? services.get(payload.root) : undefined
    if (!service || !payload?.dirs?.length) return
    service.handleFsChanged(payload.dirs).catch((err) => {
      console.warn('[projectModel] change mapping failed', { root: payload.root, err })
    })
  })
}

// =============================================================================
// Project models — one ProjectModelService per live space's PM root
// =============================================================================
// pmWatchers.ts starts and stops a root's model alongside its kanban and wiki
// watchers, so a hidden space keeps serving its widgets (spec-hub H2). This
// module wires each service to the board and wiki behind the built-in types,
// feeds it their kanban:changed and wiki:changed broadcasts, and sends its
// `model:changed` batches tagged with the spaces whose PM root it is.
// A service does no I/O until its first request.
// =============================================================================

import { canonicalLocalPath } from '@shared/platform'
import { KANBAN_CHANGED_CHANNEL } from '../../../shared/kanban'
import type { BuiltinModelSource, ModelChangedEvent } from '../../../shared/projectModel'
import type { SpaceId, SpaceTag } from '../../../shared/spaces'
import { WIKI_CHANGED_CHANNEL } from '../../../shared/wiki'
import { kanbanServiceFor } from '../KanbanService'
import { WikiService } from '../WikiService'
import { getPmRoot, getSpacePmRoot, getVisibleSpaceId, spacesWithPmRoot } from '../projectState'
import { broadcast, onBroadcast } from '../windowBroadcast'
import { ProjectModelService } from './ProjectModelService'

const services = new Map<string, ProjectModelService>()

function createService(root: string): ProjectModelService {
  const kanban = kanbanServiceFor(root)
  const wiki = new WikiService(() => root)
  return new ProjectModelService(root, {
    builtins: { cards: () => kanban.listCards(), docs: () => wiki.list() },
    emit: (event) => {
      const payload: ModelChangedEvent = { ...event, ...spacesWithPmRoot(root) }
      broadcast('model:changed', payload)
    }
  })
}

/** Start serving `root`'s model (called from pmWatchers when the root goes live). */
export function startProjectModel(root: string): void {
  const key = canonicalLocalPath(root)
  if (!services.has(key)) services.set(key, createService(root))
}

/** The root's last space closed: drop its cache. */
export function stopProjectModel(root: string): void {
  const key = canonicalLocalPath(root)
  services.get(key)?.dispose()
  services.delete(key)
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
  const service = root ? services.get(canonicalLocalPath(root)) : undefined
  if (!id || !service) {
    throw new Error('No open space has a project model here. Open the project first.')
  }
  return { service, spaceId: id, root: service.root }
}

let stopTap: (() => void) | null = null

const BUILTIN_CHANNELS: Record<string, BuiltinModelSource> = {
  [KANBAN_CHANGED_CHANNEL]: 'kanban',
  [WIKI_CHANGED_CHANNEL]: 'wiki'
}

/**
 * Feed the board's and wiki's changes, tagged with their spaces, to those
 * roots' models. Installed once at startup.
 */
export function installProjectModelTap(): void {
  stopTap ??= onBroadcast((channel, args) => {
    const of = BUILTIN_CHANNELS[channel]
    if (!of) return
    const tag = args[0] as SpaceTag | undefined
    const roots = new Set((tag?.spaceIds ?? []).map(getSpacePmRoot))
    for (const root of roots) {
      const service = root ? services.get(canonicalLocalPath(root)) : undefined
      service?.handleBuiltinChanged(of).catch((err) => {
        console.warn('[projectModel] built-in type refresh failed', { root, of, err })
      })
    }
  })
}

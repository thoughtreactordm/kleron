// =============================================================================
// WorkstreamLifecycleService — coordinated Retire (.arch/ cascade) & guarded Delete
// =============================================================================
// Composes WorkstreamService, KanbanService, WikiService, tracker snapshots,
// and UI collapse state without introducing module cycles between those services.
// Electron-free so it is fully unit-testable in node against temp directories.
// =============================================================================

import {
  DONE_STATUS,
  type WorkstreamDeleteOptions,
  type WorkstreamRetireOptions,
  type WorkstreamRetireResult
} from '../../shared/kanban'
import type { KanbanService } from './KanbanService'
import type { WikiService } from './WikiService'
import type { WorkstreamService } from './WorkstreamService'

export interface WorkstreamLifecycleDeps {
  workstreams: WorkstreamService
  kanban: KanbanService
  wiki: WikiService
  /** Delete any persisted SQLite ticket snapshot for `tag`. */
  deleteTrackerSnapshot?: (tag: string) => void
  /** Remove `tag` from `workstreams.streamsCollapsed`. */
  pruneCollapsedStream?: (tag: string) => void
}

export class WorkstreamLifecycleService {
  constructor(private readonly deps: WorkstreamLifecycleDeps) {}

  /**
   * Retire a workstream:
   *  - Archives all `done` cards into `.kleron/board/.arch/`.
   *  - Requires an explicit strategy (`reassign` | `unassign` | `archive`) when
   *    open (non-`done`) cards still belong to the stream.
   *  - Optionally archives an unshared linked `spec` wiki doc into `.kleron/wiki/.arch/`.
   *  - Removes the stream from active `workstreams[]` while preserving the
   *    monotonic `nextOrdinal` high-water mark so its tag is never reused.
   *  - Scrubs `tag` from remaining workstreams' `dependsOn[]` and remaining cards'
   *    `workstreamDependsOn[]`, deletes its tracker snapshot, and prunes it from
   *    `workstreams.streamsCollapsed`.
   */
  async retireWorkstream(
    tag: string,
    options?: WorkstreamRetireOptions
  ): Promise<WorkstreamRetireResult> {
    const ws = this.deps.workstreams.getWorkstream(tag)
    if (!ws) throw new Error(`No workstream found with tag "${tag}".`)

    const allCards = await this.deps.kanban.listCards()
    const attached = allCards.filter((c) => c.workstream === tag)
    const doneCards = attached.filter((c) => c.status === DONE_STATUS)
    const openCards = attached.filter((c) => c.status !== DONE_STATUS)

    const strategy = options?.openCards
    let reassignTarget: string | undefined

    // Validate before any on-disk mutation so invalid options leave state untouched.
    if (openCards.length > 0) {
      if (strategy !== 'reassign' && strategy !== 'unassign' && strategy !== 'archive') {
        throw new Error(
          `Cannot retire workstream "${tag}" while ${openCards.length} open ${openCards.length === 1 ? 'card remains' : 'cards remain'}. Choose how to handle open cards: reassign, unassign, or archive.`
        )
      }
      if (strategy === 'reassign') {
        reassignTarget = this.requireReassignTarget(tag, options?.reassignTo, 'retiring')
      }
    }

    const archivedIds = new Set<string>()
    let archivedDoneCards = 0
    for (const card of doneCards) {
      if (await this.deps.kanban.deleteCard(card.taskId, { archive: true })) {
        archivedDoneCards += 1
        archivedIds.add(card.taskId)
      }
    }

    let handledOpenCards = 0
    if (openCards.length > 0 && strategy) {
      for (const card of openCards) {
        if (strategy === 'reassign' && reassignTarget) {
          await this.deps.kanban.updateCard(card.taskId, { workstream: reassignTarget })
          handledOpenCards += 1
        } else if (strategy === 'unassign') {
          await this.deps.kanban.updateCard(card.taskId, { workstream: '' })
          handledOpenCards += 1
        } else if (strategy === 'archive') {
          if (await this.deps.kanban.deleteCard(card.taskId, { archive: true })) {
            archivedIds.add(card.taskId)
            handledOpenCards += 1
          }
        }
      }
    }

    let scrubbedCards = 0
    for (const card of allCards) {
      if (archivedIds.has(card.taskId)) continue
      if (!card.workstreamDependsOn?.includes(tag)) continue
      const nextDeps = card.workstreamDependsOn.filter((d) => d !== tag)
      await this.deps.kanban.updateCard(card.taskId, { workstreamDependsOn: nextDeps })
      scrubbedCards += 1
    }

    let specArchived = false
    let specSkippedReason: WorkstreamRetireResult['specSkippedReason']
    if (options?.archiveSpec) {
      if (!ws.spec) {
        specSkippedReason = 'none'
      } else {
        const sharedByOther = this.deps.workstreams
          .listWorkstreams()
          .some((other) => other.tag !== tag && other.spec === ws.spec)
        if (sharedByOther) {
          specSkippedReason = 'shared'
        } else {
          specArchived = await this.deps.wiki.delete(ws.spec, { archive: true })
          if (!specArchived) specSkippedReason = 'missing'
        }
      }
    }

    const { scrubbedWorkstreams } = this.deps.workstreams.removeWorkstream(tag)
    this.cleanupSideState(tag)

    return {
      tag,
      archivedDoneCards,
      handledOpenCards,
      ...(openCards.length > 0 && strategy ? { openCardsStrategy: strategy } : {}),
      ...(reassignTarget ? { reassignedTo: reassignTarget } : {}),
      specArchived,
      ...(specSkippedReason ? { specSkippedReason } : {}),
      scrubbedWorkstreams,
      scrubbedCards
    }
  }

  /**
   * Guarded hard delete for empty or abandoned workstreams:
   *  - Streams with 0 cards delete cleanly, scrubbing `dependsOn`,
   *    `workstreamDependsOn`, tracker snapshots, and `streamsCollapsed`, while
   *    preserving the monotonic high-water mark so `tag` isn't recycled.
   *  - Streams with cards refuse silent orphaning unless `options.cards` specifies
   *    how to handle attached cards (`unassign`, `reassign`, `archive`, or `delete`).
   */
  async deleteWorkstream(tag: string, options?: WorkstreamDeleteOptions): Promise<boolean> {
    if (!this.deps.workstreams.hasWorkstream(tag)) return false

    const allCards = await this.deps.kanban.listCards()
    const attached = allCards.filter((c) => c.workstream === tag)
    const strategy = options?.cards
    let reassignTarget: string | undefined

    if (attached.length > 0) {
      if (
        strategy !== 'unassign' &&
        strategy !== 'reassign' &&
        strategy !== 'archive' &&
        strategy !== 'delete'
      ) {
        throw new Error(
          `Cannot delete workstream "${tag}" while ${attached.length} ${attached.length === 1 ? 'card is' : 'cards are'} still assigned to it. Specify how to handle attached cards: unassign, reassign, archive, or delete.`
        )
      }
      if (strategy === 'reassign') {
        reassignTarget = this.requireReassignTarget(tag, options?.reassignTo, 'deleting')
      }
    }

    const removedIds = new Set<string>()
    if (attached.length > 0 && strategy) {
      for (const card of attached) {
        if (strategy === 'reassign' && reassignTarget) {
          await this.deps.kanban.updateCard(card.taskId, { workstream: reassignTarget })
        } else if (strategy === 'unassign') {
          await this.deps.kanban.updateCard(card.taskId, { workstream: '' })
        } else if (strategy === 'archive') {
          if (await this.deps.kanban.deleteCard(card.taskId, { archive: true })) {
            removedIds.add(card.taskId)
          }
        } else if (strategy === 'delete') {
          if (await this.deps.kanban.deleteCard(card.taskId, { archive: false })) {
            removedIds.add(card.taskId)
          }
        }
      }
    }

    for (const card of allCards) {
      if (removedIds.has(card.taskId)) continue
      if (!card.workstreamDependsOn?.includes(tag)) continue
      const nextDeps = card.workstreamDependsOn.filter((d) => d !== tag)
      await this.deps.kanban.updateCard(card.taskId, { workstreamDependsOn: nextDeps })
    }

    const { removed } = this.deps.workstreams.removeWorkstream(tag)
    if (!removed) return false

    this.cleanupSideState(tag)
    return true
  }

  private requireReassignTarget(
    sourceTag: string,
    rawTarget: string | undefined,
    verb: 'retiring' | 'deleting'
  ): string {
    const target = rawTarget?.trim()
    if (!target) {
      throw new Error('A target workstream tag is required when reassigning cards.')
    }
    if (target === sourceTag) {
      throw new Error(`Cannot reassign cards to the workstream you are ${verb} ("${sourceTag}").`)
    }
    if (!this.deps.workstreams.hasWorkstream(target)) {
      throw new Error(`Target workstream "${target}" does not exist.`)
    }
    return target
  }

  private cleanupSideState(tag: string): void {
    try {
      this.deps.deleteTrackerSnapshot?.(tag)
    } catch (err) {
      console.warn('[workstream:cleanup] could not delete tracker snapshot', { tag }, err)
    }
    try {
      this.deps.pruneCollapsedStream?.(tag)
    } catch (err) {
      console.warn('[workstream:cleanup] could not prune collapsed stream state', { tag }, err)
    }
  }
}

import { computed, effectScope, shallowRef, type ComputedRef } from 'vue'
import type { ArtifactMeta } from '@shared/artifacts'
import type { KanbanCard } from '@shared/kanban'
import { swallowTransient } from '@shared/errorStrategy'
import { useKanbanStore } from '@renderer/stores/kanban'
import type { ObjectRefIndex } from '@renderer/utils/markdownObjectRef'

/** Artifacts by id; the renderer has no artifact store, so Familiar keeps this list. */
const artifacts = shallowRef<ReadonlyMap<string, ArtifactMeta>>(new Map())
let artifactsAt = 0
/** A run can make an artifact and name it a moment later, so the list goes stale quickly. */
const ARTIFACTS_FRESH_MS = 15_000
let boardRequested = false
let shared: {
  index: ComputedRef<ObjectRefIndex>
  cards: ComputedRef<Map<string, KanbanCard>>
} | null = null

/** Refetch the artifact list unless it is fresh. A failure keeps the last list (transient). */
function refreshArtifacts(): void {
  if (Date.now() - artifactsAt < ARTIFACTS_FRESH_MS) return
  artifactsAt = Date.now()
  window.api
    .artifactsList()
    .then((list) => (artifacts.value = new Map(list.map((a) => [a.id, a]))))
    .catch(swallowTransient(undefined, 'familiar object refs: artifacts'))
}

export interface UseObjectRefs {
  /** What the chips may name: the board's tags and cards, and the project's artifacts. */
  index: ComputedRef<ObjectRefIndex>
  /** The board card a static id or task id names. */
  cardFor: (id: string) => KanbanCard | undefined
  artifactFor: (id: string) => ArtifactMeta | undefined
}

/**
 * The known objects Familiar's text may reference (spec-familiar-sidekick
 * §4.7), shared by every FamiliarMarkdown so the index and its pattern are
 * built once per change, not once per message.
 */
export function useObjectRefs(): UseObjectRefs {
  const kanban = useKanbanStore()
  refreshArtifacts()
  // The feed can be open without the board: load it once so static ids resolve.
  if (!boardRequested && kanban.workstreams.length === 0) {
    boardRequested = true
    kanban.init().catch(swallowTransient(undefined, 'familiar object refs: board'))
  }

  // Built once in a detached scope, so it outlives whichever message mounted first.
  shared ??= effectScope(true).run(() => {
    const cards = computed(() => {
      const byId = new Map<string, KanbanCard>()
      for (const card of kanban.allCards) {
        byId.set(card.taskId, card)
        if (card.workstreamId) byId.set(card.workstreamId, card)
      }
      return byId
    })
    const index = computed<ObjectRefIndex>(() => ({
      tags: kanban.workstreams.map((w) => w.tag),
      cards: new Map([...cards.value].map(([id, c]) => [id, { taskId: c.taskId, title: c.title }])),
      artifacts: new Map([...artifacts.value.values()].map((a) => [a.id, a.title]))
    }))
    return { index, cards }
  })!
  const { index, cards } = shared

  return {
    index,
    cardFor: (id) => cards.value.get(id),
    artifactFor: (id) => artifacts.value.get(id)
  }
}

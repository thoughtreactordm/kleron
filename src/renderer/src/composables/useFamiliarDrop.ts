import { ref, type Ref } from 'vue'
import { KANBAN_CARD_MIME, type KanbanCardDragPayload } from '@shared/kanban'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'
import { notifyError } from '@renderer/utils/notifyError'

export interface FamiliarDrop {
  /** A kanban card is being dragged over the target. */
  over: Ref<boolean>
  onDragenter: (e: DragEvent) => void
  onDragover: (e: DragEvent) => void
  onDragleave: () => void
  onDrop: (e: DragEvent) => Promise<void>
}

/**
 * Drop a kanban card on a Familiar to hand it over (spec-familiar-squad R9):
 * its strip tile, or its row in the Hub's Squad box. Bind the handlers on the
 * target and light it up while `over`.
 */
export function useFamiliarDrop(familiar: () => SquadRosterEntry): FamiliarDrop {
  const squadBoard = useSquadBoardStore()
  const over = ref(false)
  let depth = 0
  const carries = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)

  function onDragenter(e: DragEvent): void {
    if (!carries(e)) return
    e.preventDefault()
    depth++
    over.value = true
  }

  function onDragover(e: DragEvent): void {
    if (!carries(e)) return
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'move'
  }

  function onDragleave(): void {
    depth = Math.max(0, depth - 1)
    if (!depth) over.value = false
  }

  async function onDrop(e: DragEvent): Promise<void> {
    depth = 0
    over.value = false
    const raw = e.dataTransfer?.getData(KANBAN_CARD_MIME)
    if (!raw) return
    e.preventDefault()
    const { id, name } = familiar()
    try {
      const payload = JSON.parse(raw) as KanbanCardDragPayload
      await squadBoard.assign(payload.taskIds ?? [payload.taskId], id)
    } catch (error) {
      notifyError({
        title: `Couldn't hand that card to ${name}`,
        error,
        description: 'Try the drop again, or move the card to Agent To Do to have it routed.'
      })
    }
  }

  return { over, onDragenter, onDragover, onDragleave, onDrop }
}

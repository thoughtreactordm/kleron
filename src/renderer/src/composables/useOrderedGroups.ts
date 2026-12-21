// Drag-and-drop plus a `⋯` row menu for ordered id lists split into groups (RS8, RS16).
// Native HTML5 drag and drop, as the Hub spaces column and the terminal and code tabs do.
// The row menu (Move up, Move down, Move to <group>, Remove) is the keyboard path.
// A list with one group works the same; "Move to" is then left out.

import { ref, type Ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { moveInGroups, removeFromGroups, type OrderedGroups } from '@renderer/utils/orderedGroups'

const DRAG_MIME = 'application/x-kleron-ordered-item'

export interface OrderedGroupsOptions<G extends string> {
  /** The current lists, group order as shown. */
  groups: () => OrderedGroups<G>
  /** Saves the next lists. */
  save: (next: Record<G, string[]>) => void
  /** The group name in "Move to" items. */
  groupLabel: (group: G) => string
  /** Whether `group` may hold `id` (e.g. the local tier only takes Ollama models). */
  accepts?: (id: string, group: G) => boolean
  /** The "Move to" submenu label. */
  moveToLabel?: string
}

export interface OrderedGroupsControls<G extends string> {
  /** The id being dragged. */
  dragging: Ref<string | null>
  /** The group under the pointer, while dragging. */
  dropGroup: Ref<G | null>
  /** The row the item would land before; null appends to `dropGroup`. */
  dropIndex: Ref<number | null>
  onDragStart: (e: DragEvent, id: string) => void
  onGroupOver: (e: DragEvent, group: G) => void
  onRowOver: (e: DragEvent, group: G, index: number) => void
  onDrop: (e: DragEvent) => void
  endDrag: () => void
  moveTo: (id: string, group: G, index: number | null) => void
  remove: (id: string) => void
  rowMenu: (group: G, index: number) => DropdownMenuItem[][]
}

export function useOrderedGroups<G extends string>(
  opts: OrderedGroupsOptions<G>
): OrderedGroupsControls<G> {
  const dragging = ref<string | null>(null)
  const dropGroup = ref<G | null>(null) as Ref<G | null>
  const dropIndex = ref<number | null>(null)

  const accepts = (id: string, group: G): boolean => opts.accepts?.(id, group) ?? true

  function moveTo(id: string, group: G, index: number | null): void {
    if (!accepts(id, group)) return
    opts.save(moveInGroups(opts.groups(), id, group, index))
  }

  function remove(id: string): void {
    opts.save(removeFromGroups(opts.groups(), id))
  }

  function onDragStart(e: DragEvent, id: string): void {
    dragging.value = id
    e.dataTransfer?.setData(DRAG_MIME, id)
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  }

  /** Accepts the drop only for our own drag into a group that takes the item. */
  function over(e: DragEvent, group: G, index: number | null): void {
    const id = dragging.value
    if (!id || !accepts(id, group)) {
      dropGroup.value = null
      return
    }
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    dropGroup.value = group
    dropIndex.value = index
  }

  const onGroupOver = (e: DragEvent, group: G): void => over(e, group, null)
  const onRowOver = (e: DragEvent, group: G, index: number): void => {
    e.stopPropagation()
    over(e, group, index)
  }

  function onDrop(e: DragEvent): void {
    e.preventDefault()
    e.stopPropagation()
    const id = dragging.value
    const group = dropGroup.value
    const index = dropIndex.value
    endDrag()
    if (id && group) moveTo(id, group, index)
  }

  function endDrag(): void {
    dragging.value = null
    dropGroup.value = null
    dropIndex.value = null
  }

  function rowMenu(group: G, index: number): DropdownMenuItem[][] {
    const groups = opts.groups()
    const list = groups[group]
    const id = list[index]
    const others = (Object.keys(groups) as G[]).filter((g) => g !== group)
    const moves: DropdownMenuItem[] = [
      {
        label: 'Move up',
        icon: 'i-tabler-arrow-up',
        disabled: index === 0,
        onSelect: () => moveTo(id, group, index - 1)
      },
      {
        label: 'Move down',
        icon: 'i-tabler-arrow-down',
        disabled: index === list.length - 1,
        // Before the item two down, read against the list before the move.
        onSelect: () => moveTo(id, group, index + 2)
      }
    ]
    if (others.length) {
      moves.push({
        label: opts.moveToLabel ?? 'Move to',
        icon: 'i-tabler-arrows-left-right',
        children: others.map((g) => ({
          label: opts.groupLabel(g),
          disabled: !accepts(id, g),
          onSelect: () => moveTo(id, g, null)
        }))
      })
    }
    return [
      moves,
      [{ label: 'Remove', icon: 'i-tabler-x', color: 'error', onSelect: () => remove(id) }]
    ]
  }

  return {
    dragging,
    dropGroup,
    dropIndex,
    onDragStart,
    onGroupOver,
    onRowOver,
    onDrop,
    endDrag,
    moveTo,
    remove,
    rowMenu
  }
}

import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import type { KanbanCard } from '@shared/kanban'
import { getRecents, pushRecent } from './recents'
import type { AsyncPaletteMode, PaletteContext, PaletteGroup, PaletteItem } from './types'

function titleCase(s: string): string {
  return s
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** `#` — kanban cards, or a command's "pick a card…" request. */
export function useKanbanMode(ctx: PaletteContext): AsyncPaletteMode {
  const kanbanStore = useKanbanStore()
  const layoutStore = useLayoutStore()
  const paletteStore = useCommandPaletteStore()
  const kanbanSidePanel = useKanbanSidePanel()

  function open(taskId: string): void {
    pushRecent(ctx.projectPath(), 'kanban', taskId)
    // A "pick a card…" command takes the card instead (closing clears the pick).
    const pick = paletteStore.cardPick
    const card = pick ? kanbanStore.cardByTaskId(taskId) : undefined
    ctx.close()
    if (pick) {
      if (card) pick.onPick(card)
      return
    }
    if (ctx.isPopout) {
      ctx.dispatchToMain({ kind: 'kanban', taskId })
      return
    }
    layoutStore.ensurePanel('kanban')
    kanbanSidePanel.openCard(taskId)
  }

  /** e.g. `WS16-3 · In Progress` — workstream id + the card's column title. */
  function suffix(c: KanbanCard): string {
    const parts: string[] = []
    if (c.workstreamId) parts.push(c.workstreamId)
    const column = kanbanStore.columns.find((col) => col.id === c.status)
    parts.push(column?.title ?? titleCase(c.status))
    return parts.join(' · ')
  }

  function item(c: KanbanCard): PaletteItem {
    return {
      id: c.taskId,
      label: c.title,
      suffix: suffix(c),
      icon: 'i-lucide-square-kanban',
      onSelect: () => open(c.taskId)
    }
  }

  async function search(query: string): Promise<PaletteGroup[]> {
    // The board store only populates when the Kanban panel mounts; load it once
    // here so card search works even if the board was never opened this session.
    if (!kanbanStore.snapshot) {
      try {
        await kanbanStore.load()
      } catch {
        // board unreadable — fall through with whatever is loaded
      }
    }
    const pickFilter = paletteStore.cardPick?.filter
    const cards = pickFilter ? kanbanStore.allCards.filter(pickFilter) : kanbanStore.allCards
    if (!query) {
      const cardMap = new Map(cards.map((c) => [c.taskId, c]))
      const validRecents = getRecents(ctx.projectPath(), 'kanban')
        .map((id) => cardMap.get(id))
        .filter((c): c is KanbanCard => c != null)
      if (validRecents.length) {
        return [
          {
            id: 'recent-kanban',
            label: 'Recent',
            ignoreFilter: true,
            items: validRecents.map(item)
          }
        ]
      }
      const topCards = cards.slice(0, 20)
      if (!topCards.length) return []
      return [{ id: 'kanban-all', label: 'Cards', ignoreFilter: true, items: topCards.map(item) }]
    }
    const scored = cards
      .map((c) => ({
        card: c,
        score: fuzzyScore(query, [c.title, c.workstreamId ?? '', c.body ?? ''].join(' '))
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
    if (!scored.length) return []
    return [
      {
        id: 'kanban-results',
        label: 'Cards',
        ignoreFilter: true,
        items: scored.map(({ card }) => item(card))
      }
    ]
  }

  return { search }
}

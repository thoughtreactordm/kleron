import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

import type { ContextCard } from '@shared/contextCards'

const LABEL_MAP: Record<string, string> = {
  file: 'file',
  'code-selection': 'file',
  'terminal-output': 'terminal',
  'timeline-event': 'timeline',
  'element-selection': 'element',
  insight: 'insight',
  'git-diff': 'git diff',
  'kanban-card': 'card',
  'widget-output': 'widget'
}

function formatCard(card: ContextCard): string {
  const label = LABEL_MAP[card.type] ?? card.type
  const header = `--- ${label}: ${card.title} ---`
  const body =
    card.preview ?? (typeof card.content === 'string' ? card.content : JSON.stringify(card.content))
  return `${header}\n${body}`
}

export const useContextCardsStore = defineStore('contextCards', () => {
  const cards = ref<ContextCard[]>([])

  const pinnedCards = computed(() => cards.value.filter((c) => c.pinned))

  const cardCount = computed(() => pinnedCards.value.length)

  function add(card: ContextCard): void {
    if (cards.value.some((c) => c.id === card.id)) return
    cards.value.push({ ...card, pinned: true })
  }

  function remove(id: string): void {
    const idx = cards.value.findIndex((c) => c.id === id)
    if (idx !== -1) cards.value.splice(idx, 1)
  }

  function reorder(ids: string[]): void {
    const map = new Map(cards.value.map((c) => [c.id, c]))
    const reordered = ids.flatMap((id) => (map.has(id) ? [map.get(id)!] : []))
    // Append any cards not mentioned in ids at the end (defensive).
    const mentioned = new Set(ids)
    const rest = cards.value.filter((c) => !mentioned.has(c.id))
    cards.value = [...reordered, ...rest]
  }

  function clearAll(): void {
    cards.value = []
  }

  function serialize(): string {
    const pinned = pinnedCards.value
    if (pinned.length === 0) return ''
    const header = `[Context: ${pinned.length} item${pinned.length === 1 ? '' : 's'} pinned]`
    const blocks = pinned.map(formatCard).join('\n\n')
    return `${header}\n\n${blocks}`
  }

  return { cards, pinnedCards, cardCount, add, remove, reorder, clearAll, serialize }
})

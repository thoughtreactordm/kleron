import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

import type { ContextCard } from '@shared/contextCards'
import { dockviewApi } from './layout'

export type SelectionProvider = () => ContextCard | null

const selectionProviders = new Map<string, SelectionProvider>()

const LABEL_MAP: Record<string, string> = {
  file: 'file',
  'code-selection': 'file',
  'terminal-output': 'terminal',
  'element-selection': 'element',
  insight: 'insight',
  'git-diff': 'git diff',
  'kanban-card': 'card',
  'professor-tip': 'professor tip',
  'widget-output': 'widget',
  image: 'image',
  'pasted-text': 'pasted text'
}

function formatCard(card: ContextCard, supportsVision?: boolean): string {
  const label = LABEL_MAP[card.type] ?? card.type
  const header = `--- ${label}: ${card.title} ---`

  if (card.type === 'image') {
    if (!supportsVision) {
      return `${header}\n[Image attached — model does not support images]`
    }
    return `${header}\n[Image: ${card.title}]`
  }

  const body =
    card.preview ?? (typeof card.content === 'string' ? card.content : JSON.stringify(card.content))
  const screenshotPath = (card.source?.metadata as Record<string, unknown>)?.screenshotPath
  if (typeof screenshotPath === 'string') {
    return `${header}\n[Screenshot: ${screenshotPath} — read this file for a visual of the element]\n${body}`
  }
  return `${header}\n${body}`
}

export const useContextCardsStore = defineStore('contextCards', () => {
  const cards = ref<ContextCard[]>([])
  const previewExpanded = ref(false)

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

  function patchMetadata(id: string, metadata: Record<string, unknown>): void {
    const card = cards.value.find((c) => c.id === id)
    if (!card) return
    card.source = {
      ...card.source,
      metadata: { ...card.source.metadata, ...metadata }
    }
  }

  function clearAll(): void {
    cards.value = []
  }

  function togglePreview(): void {
    previewExpanded.value = !previewExpanded.value
  }

  function registerSelectionProvider(panelId: string, provider: SelectionProvider): void {
    selectionProviders.set(panelId, provider)
  }

  function unregisterSelectionProvider(panelId: string): void {
    selectionProviders.delete(panelId)
  }

  function pinCurrentSelection(): boolean {
    const api = dockviewApi.value
    if (!api) return false
    const active = api.activePanel
    if (!active) return false
    const provider = selectionProviders.get(active.id)
    if (!provider) return false
    const card = provider()
    if (!card) return false
    add(card)
    return true
  }

  function serialize(supportsVision?: boolean): string {
    const pinned = pinnedCards.value
    if (pinned.length === 0) return ''
    const header = `[Context: ${pinned.length} item${pinned.length === 1 ? '' : 's'} pinned]`
    const blocks = pinned.map((c) => formatCard(c, supportsVision)).join('\n\n')
    return `${header}\n\n${blocks}`
  }

  return {
    cards,
    pinnedCards,
    cardCount,
    previewExpanded,
    add,
    remove,
    reorder,
    patchMetadata,
    clearAll,
    togglePreview,
    registerSelectionProvider,
    unregisterSelectionProvider,
    pinCurrentSelection,
    serialize
  }
})

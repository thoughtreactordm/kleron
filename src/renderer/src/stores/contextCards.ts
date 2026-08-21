import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

import type { ContextCard } from '@shared/contextCards'
import { defaultHintFor, isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { dockviewApi } from './layout'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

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

/**
 * How image cards are represented in the serialized text prompt:
 * - `native`: the image travels as an inline content block (Claude vision), so
 *   it is omitted from the text entirely (returns null → filtered out).
 * - `file`: the image was written to disk; reference its path so the agent Reads
 *   it. `imagePaths[card.id]` supplies the path.
 * - `placeholder`: no delivery path available — leave a note so the user/agent
 *   knows an image was attached but not conveyed.
 */
export interface ImageSerializeOpts {
  imageMode?: 'native' | 'file' | 'placeholder'
  imagePaths?: Record<string, string>
}

function intentLine(card: ContextCard): string {
  const hint = resolveCardHint(card).trim()
  return hint ? `Intent: ${hint}` : ''
}

function withIntent(header: string, card: ContextCard, rest: string): string {
  const intent = intentLine(card)
  return intent ? `${header}\n${intent}\n${rest}` : `${header}\n${rest}`
}

function formatCard(card: ContextCard, opts?: ImageSerializeOpts): string | null {
  const label = LABEL_MAP[card.type] ?? card.type
  const header = `--- ${label}: ${card.title} ---`

  if (card.type === 'image') {
    const mode = opts?.imageMode ?? 'placeholder'
    if (mode === 'native') return null
    if (mode === 'file') {
      const filePath = opts?.imagePaths?.[card.id]
      if (filePath) {
        return withIntent(header, card, `[Image: ${filePath} — read this file to view the image]`)
      }
      return withIntent(header, card, '[Image attached — could not be delivered]')
    }
    return withIntent(header, card, '[Image attached — model does not support images]')
  }

  const body =
    card.preview ?? (typeof card.content === 'string' ? card.content : JSON.stringify(card.content))
  const screenshotPath = (card.source?.metadata as Record<string, unknown>)?.screenshotPath
  if (typeof screenshotPath === 'string') {
    return withIntent(
      header,
      card,
      `[Screenshot: ${screenshotPath} — read this file for a visual of the element]\n${body}`
    )
  }
  return withIntent(header, card, body)
}

export const useContextCardsStore = defineStore('contextCards', () => {
  const cards = ref<ContextCard[]>([])
  const previewExpanded = ref(false)

  const pinnedCards = computed(() => cards.value.filter((c) => c.pinned))

  const cardCount = computed(() => pinnedCards.value.length)

  function add(card: ContextCard): void {
    if (cards.value.some((c) => c.id === card.id)) return
    cards.value.push({
      ...card,
      pinned: true,
      hint: card.hint !== undefined ? card.hint : defaultHintFor(card.type)
    })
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

  function setHint(id: string, hint: string): void {
    const card = cards.value.find((c) => c.id === id)
    if (!card) return
    card.hint = hint
  }

  function patchMetadata(id: string, metadata: Record<string, unknown>): void {
    const card = cards.value.find((c) => c.id === id)
    if (!card) return
    card.source = {
      ...card.source,
      metadata: { ...card.source.metadata, ...metadata }
    }
  }

  /** Custom (non-default) hints to prepend on send — keeps default intents silent. */
  function customHintPrefix(): string {
    const lines = pinnedCards.value
      .filter(isCustomCardHint)
      .map((c) => resolveCardHint(c).trim())
      .filter(Boolean)
    return lines.join('\n')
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

  function serialize(opts?: ImageSerializeOpts): string {
    const blocks = pinnedCards.value
      .map((c) => formatCard(c, opts))
      .filter((b): b is string => b !== null)
    if (blocks.length === 0) return ''
    const header = `[Context: ${blocks.length} item${blocks.length === 1 ? '' : 's'} pinned]`
    return `${header}\n\n${blocks.join('\n\n')}`
  }

  // PROJECT-SCOPED: cards pin selections from the current project's files,
  // terminals, git diffs, etc. Clear them on switch so project B opens with an
  // empty strip — identical to a cold start. (`previewExpanded` is UI-only and
  // left alone.) The module-level `selectionProviders` map is panel-registration,
  // not project data; panels re-register their providers on remount.
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    clearAll()
  })

  return {
    cards,
    pinnedCards,
    cardCount,
    previewExpanded,
    add,
    remove,
    reorder,
    setHint,
    patchMetadata,
    clearAll,
    togglePreview,
    registerSelectionProvider,
    unregisterSelectionProvider,
    pinCurrentSelection,
    serialize,
    customHintPrefix
  }
})

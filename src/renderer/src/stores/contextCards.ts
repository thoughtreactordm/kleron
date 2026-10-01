import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ContextCard } from '@shared/contextCards'
import { defaultHintFor, isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { dockviewApi } from './layout'
import { useChatStore } from './chat'
import { useSettingsStore } from './settings'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { kanbanCardPromptText } from '../utils/kanbanContextCard'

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
    card.type === 'kanban-card'
      ? kanbanCardPromptText(card)
      : (card.preview ??
        (typeof card.content === 'string' ? card.content : JSON.stringify(card.content)))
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
  // Preview-expanded is chrome, not conversation state — keep it local.
  const previewExpanded = ref(false)

  function focusedKey(): string | null {
    return useChatStore().currentConversationId
  }

  function list(convId?: string | null): ContextCard[] {
    return useChatStore().pinnedCardsFor(convId === undefined ? focusedKey() : convId)
  }

  const cards = computed(() => list())
  const pinnedCards = computed(() => list().filter((c) => c.pinned))
  const cardCount = computed(() => pinnedCards.value.length)

  function cardsFor(convId: string | null | undefined): ContextCard[] {
    return list(convId)
  }
  function pinnedCardsFor(convId: string | null | undefined): ContextCard[] {
    return list(convId).filter((c) => c.pinned)
  }
  function cardCountFor(convId: string | null | undefined): number {
    return pinnedCardsFor(convId).length
  }

  function add(card: ContextCard, convId?: string | null): void {
    const bucket = list(convId)
    if (bucket.some((c) => c.id === card.id)) return
    // Stay within Settings → Chat → Max Pinned Context Cards: the oldest pinned
    // card makes room for the new one.
    const maxPinned = Math.max(1, useSettingsStore().get('contextCards.maxPinned') as number)
    let overflow = bucket.filter((c) => c.pinned).length - maxPinned + 1
    for (let i = 0; overflow > 0 && i < bucket.length; ) {
      if (bucket[i].pinned) {
        bucket.splice(i, 1)
        overflow--
      } else i++
    }
    bucket.push({
      ...card,
      pinned: true,
      hint: card.hint !== undefined ? card.hint : defaultHintFor(card.type)
    })
  }

  function remove(id: string, convId?: string | null): void {
    const bucket = list(convId)
    const idx = bucket.findIndex((c) => c.id === id)
    if (idx !== -1) bucket.splice(idx, 1)
  }

  function reorder(ids: string[], convId?: string | null): void {
    const bucket = list(convId)
    const map = new Map(bucket.map((c) => [c.id, c]))
    const reordered = ids.flatMap((id) => (map.has(id) ? [map.get(id)!] : []))
    const mentioned = new Set(ids)
    const rest = bucket.filter((c) => !mentioned.has(c.id))
    bucket.splice(0, bucket.length, ...reordered, ...rest)
  }

  function setHint(id: string, hint: string, convId?: string | null): void {
    const card = list(convId).find((c) => c.id === id)
    if (!card) return
    card.hint = hint
  }

  function patchMetadata(
    id: string,
    metadata: Record<string, unknown>,
    convId?: string | null
  ): void {
    const card = list(convId).find((c) => c.id === id)
    if (!card) return
    card.source = {
      ...card.source,
      metadata: { ...card.source.metadata, ...metadata }
    }
  }

  /** Custom (non-default) hints to prepend on send — keeps default intents silent. */
  function customHintPrefix(convId?: string | null): string {
    const lines = pinnedCardsFor(convId)
      .filter(isCustomCardHint)
      .map((c) => resolveCardHint(c).trim())
      .filter(Boolean)
    return lines.join('\n')
  }

  /**
   * Every pinned card's intent, default ones included — the request line of a
   * send with no typed text, so the turn never ends on context alone.
   */
  function intentRequest(convId?: string | null): string {
    return pinnedCardsFor(convId)
      .map((c) => resolveCardHint(c).trim())
      .filter(Boolean)
      .join('\n')
  }

  function clearAll(convId?: string | null): void {
    const bucket = list(convId)
    bucket.splice(0, bucket.length)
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

  function serialize(opts?: ImageSerializeOpts, convId?: string | null): string {
    const blocks = pinnedCardsFor(convId)
      .map((c) => formatCard(c, opts))
      .filter((b): b is string => b !== null)
    if (blocks.length === 0) return ''
    const header = `[Context: ${blocks.length} item${blocks.length === 1 ? '' : 's'} pinned]`
    return `${header}\n\n${blocks.join('\n\n')}`
  }

  // Cards live on conversation view-state and are wiped with convStates on
  // project close. This remaining hook is a belt-and-suspenders clear of the
  // focused bucket so a mid-session switch never shows the outgoing project's
  // pins on the incoming draft.
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    clearAll()
  })

  return {
    cards,
    pinnedCards,
    cardCount,
    previewExpanded,
    cardsFor,
    pinnedCardsFor,
    cardCountFor,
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
    customHintPrefix,
    intentRequest
  }
})

import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'

import type { ContextCard } from '@shared/contextCards'
import { defaultHintFor, isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { summarizeRun } from '@shared/checks'

import { dockviewApi } from './dockviewApi'
import { useChatRoutingStore } from './chat/routing'
import { useSettingsStore } from './settings'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { buildCheckRunContextCard } from '../utils/checkContextCard'
import { kanbanCardPromptText } from '../utils/kanbanContextCard'
import { notifyError } from '../utils/notifyError'
import { isPopoutWindow, popoutHostPanelId } from '../utils/popout'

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
  'pasted-text': 'pasted text',
  'chat-excerpt': 'chat excerpt',
  entity: 'record',
  'bug-report': 'bug report',
  'check-run': 'check run'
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

/** The tray of the chat draft: a chat with no conversation id yet. */
const CHAT_DRAFT_TRAY = '__draft__'

/**
 * Which tray a call works on. Every function takes a tray key: chat passes its
 * conversation id (null for the draft), and omitting it means the focused
 * chat.
 */
export type TrayKey = string | null | undefined

export const useContextCardsStore = defineStore('contextCards', () => {
  // Preview-expanded is chrome, not conversation state — keep it local.
  const previewExpanded = ref(false)

  /** Pinned cards by tray key. In memory only, like the composer they belong to. */
  const trays = reactive(new Map<string, ContextCard[]>())

  function keyOf(tray: TrayKey): string {
    const key = tray === undefined ? useChatRoutingStore().focusedConversationId : tray
    return key ?? CHAT_DRAFT_TRAY
  }

  function list(tray?: TrayKey): ContextCard[] {
    const key = keyOf(tray)
    let bucket = trays.get(key)
    if (!bucket) {
      trays.set(key, [])
      bucket = trays.get(key)!
    }
    return bucket
  }

  /** Forget a tray: its composer was reset or its conversation dropped. */
  function dropTray(tray: string | null): void {
    trays.delete(keyOf(tray))
  }

  /** Re-key a tray, as when the chat draft becomes a conversation. */
  function moveTray(from: string | null, to: string): void {
    const bucket = trays.get(keyOf(from))
    trays.delete(keyOf(from))
    if (bucket) trays.set(to, bucket)
    else trays.delete(to)
  }

  // A shortcut can't reach a specific composer's attach picker, so it bumps this
  // nonce carrying the target tray key; the composer whose thread matches opens
  // its own picker (as chat's agentPickerRequest does for the model picker).
  const attachPickerRequest = ref<{ key: string | null; nonce: number }>({ key: null, nonce: 0 })
  function requestAttachPicker(convId: string | null): void {
    attachPickerRequest.value = { key: convId, nonce: attachPickerRequest.value.nonce + 1 }
  }

  const cards = computed(() => list())
  const pinnedCards = computed(() => list().filter((c) => c.pinned))
  const cardCount = computed(() => pinnedCards.value.length)

  function cardsFor(tray: TrayKey): ContextCard[] {
    return list(tray)
  }
  function pinnedCardsFor(tray: TrayKey): ContextCard[] {
    return list(tray).filter((c) => c.pinned)
  }
  function cardCountFor(tray: TrayKey): number {
    return pinnedCardsFor(tray).length
  }

  /**
   * Non-chat pop-out windows have no chat composer of their own; pins added
   * there must cross IPC to the main window's active chat composer instead of
   * mutating the pop-out's isolated store. A popped-out Chat panel still owns
   * its own composer and mutates locally.
   */
  function shouldForwardToMain(): boolean {
    return isPopoutWindow() && popoutHostPanelId() !== 'chat'
  }

  function add(card: ContextCard, tray?: TrayKey): void {
    if (shouldForwardToMain()) {
      // Strip Vue reactive proxies (e.g. kanban card.labels) before structured-clone IPC.
      const plainCard = JSON.parse(JSON.stringify(card)) as ContextCard
      window.api
        .popoutDispatch({ kind: 'pin-context-card', card: plainCard })
        .catch((error: unknown) => {
          notifyError({ title: "Couldn't pin to chat", error })
        })
      return
    }
    const bucket = list(tray)
    if (bucket.some((c) => c.id === card.id)) return
    // Stay within Settings → Chat → Max Pinned Context Cards: the oldest pinned
    // card makes room for the new one.
    const maxPinned = Math.max(1, useSettingsStore().get('contextCards.maxPinned') as number)
    let overflow = bucket.filter((c) => c.pinned).length - maxPinned + 1
    for (let i = 0; overflow > 0 && i < bucket.length;) {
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

    // Drag-dropped check runs carry summary text synchronously; hydrate structured failures on drop.
    if (card.type === 'check-run' && card.source?.metadata?.needsDetail === true) {
      const meta = card.source.metadata
      const pmRoot = typeof meta.pmRoot === 'string' ? meta.pmRoot : null
      const runId = typeof meta.runId === 'string' ? meta.runId : null
      const cardTitle = typeof meta.cardTitle === 'string' ? meta.cardTitle : null
      if (pmRoot && runId) {
        void hydrateCheckRunCard(card.id, pmRoot, runId, cardTitle, tray)
      }
    }
  }

  async function hydrateCheckRunCard(
    cardId: string,
    pmRoot: string,
    runId: string,
    cardTitle: string | null,
    tray?: TrayKey
  ): Promise<void> {
    if (typeof window === 'undefined' || typeof window.api?.checksGet !== 'function') return
    try {
      const detail = await window.api.checksGet(pmRoot, runId)
      if (!detail) return
      const existing = list(tray).find((c) => c.id === cardId)
      if (!existing) return
      const hydrated = buildCheckRunContextCard(summarizeRun(detail.run), {
        cardTitle,
        detail,
        panelId: existing.source.panelId
      })
      existing.content = hydrated.content
      existing.summary = hydrated.summary
      existing.source = {
        ...existing.source,
        metadata: { ...existing.source.metadata, needsDetail: false }
      }
    } catch (err) {
      // Summary content is already pinned as fallback; log and keep the card usable.
      console.warn('[contextCards] failed to hydrate check run details', { runId }, err)
    }
  }

  function remove(id: string, tray?: TrayKey): void {
    const bucket = list(tray)
    const idx = bucket.findIndex((c) => c.id === id)
    if (idx !== -1) bucket.splice(idx, 1)
  }

  function reorder(ids: string[], tray?: TrayKey): void {
    const bucket = list(tray)
    const map = new Map(bucket.map((c) => [c.id, c]))
    const reordered = ids.flatMap((id) => (map.has(id) ? [map.get(id)!] : []))
    const mentioned = new Set(ids)
    const rest = bucket.filter((c) => !mentioned.has(c.id))
    bucket.splice(0, bucket.length, ...reordered, ...rest)
  }

  function setHint(id: string, hint: string, tray?: TrayKey): void {
    const card = list(tray).find((c) => c.id === id)
    if (!card) return
    card.hint = hint
  }

  function patchMetadata(id: string, metadata: Record<string, unknown>, tray?: TrayKey): void {
    if (shouldForwardToMain()) {
      const plainMetadata = JSON.parse(JSON.stringify(metadata)) as Record<string, unknown>
      window.api
        .popoutDispatch({ kind: 'patch-context-card-metadata', id, metadata: plainMetadata })
        .catch((err: unknown) => {
          console.warn('[contextCards] popout metadata patch failed', err)
        })
      return
    }
    const card = list(tray).find((c) => c.id === id)
    if (!card) return
    card.source = {
      ...card.source,
      metadata: { ...card.source.metadata, ...metadata }
    }
  }

  /**
   * A durable on-disk path for a pinned image card, for agents that Read it
   * (`imageMode: 'file'`). The data URI is written to the attachments store on
   * first use and the path cached on the card, so later sends reuse the file.
   * Null when it can't be written.
   */
  async function imagePathFor(card: ContextCard, tray?: TrayKey): Promise<string | null> {
    const cached = (card.source?.metadata as Record<string, unknown> | undefined)?.filePath
    if (typeof cached === 'string') return cached
    if (typeof card.content !== 'string' || !card.content.startsWith('data:image')) return null
    try {
      const filePath = await window.api.attachmentsWriteImage(card.content)
      patchMetadata(card.id, { filePath }, tray)
      return filePath
    } catch (err) {
      console.error('[attachments] write failed:', err)
      return null
    }
  }

  /** Every pinned image's path, keyed by card id, for `serialize({ imageMode: 'file' })`. */
  async function imagePathsFor(tray?: TrayKey): Promise<Record<string, string>> {
    const paths: Record<string, string> = {}
    await Promise.all(
      pinnedCardsFor(tray)
        .filter((c) => c.type === 'image')
        .map(async (c) => {
          const filePath = await imagePathFor(c, tray)
          if (filePath) paths[c.id] = filePath
        })
    )
    return paths
  }

  /** Custom (non-default) hints to prepend on send — keeps default intents silent. */
  function customHintPrefix(tray?: TrayKey): string {
    const lines = pinnedCardsFor(tray)
      .filter(isCustomCardHint)
      .map((c) => resolveCardHint(c).trim())
      .filter(Boolean)
    return lines.join('\n')
  }

  /**
   * Every pinned card's intent, default ones included — the request line of a
   * send with no typed text, so the turn never ends on context alone.
   */
  function intentRequest(tray?: TrayKey): string {
    return pinnedCardsFor(tray)
      .map((c) => resolveCardHint(c).trim())
      .filter(Boolean)
      .join('\n')
  }

  function clearAll(tray?: TrayKey): void {
    const bucket = list(tray)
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

  /** The active panel's selection as a card, through its provider; null when it has none. */
  function currentSelectionCard(): ContextCard | null {
    const active = dockviewApi.value?.activePanel
    const provider = active && selectionProviders.get(active.id)
    return provider ? provider() : null
  }

  function pinCurrentSelection(): boolean {
    const card = currentSelectionCard()
    if (!card) return false
    add(card)
    return true
  }

  function serialize(opts?: ImageSerializeOpts, tray?: TrayKey): string {
    const blocks = pinnedCardsFor(tray)
      .map((c) => formatCard(c, opts))
      .filter((b): b is string => b !== null)
    if (blocks.length === 0) return ''
    const header = `[Context: ${blocks.length} item${blocks.length === 1 ? '' : 's'} pinned]`
    return `${header}\n\n${blocks.join('\n\n')}`
  }

  // Trays are keyed by conversation, so a switch keeps every space's pins
  // (WS35-11). A closing space takes its own conversations' trays with it.
  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceClose((spaceId) => {
    const routing = useChatRoutingStore()
    for (const key of [...trays.keys()]) {
      if (routing.spaceOfConversation(key) === spaceId) trays.delete(key)
    }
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
    imagePathFor,
    imagePathsFor,
    clearAll,
    dropTray,
    moveTray,
    togglePreview,
    registerSelectionProvider,
    unregisterSelectionProvider,
    currentSelectionCard,
    pinCurrentSelection,
    serialize,
    customHintPrefix,
    intentRequest,
    attachPickerRequest,
    requestAttachPicker
  }
})

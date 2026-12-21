// =============================================================================
// Browser Review Tray Store (WS66-4, BR6 & BR7)
// =============================================================================
// Per-space Pinia store holding the session Review Tray annotation items,
// active annotate mode ('off' | 'dom' | 'text'), target multi-node group id,
// and hover/active pin state. Uses `spaceSlots` (matching `insightsFeed.ts`)
// so each live space keeps its own independent Review Tray.
// =============================================================================

import { defineStore } from 'pinia'
import { computed } from 'vue'
import type {
  BrowserAnnotateMode,
  BrowserAnnotationA11yMeta,
  BrowserAnnotationDomNode,
  BrowserAnnotationDomNodesItem,
  BrowserAnnotationItem,
  BrowserAnnotationTextHighlightItem,
  CapturedTextHighlight
} from '@shared/preview/annotations'
import { spaceSlots, type SlotKey } from '@renderer/composables/spaceScope'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'

interface BrowserReviewTraySlot {
  items: BrowserAnnotationItem[]
  trayOpen: boolean
  annotateMode: BrowserAnnotateMode
  targetItemId: string | null
  hoveredItemId: string | null
  activeItemId: string | null
}

function emptySlot(): BrowserReviewTraySlot {
  return {
    items: [],
    trayOpen: false,
    annotateMode: 'off',
    targetItemId: null,
    hoveredItemId: null,
    activeItemId: null
  }
}

function reindexItems(items: BrowserAnnotationItem[]): void {
  for (let i = 0; i < items.length; i++) {
    items[i].index = i + 1
  }
}

type MicroRecordingCleanupFn = (recordingId: string) => void | Promise<void>

let microRecordingCleanupHandler: MicroRecordingCleanupFn | null = null

export function setMicroRecordingCleanupHandler(handler: MicroRecordingCleanupFn | null): void {
  microRecordingCleanupHandler = handler
}

function cleanupMicroRecordings(items: readonly (BrowserAnnotationItem | undefined)[]): void {
  for (const item of items) {
    if (!item || item.kind !== 'micro-recording') continue
    const recId = item.recordingId ?? item.id
    if (!recId) continue
    try {
      const fn =
        microRecordingCleanupHandler ??
        ((id: string) => window.kleron?.preview?.cleanupMicroRecording?.(id))
      const res = fn(recId)
      if (res && typeof (res as Promise<void>).catch === 'function') {
        void (res as Promise<void>).catch((err) => {
          console.warn('[browserReviewTray] micro-recording cleanup failed:', err)
        })
      }
    } catch (err) {
      console.warn('[browserReviewTray] micro-recording cleanup threw:', err)
    }
  }
}

export interface AddDomNodeOptions {
  id?: string
  note?: string
  pageUrl?: string
  tabId?: string | null
  a11y?: BrowserAnnotationA11yMeta
  createdAt?: number
  spaceId?: SlotKey
}

export interface AddDomNodeResult {
  item: BrowserAnnotationDomNodesItem
  added: boolean
  grouped: boolean
}

export interface AddTextHighlightOptions {
  id?: string
  note?: string
  tabId?: string | null
  createdAt?: number
  spaceId?: SlotKey
}

export const useBrowserReviewTrayStore = defineStore('browserReviewTray', () => {
  const slots = spaceSlots<BrowserReviewTraySlot>(emptySlot)

  const items = slots.field('items')
  const trayOpen = slots.field('trayOpen')
  const annotateMode = slots.field('annotateMode')
  const targetItemId = slots.field('targetItemId')
  const hoveredItemId = slots.field('hoveredItemId')
  const activeItemId = slots.field('activeItemId')
  const count = computed(() => items.value.length)

  function slotFor(spaceId?: SlotKey): BrowserReviewTraySlot {
    return spaceId === undefined ? slots.shown : slots.for(spaceId)
  }

  function itemsFor(spaceId?: SlotKey): readonly BrowserAnnotationItem[] {
    return slotFor(spaceId).items
  }

  function countFor(spaceId?: SlotKey): number {
    return slotFor(spaceId).items.length
  }

  function isTrayOpen(spaceId?: SlotKey): boolean {
    return slotFor(spaceId).trayOpen
  }

  function setTrayOpen(open: boolean, spaceId?: SlotKey): void {
    slotFor(spaceId).trayOpen = open
  }

  function toggleTray(spaceId?: SlotKey): boolean {
    const slot = slotFor(spaceId)
    slot.trayOpen = !slot.trayOpen
    return slot.trayOpen
  }

  function annotateModeFor(spaceId?: SlotKey): BrowserAnnotateMode {
    return slotFor(spaceId).annotateMode
  }

  function setAnnotateModeState(mode: BrowserAnnotateMode, spaceId?: SlotKey): void {
    const slot = slotFor(spaceId)
    slot.annotateMode = mode
    if (mode !== 'dom') {
      slot.targetItemId = null
    }
  }

  function targetItemIdFor(spaceId?: SlotKey): string | null {
    return slotFor(spaceId).targetItemId
  }

  function setTargetItemId(itemId: string | null, spaceId?: SlotKey): void {
    const slot = slotFor(spaceId)
    if (itemId === null) {
      slot.targetItemId = null
      return
    }
    const target = slot.items.find((i) => i.id === itemId && i.kind === 'dom-nodes')
    slot.targetItemId = target ? target.id : null
  }

  function hoveredItemIdFor(spaceId?: SlotKey): string | null {
    return slotFor(spaceId).hoveredItemId
  }

  function setHoveredItemId(itemId: string | null, spaceId?: SlotKey): void {
    slotFor(spaceId).hoveredItemId = itemId
  }

  function activeItemIdFor(spaceId?: SlotKey): string | null {
    return slotFor(spaceId).activeItemId
  }

  function setActiveItemId(itemId: string | null, spaceId?: SlotKey): void {
    slotFor(spaceId).activeItemId = itemId
  }

  function hasItem(id: string, spaceId?: SlotKey): boolean {
    return slotFor(spaceId).items.some((i) => i.id === id)
  }

  function addDomNode(
    node: BrowserAnnotationDomNode,
    opts: AddDomNodeOptions = {}
  ): AddDomNodeResult {
    const slot = slotFor(opts.spaceId)

    if (opts.id) {
      const existing = slot.items.find((i) => i.id === opts.id)
      if (existing && existing.kind === 'dom-nodes') {
        slot.activeItemId = existing.id
        return { item: existing, added: false, grouped: false }
      }
    }

    // Group additional clicks into the selected dom-nodes item when targeting it.
    if (!opts.id && !opts.a11y && slot.targetItemId) {
      const target = slot.items.find((i) => i.id === slot.targetItemId && i.kind === 'dom-nodes')
      if (target && target.kind === 'dom-nodes') {
        if (target.nodes.some((n) => n.selector === node.selector)) {
          slot.activeItemId = target.id
          return { item: target, added: false, grouped: true }
        }
        target.nodes.push({
          ...node,
          rect: { ...node.rect },
          ...(node.sourceBinding ? { sourceBinding: { ...node.sourceBinding } } : {})
        })
        slot.activeItemId = target.id
        slot.trayOpen = true
        return { item: target, added: true, grouped: true }
      }
      slot.targetItemId = null
    }

    const item: BrowserAnnotationDomNodesItem = {
      id: opts.id ?? crypto.randomUUID(),
      index: slot.items.length + 1,
      kind: 'dom-nodes',
      note: opts.note ?? '',
      nodes: [
        {
          ...node,
          rect: { ...node.rect },
          ...(node.sourceBinding ? { sourceBinding: { ...node.sourceBinding } } : {})
        }
      ],
      ...(opts.pageUrl ? { pageUrl: opts.pageUrl } : {}),
      ...(opts.tabId !== undefined ? { tabId: opts.tabId } : {}),
      ...(opts.a11y ? { a11y: { ...opts.a11y } } : {}),
      createdAt: opts.createdAt ?? Date.now()
    }
    slot.items.push(item)
    reindexItems(slot.items)
    slot.trayOpen = true
    slot.activeItemId = item.id
    return { item, added: true, grouped: false }
  }

  function addTextHighlight(
    capture: CapturedTextHighlight,
    opts: AddTextHighlightOptions = {}
  ): BrowserAnnotationTextHighlightItem {
    const slot = slotFor(opts.spaceId)
    const item: BrowserAnnotationTextHighlightItem = {
      id: opts.id ?? crypto.randomUUID(),
      index: slot.items.length + 1,
      kind: 'text-highlight',
      note: opts.note ?? '',
      quote: capture.quote,
      selector: capture.selector,
      ...(capture.rect ? { rect: { ...capture.rect } } : {}),
      ...(capture.sourceBinding ? { sourceBinding: { ...capture.sourceBinding } } : {}),
      ...(capture.pageUrl ? { pageUrl: capture.pageUrl } : {}),
      ...(opts.tabId !== undefined ? { tabId: opts.tabId } : {}),
      createdAt: opts.createdAt ?? Date.now()
    }
    slot.items.push(item)
    reindexItems(slot.items)
    slot.trayOpen = true
    slot.activeItemId = item.id
    return item
  }

  function addItem(item: BrowserAnnotationItem, spaceId?: SlotKey): boolean {
    const slot = slotFor(spaceId)
    if (slot.items.some((i) => i.id === item.id)) return false
    slot.items.push(item)
    reindexItems(slot.items)
    slot.trayOpen = true
    slot.activeItemId = item.id
    return true
  }

  function updateNote(itemId: string, note: string, spaceId?: SlotKey): void {
    const item = slotFor(spaceId).items.find((i) => i.id === itemId)
    if (item) item.note = note
  }

  function removeItem(itemId: string, spaceId?: SlotKey): void {
    const slot = slotFor(spaceId)
    const idx = slot.items.findIndex((i) => i.id === itemId)
    if (idx < 0) return
    const [removed] = slot.items.splice(idx, 1)
    reindexItems(slot.items)
    if (slot.targetItemId === itemId) slot.targetItemId = null
    if (slot.hoveredItemId === itemId) slot.hoveredItemId = null
    if (slot.activeItemId === itemId) slot.activeItemId = null
    cleanupMicroRecordings([removed])
  }

  function removeNodeFromItem(itemId: string, nodeIndex: number, spaceId?: SlotKey): void {
    const slot = slotFor(spaceId)
    const item = slot.items.find((i) => i.id === itemId)
    if (!item || item.kind !== 'dom-nodes') return
    if (nodeIndex < 0 || nodeIndex >= item.nodes.length) return
    if (item.nodes.length <= 1) {
      removeItem(itemId, spaceId)
      return
    }
    item.nodes.splice(nodeIndex, 1)
  }

  function clear(spaceId?: SlotKey): void {
    const slot = slotFor(spaceId)
    const removed = slot.items
    slot.items = []
    slot.targetItemId = null
    slot.hoveredItemId = null
    slot.activeItemId = null
    cleanupMicroRecordings(removed)
  }

  function dropSpace(spaceId: SlotKey): void {
    const removed = slots.peek(spaceId)?.items ?? []
    slots.drop(spaceId)
    cleanupMicroRecordings(removed)
  }

  return {
    items,
    trayOpen,
    annotateMode,
    targetItemId,
    hoveredItemId,
    activeItemId,
    count,
    itemsFor,
    countFor,
    isTrayOpen,
    setTrayOpen,
    toggleTray,
    annotateModeFor,
    setAnnotateModeState,
    targetItemIdFor,
    setTargetItemId,
    hoveredItemIdFor,
    setHoveredItemId,
    activeItemIdFor,
    setActiveItemId,
    hasItem,
    addDomNode,
    addTextHighlight,
    addItem,
    updateNote,
    removeItem,
    removeNodeFromItem,
    clear,
    dropSpace
  }
})

useProjectLifecycle().onSpaceClose((spaceId) => {
  useBrowserReviewTrayStore().dropSpace(spaceId)
})

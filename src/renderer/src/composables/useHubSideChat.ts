// Singleton state for the unified adjoined HubSideChat panel (docked right on Hub, floating
// bottom-left inside a Space). Auto-hidden whenever target is null.

import { computed, ref, type ComputedRef, type Ref } from 'vue'

export const SIDECHAT_MIN_WIDTH = 320
export const SIDECHAT_DEFAULT_WIDTH = 416
export const SIDECHAT_MAX_WIDTH = 680
const SIDECHAT_WIDTH_STORAGE_KEY = 'kleron:hubSideChatWidth'

function clampSideChatWidth(width: number, maxAllowed = SIDECHAT_MAX_WIDTH): number {
  const upper = Math.max(SIDECHAT_MIN_WIDTH, Math.min(SIDECHAT_MAX_WIDTH, Math.round(maxAllowed)))
  return Math.max(SIDECHAT_MIN_WIDTH, Math.min(upper, Math.round(width)))
}

function readPersistedWidth(): number {
  try {
    const raw = globalThis.localStorage?.getItem(SIDECHAT_WIDTH_STORAGE_KEY)
    const parsed = raw ? Number(raw) : NaN
    return Number.isFinite(parsed) ? clampSideChatWidth(parsed) : SIDECHAT_DEFAULT_WIDTH
  } catch {
    // localStorage can be unavailable in restricted/test environments; fall back to default width.
    return SIDECHAT_DEFAULT_WIDTH
  }
}

function writePersistedWidth(width: number): void {
  try {
    globalThis.localStorage?.setItem(SIDECHAT_WIDTH_STORAGE_KEY, String(width))
  } catch {
    // Storage quota or unavailable localStorage is non-fatal for a visual width preference.
  }
}

export type SideChatVaultTab = 'all' | 'files' | 'wiki' | 'artifacts'

export interface SideChatVaultOpenOptions {
  tab?: SideChatVaultTab
  itemKind?: 'file' | 'wiki' | 'artifact'
  itemId?: string
}

export type SideChatTarget =
  | null
  | { kind: 'space'; spaceId: string; conversationId?: string | null }
  | { kind: 'familiar'; familiarId: string; threadId?: string | null }
  | { kind: 'queue'; currentKey?: string | null; skippedKeys: string[] }
  | {
      kind: 'vault'
      tab: SideChatVaultTab
      itemKind?: 'file' | 'wiki' | 'artifact'
      itemId?: string
    }

export interface HubSideChatApi {
  target: ComputedRef<SideChatTarget>
  isOpen: ComputedRef<boolean>
  dockedWidth: ComputedRef<number>
  isResizing: Ref<boolean>
  effectiveDockedWidth: (viewportW: number) => number
  setDockedWidth: (width: number, viewportW?: number) => void
  resetDockedWidth: () => void
  openSpace: (spaceId: string, conversationId?: string | null) => void
  openFamiliar: (familiarId: string, threadId?: string | null) => void
  openQueue: (startKey?: string | null) => void
  openVault: (opts?: SideChatVaultOpenOptions) => void
  skipQueueKey: (key: string) => void
  setQueueCurrentKey: (key: string | null) => void
  close: () => void
}

const currentTarget = ref<SideChatTarget>(null)
const storedDockedWidth = ref<number>(readPersistedWidth())
const resizingDocked = ref<boolean>(false)

/**
 * Deterministic queue order: unskipped items first (preserving input order, oldest-first), then
 * skipped items rotated to the tail in the order they were skipped.
 */
export function orderQueueItems<T extends { id: string }>(
  items: readonly T[],
  skippedKeys: readonly string[]
): T[] {
  if (skippedKeys.length === 0) return [...items]
  const skippedOrder = new Map<string, number>()
  skippedKeys.forEach((key, idx) => skippedOrder.set(key, idx))
  const unskipped: T[] = []
  const skipped: T[] = []
  for (const item of items) {
    if (skippedOrder.has(item.id)) skipped.push(item)
    else unskipped.push(item)
  }
  skipped.sort((a, b) => (skippedOrder.get(a.id) ?? 0) - (skippedOrder.get(b.id) ?? 0))
  return [...unskipped, ...skipped]
}

/** Resolve the active item and its 0-based index in an ordered queue. */
export function resolveQueueCurrent<T extends { id: string }>(
  ordered: readonly T[],
  currentKey?: string | null
): { item: T | null; index: number } {
  if (ordered.length === 0) return { item: null, index: -1 }
  if (currentKey) {
    const idx = ordered.findIndex((item) => item.id === currentKey)
    if (idx !== -1) return { item: ordered[idx], index: idx }
  }
  return { item: ordered[0], index: 0 }
}

export function useHubSideChat(): HubSideChatApi {
  const target = computed(() => currentTarget.value)
  const isOpen = computed(() => currentTarget.value !== null)
  const dockedWidth = computed(() => storedDockedWidth.value)

  function effectiveDockedWidth(viewportW: number): number {
    const cap = Math.max(SIDECHAT_MIN_WIDTH, Math.floor(viewportW * 0.55))
    return clampSideChatWidth(storedDockedWidth.value, cap)
  }

  function setDockedWidth(width: number, viewportW?: number): void {
    const cap =
      viewportW !== undefined
        ? Math.max(SIDECHAT_MIN_WIDTH, Math.floor(viewportW * 0.55))
        : SIDECHAT_MAX_WIDTH
    const next = clampSideChatWidth(width, cap)
    storedDockedWidth.value = next
    writePersistedWidth(next)
  }

  function resetDockedWidth(): void {
    storedDockedWidth.value = SIDECHAT_DEFAULT_WIDTH
    writePersistedWidth(SIDECHAT_DEFAULT_WIDTH)
  }

  function openSpace(spaceId: string, conversationId?: string | null): void {
    currentTarget.value = {
      kind: 'space',
      spaceId,
      ...(conversationId !== undefined ? { conversationId } : {})
    }
  }

  function openFamiliar(familiarId: string, threadId?: string | null): void {
    currentTarget.value = {
      kind: 'familiar',
      familiarId,
      ...(threadId !== undefined ? { threadId } : {})
    }
  }

  function openQueue(startKey?: string | null): void {
    currentTarget.value = {
      kind: 'queue',
      currentKey: startKey ?? null,
      skippedKeys: []
    }
  }

  function openVault(opts?: SideChatVaultOpenOptions): void {
    currentTarget.value = {
      kind: 'vault',
      tab: opts?.tab ?? 'all',
      ...(opts?.itemKind ? { itemKind: opts.itemKind } : {}),
      ...(opts?.itemId ? { itemId: opts.itemId } : {})
    }
  }

  function skipQueueKey(key: string): void {
    if (currentTarget.value?.kind !== 'queue') return
    const nextSkipped = [...currentTarget.value.skippedKeys.filter((k) => k !== key), key]
    currentTarget.value = {
      kind: 'queue',
      currentKey: currentTarget.value.currentKey === key ? null : currentTarget.value.currentKey,
      skippedKeys: nextSkipped
    }
  }

  function setQueueCurrentKey(key: string | null): void {
    if (currentTarget.value?.kind !== 'queue') return
    currentTarget.value = {
      ...currentTarget.value,
      currentKey: key
    }
  }

  function close(): void {
    currentTarget.value = null
  }

  return {
    target,
    isOpen,
    dockedWidth,
    isResizing: resizingDocked,
    effectiveDockedWidth,
    setDockedWidth,
    resetDockedWidth,
    openSpace,
    openFamiliar,
    openQueue,
    openVault,
    skipQueueKey,
    setQueueCurrentKey,
    close
  }
}

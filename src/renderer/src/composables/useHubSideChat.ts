// Singleton state for the unified adjoined HubSideChat panel (docked right on Hub, floating
// bottom-left inside a Space). Auto-hidden whenever target is null.

import { computed, ref, type ComputedRef } from 'vue'

export type SideChatTarget =
  | null
  | { kind: 'space'; spaceId: string; conversationId?: string | null }
  | { kind: 'familiar'; familiarId: string; threadId?: string | null }
  | { kind: 'queue'; currentKey?: string | null; skippedKeys: string[] }

export interface HubSideChatApi {
  target: ComputedRef<SideChatTarget>
  isOpen: ComputedRef<boolean>
  openSpace: (spaceId: string, conversationId?: string | null) => void
  openFamiliar: (familiarId: string, threadId?: string | null) => void
  openQueue: (startKey?: string | null) => void
  skipQueueKey: (key: string) => void
  setQueueCurrentKey: (key: string | null) => void
  close: () => void
}

const currentTarget = ref<SideChatTarget>(null)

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
    openSpace,
    openFamiliar,
    openQueue,
    skipQueueKey,
    setQueueCurrentKey,
    close
  }
}

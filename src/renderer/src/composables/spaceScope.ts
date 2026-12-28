// Per-space store state: each live space keeps its own state object in `spaceSlots`. Code reaching
// another space (background events, a space's close) uses `slots.for(id)` or `slots.each()`, never
// the shown views. Kept free of Pinia and .vue imports.

import { computed, reactive, ref, shallowReactive, watch, type WritableComputedRef } from 'vue'
import { isForSpace, shownSpaceAfter, type SpaceId, type SpaceTag } from '@shared/spaces'

/**
 * The space the stores show: the visible one or, while the Hub is up, the one
 * behind it. Null before any space opens and after the shown one closes. Only
 * the app store moves it.
 */
export const shownSpaceId = ref<SpaceId | null>(null)

/** A store's slot key: a space id, or null for the state shown while no space is. */
export type SlotKey = SpaceId | null

export interface SpaceSlots<S extends object> {
  /** The space's state, created on first use. Call from actions, not from computeds. */
  for(id: SlotKey): S
  /** The space's state, or undefined when it has none yet. */
  peek(id: SlotKey): S | undefined
  readonly shown: S
  /** Every space's state, the no-space slot included. */
  each(): IterableIterator<[SlotKey, S]>
  /** Forget a space's state (it closed). The shown space's is reset instead. */
  drop(id: SlotKey): void
  /** A writable view onto one field of the shown space's state. */
  field<K extends keyof S>(key: K): WritableComputedRef<S[K]>
}

/**
 * Per-space state for one store. `init` builds a fresh space's state; it must
 * return a new object every call.
 */
export function spaceSlots<S extends object>(init: () => S): SpaceSlots<S> {
  const slots = shallowReactive(new Map<SlotKey, S>())
  const make = (): S => reactive(init()) as S

  function ensure(id: SlotKey): S {
    let slot = slots.get(id)
    if (!slot) {
      slot = make()
      slots.set(id, slot)
    }
    return slot
  }

  // The shown slot always exists before `shown` reads it, so the computed
  // never has to create state inside its own getter.
  ensure(shownSpaceId.value)
  watch(shownSpaceId, (id) => void ensure(id), { flush: 'sync' })

  const shown = computed(() => slots.get(shownSpaceId.value) ?? ensure(shownSpaceId.value))

  return {
    for: ensure,
    peek: (id) => slots.get(id),
    get shown() {
      return shown.value
    },
    each: () => slots.entries(),
    drop(id) {
      if (id === shownSpaceId.value) slots.set(id, make())
      else slots.delete(id)
    },
    field: (key) =>
      computed({
        get: () => shown.value[key],
        set: (value) => {
          shown.value[key] = value
        }
      })
  }
}

/**
 * Wrap a change-event callback so it runs only for the shown space. For
 * components, which show only that space and reload when they remount on a
 * switch. Stores route the tag themselves (see `routeTag`).
 */
export function onlyShown(cb: () => void): (tag?: Partial<SpaceTag>) => void {
  return (tag) => {
    if (isShown(tag)) cb()
  }
}

/** Whether a change event's tag touches the shown space. An untagged event does. */
export function isShown(tag: Partial<SpaceTag> | undefined): boolean {
  return isForSpace(tag, shownSpaceId.value)
}

/**
 * Route a tagged change event: `shown` runs when it touches the shown space,
 * and every other space it names joins `stale`, to refresh when it is shown
 * next. An untagged event counts as the shown space's.
 */
export function routeTag(
  tag: Partial<SpaceTag> | undefined,
  stale: Set<SpaceId>,
  shown: () => void
): void {
  const ids = tag?.spaceIds
  if (!ids) return shown()
  for (const id of ids) if (id !== shownSpaceId.value) stale.add(id)
  if (isShown(tag)) shown()
}

/**
 * For a window that opens no spaces itself (a popout): show the space main
 * shows. Popouts close when their space is left, so this is read once.
 */
export async function adoptVisibleSpace(): Promise<void> {
  try {
    shownSpaceId.value = shownSpaceAfter(shownSpaceId.value, await window.api.spaceList())
  } catch {
    // No live spaces to read: the popout shows the no-space state, as before.
  }
}

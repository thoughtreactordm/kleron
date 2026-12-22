import { computed, ref, shallowRef, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { tryOnScopeDispose } from '@vueuse/core'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'

/** Deep equality for row data. Functions always match: see `relayRows`. */
function sameRows(a: unknown, b: unknown, ignore: readonly string[]): boolean {
  if (Object.is(a, b)) return true
  if (typeof a === 'function' && typeof b === 'function') return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => key in right && (ignore.includes(key) || sameRows(left[key], right[key], ignore))
    )
  )
}

/** Copies `items` with every handler calling its counterpart in `latest()`. */
function relayRows<T extends CommandPaletteItem>(items: T[], latest: () => T[] | undefined): T[] {
  return items.map((item, index) => {
    const row: Record<string, unknown> = { ...item }
    for (const [key, value] of Object.entries(item)) {
      if (typeof value !== 'function') continue
      row[key] = (...args: unknown[]) =>
        (latest()?.[index] as Record<string, (...a: unknown[]) => unknown> | undefined)?.[key]?.(
          ...args
        )
    }
    if (item.children) {
      row.children = relayRows(
        item.children as CommandPaletteItem[],
        () => latest()?.[index]?.children as CommandPaletteItem[] | undefined
      )
    }
    return row as T
  })
}

/**
 * Returns the previous array while the rows are equal. The kept rows' handlers
 * run the newest build's, so a kept row never acts on stale data.
 */
function createRowKeeper<T extends CommandPaletteItem>(
  ignore: readonly string[] = []
): { keep: (next: CommandPaletteGroup<T>[]) => CommandPaletteGroup<T>[]; reset: () => void } {
  let current: { shown: CommandPaletteGroup<T>[]; latest: CommandPaletteGroup<T>[] } | null = null

  function keep(next: CommandPaletteGroup<T>[]): CommandPaletteGroup<T>[] {
    if (current && sameRows(current.latest, next, ignore)) {
      current.latest = next
      return current.shown
    }
    // Replaced rather than mutated: rows still on screen from the old list must
    // not relay into the new one, where the same index is another row.
    const entry = { shown: next, latest: next }
    entry.shown = next.map((group, index) =>
      group.items
        ? { ...group, items: relayRows(group.items, () => entry.latest[index]?.items) }
        : group
    )
    current = entry
    return entry.shown
  }

  return {
    keep,
    reset: () => {
      current = null
    }
  }
}

/** How long the list stays faded before and after its rows are swapped. */
const FADE_OUT_MS = 150
const FADE_IN_DELAY_MS = 80

export interface PaletteGroupsOptions<T extends CommandPaletteItem> {
  open: () => boolean
  build: () => CommandPaletteGroup<T>[]
  /** What the user is looking at (query, tab, mode): a change swaps the rows at once. */
  view: (() => unknown)[]
  /**
   * Hold a snapshot, rebuilt only when one of these or `view` changes, for rows
   * whose content keeps changing. Without it the rows are live.
   */
  holdUntil?: (() => unknown)[]
  /** Row fields that may go stale rather than count as a change (e.g. a timestamp). */
  ignore?: readonly string[]
}

/**
 * Rows for a UCommandPalette, which highlights its first row, scrolling the list
 * to the top, whenever `groups` or `fuse` changes identity. Equal rows keep
 * theirs. Rows that change under the user swap while the list is faded: bind
 * `refreshing` to `loading` and add `listClass` to the `viewport` ui slot.
 */
export function usePaletteGroups<T extends CommandPaletteItem = CommandPaletteItem>(
  opts: PaletteGroupsOptions<T>
): {
  groups: Readonly<ShallowRef<CommandPaletteGroup<T>[]>>
  refreshing: Readonly<Ref<boolean>>
  listClass: ComputedRef<string>
  refresh: () => void
} {
  const keeper = createRowKeeper<T>(opts.ignore)
  const groups = shallowRef<CommandPaletteGroup<T>[]>([])
  const refreshing = ref(false)
  let target = groups.value
  let timer: ReturnType<typeof setTimeout> | null = null
  let swapped = false

  function stopTimer(): void {
    if (timer) clearTimeout(timer)
    timer = null
  }

  function show(next: CommandPaletteGroup<T>[], instant: boolean): void {
    const kept = keeper.keep(next)
    if (instant || groups.value.length === 0) {
      stopTimer()
      refreshing.value = false
      target = groups.value = kept
      return
    }
    if (kept === target) return
    target = kept
    // A fade already running picks up the newest target.
    if (timer && !swapped) return
    stopTimer()
    refreshing.value = true
    swapped = false
    timer = setTimeout(() => {
      groups.value = target
      swapped = true
      // The palette re-highlights and scrolls over the next ticks; stay faded for it.
      timer = setTimeout(() => {
        timer = null
        refreshing.value = false
      }, FADE_IN_DELAY_MS)
    }, FADE_OUT_MS)
  }

  watch(
    () => {
      const isOpen = opts.open()
      return {
        isOpen,
        view: opts.view.map((source) => source()),
        held: opts.holdUntil?.map((source) => source()),
        // Built here so live rows are tracked, and only while someone can see them.
        live: isOpen && !opts.holdUntil ? opts.build() : null
      }
    },
    (now, before) => {
      if (!now.isOpen) return
      const opened = !before?.isOpen
      if (opened) keeper.reset()
      const changed = (values: unknown[] = [], old: unknown[] = []): boolean =>
        values.some((value, index) => !Object.is(value, old[index]))
      const moved = changed(now.view, before?.view)
      // The getter re-runs whenever a source's inputs change, even to the same value.
      if (opts.holdUntil && !opened && !moved && !changed(now.held, before?.held)) return
      show(now.live ?? opts.build(), opened || moved)
    },
    { immediate: true }
  )
  tryOnScopeDispose(stopTimer)

  return {
    groups,
    refreshing,
    listClass: computed(
      () =>
        `transition-opacity duration-150 motion-reduce:transition-none${refreshing.value ? ' opacity-20 pointer-events-none' : ''}`
    ),
    refresh: () => show(opts.build(), false)
  }
}

/**
 * A palette's search options. Call it in setup, never in the template: a dev
 * build re-creates an inline object on every render, which resets the list.
 */
export function paletteFuse(
  keys: string[],
  { threshold = 0.25, resultLimit = 80 }: { threshold?: number; resultLimit?: number } = {}
): {
  fuseOptions: { ignoreLocation: boolean; threshold: number; keys: string[] }
  resultLimit: number
  matchAllWhenSearchEmpty: boolean
} {
  return {
    fuseOptions: { ignoreLocation: true, threshold, keys },
    resultLimit,
    matchAllWhenSearchEmpty: true
  }
}

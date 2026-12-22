import {
  computed,
  shallowRef,
  watch,
  type ComputedRef,
  type ShallowRef,
  type WatchSource
} from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'

/**
 * UCommandPalette highlights its first row, scrolling the list to the top,
 * whenever `groups` or `fuse` changes identity. Lists built from live stores
 * rebuild all the time, so a palette takes its rows through one of these:
 *
 * - `useStableGroups`: live rows that only change identity when a row changes.
 * - `useHeldGroups`: a snapshot, for rows whose content itself keeps changing.
 */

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

/** Live palette rows that keep their identity until a row really changes. */
export function useStableGroups<T extends CommandPaletteItem = CommandPaletteItem>(
  build: () => CommandPaletteGroup<T>[]
): ComputedRef<CommandPaletteGroup<T>[]> {
  const keeper = createRowKeeper<T>()
  return computed(() => keeper.keep(build()))
}

/**
 * A snapshot of palette rows: taken when `open` turns on, then again only when
 * a `refreshOn` source changes while open. `ignore` names row fields that may
 * go stale rather than count as a change (e.g. a timestamp).
 */
export function useHeldGroups<T extends CommandPaletteItem = CommandPaletteItem>(opts: {
  open: () => boolean
  refreshOn: WatchSource<unknown>[]
  build: () => CommandPaletteGroup<T>[]
  ignore?: readonly string[]
}): { groups: Readonly<ShallowRef<CommandPaletteGroup<T>[]>>; refresh: () => void } {
  const keeper = createRowKeeper<T>(opts.ignore)
  const groups = shallowRef<CommandPaletteGroup<T>[]>([])

  function refresh(): void {
    groups.value = keeper.keep(opts.build())
  }

  watch(
    opts.open,
    (isOpen) => {
      if (!isOpen) return
      keeper.reset()
      refresh()
    },
    { immediate: true }
  )
  watch(opts.refreshOn, () => {
    if (opts.open()) refresh()
  })

  return { groups, refresh }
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

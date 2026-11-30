import { computed, reactive, ref, type Ref } from 'vue'
import type { ButtonProps } from '@nuxt/ui'

/**
 * State behind `InventoryList` (spec-settings-inventories IN1–IN6): grouping, the filter,
 * collapsible groups and the one open row. Kept out of the SFC so it can be unit-tested.
 */

export interface InventoryItem {
  id: string
}

/** A `UEmpty` (IN4) for the whole list or one group. */
export interface InventoryEmpty {
  icon: string
  title: string
  description?: string
  actions?: ButtonProps[]
}

export interface InventoryGroup<I> {
  id: string
  label?: string
  items: I[]
  /** Collapsible groups start closed unless `open` is set. */
  collapsible?: boolean
  open?: boolean
  /** Shown in place of the rows while an always-listed group has none. */
  empty?: InventoryEmpty
}

/** The filter input appears once the list holds more than this many items. */
export const INVENTORY_FILTER_AT = 6

/** Which body the list shows. An error with rows already loaded keeps showing them. */
export type InventoryView = 'loading' | 'empty' | 'error' | 'list'

export interface InventoryListOptions<T extends InventoryItem> {
  groups: () => InventoryGroup<T>[]
  loading: () => boolean
  error: () => boolean
  /** An `add-row` slot counts as content, so an empty list with one is not "empty". */
  hasAddRow: () => boolean
  expandable: (item: T) => boolean
  drill: () => boolean
  searchText: (item: T) => string
  /** False for a fixed set of rows that isn't a collection (Storage's categories). */
  filterable?: () => boolean
  onOpen: (item: T) => void
}

export function useInventoryList<T extends InventoryItem>(
  opts: InventoryListOptions<T>
): {
  query: Ref<string>
  openId: Ref<string | null>
  total: Ref<number>
  filterable: Ref<boolean>
  view: Ref<InventoryView>
  shownGroups: Ref<InventoryGroup<T>[]>
  noMatches: Ref<boolean>
  groupOpen: (g: InventoryGroup<T>) => boolean
  toggleGroup: (g: InventoryGroup<T>) => void
  select: (item: T) => void
  open: (id: string) => void
  close: () => void
} {
  const query = ref('')
  const openId = ref<string | null>(null)
  const groupState = reactive<Record<string, boolean>>({})

  const total = computed(() => opts.groups().reduce((n, g) => n + g.items.length, 0))
  const filterable = computed(
    () => (opts.filterable?.() ?? true) && total.value > INVENTORY_FILTER_AT
  )
  const activeQuery = computed(() => (filterable.value ? query.value.trim().toLowerCase() : ''))

  const view = computed<InventoryView>(() => {
    if (total.value) return 'list'
    if (opts.loading()) return 'loading'
    // An add row stays usable under a load error (pulling a model starts Ollama).
    if (opts.hasAddRow()) return 'list'
    return opts.error() ? 'error' : 'empty'
  })

  const shownGroups = computed(() => {
    const q = activeQuery.value
    return opts
      .groups()
      .map((g) => ({
        ...g,
        items: q ? g.items.filter((i) => opts.searchText(i).toLowerCase().includes(q)) : g.items
      }))
      .filter((g) => g.items.length || (!q && !g.collapsible))
  })

  const noMatches = computed(
    () => !!activeQuery.value && !shownGroups.value.some((g) => g.items.length)
  )

  // A filter match inside a collapsed group opens it.
  function groupOpen(g: InventoryGroup<T>): boolean {
    if (!g.collapsible || activeQuery.value) return true
    return groupState[g.id] ?? !!g.open
  }
  function toggleGroup(g: InventoryGroup<T>): void {
    groupState[g.id] = !groupOpen(g)
  }

  function select(item: T): void {
    if (opts.drill()) return opts.onOpen(item)
    if (!opts.expandable(item)) return
    openId.value = openId.value === item.id ? null : item.id
  }

  return {
    query,
    openId,
    total,
    filterable,
    view,
    shownGroups,
    noMatches,
    groupOpen,
    toggleGroup,
    select,
    // Opening a row inside a collapsed group opens the group too, so the row is visible.
    open: (id) => {
      const g = opts.groups().find((gr) => gr.items.some((i) => i.id === id))
      if (g?.collapsible) groupState[g.id] = true
      openId.value = id
    },
    close: () => {
      openId.value = null
    }
  }
}

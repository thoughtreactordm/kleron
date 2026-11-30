import { describe, expect, it, vi, type Mock } from 'vitest'
import { ref, type Ref } from 'vue'

import {
  INVENTORY_FILTER_AT,
  useInventoryList,
  type InventoryGroup,
  type InventoryListOptions
} from '../useInventoryList'
import { STATUS_DOT_CLASS, STATUS_DOT_LABEL, STATUS_DOT_STATES } from '../statusDot'

interface Item {
  id: string
  name: string
  editable?: boolean
}

const item = (id: string, editable = true): Item => ({ id, name: `Item ${id}`, editable })

/** A list over reactive inputs, so tests can flip loading/error/groups mid-way. */
function setup(
  over: Partial<InventoryListOptions<Item>> = {},
  groups: InventoryGroup<Item>[] = []
): {
  list: ReturnType<typeof useInventoryList<Item>>
  groups: Ref<InventoryGroup<Item>[]>
  loading: Ref<boolean>
  error: Ref<boolean>
  drill: Ref<boolean>
  onOpen: Mock
} {
  const g = ref(groups)
  const loading = ref(false)
  const error = ref(false)
  const drill = ref(false)
  const onOpen = vi.fn()
  const list = useInventoryList<Item>({
    groups: () => g.value,
    loading: () => loading.value,
    error: () => error.value,
    hasAddRow: () => false,
    expandable: (i) => !!i.editable,
    drill: () => drill.value,
    searchText: (i) => i.name,
    onOpen,
    ...over
  })
  return { list, groups: g, loading, error, drill, onOpen }
}

const many = (prefix: string, n: number): Item[] =>
  Array.from({ length: n }, (_, k) => item(`${prefix}${k}`))

describe('useInventoryList grouping', () => {
  it('counts items across groups', () => {
    const { list } = setup({}, [
      { id: 'a', label: 'A', items: many('a', 2) },
      { id: 'b', label: 'B', items: many('b', 3) }
    ])
    expect(list.total.value).toBe(5)
  })

  it('starts collapsible groups closed unless open is set', () => {
    const closed = { id: 'c', items: many('c', 1), collapsible: true }
    const opened = { id: 'o', items: many('o', 1), collapsible: true, open: true }
    const plain = { id: 'p', items: many('p', 1) }
    const { list } = setup({}, [closed, opened, plain])
    expect(list.groupOpen(closed)).toBe(false)
    expect(list.groupOpen(opened)).toBe(true)
    expect(list.groupOpen(plain)).toBe(true)
    list.toggleGroup(closed)
    expect(list.groupOpen(closed)).toBe(true)
  })

  it('hides an empty collapsible group but keeps an empty plain one', () => {
    const { list } = setup({}, [
      { id: 'p', label: 'Plain', items: [] },
      { id: 'c', label: 'Collapsed', items: [], collapsible: true },
      { id: 'x', items: [item('x')] }
    ])
    expect(list.shownGroups.value.map((g) => g.id)).toEqual(['p', 'x'])
  })
})

describe('useInventoryList filter', () => {
  it(`appears only past ${INVENTORY_FILTER_AT} items`, () => {
    const { list, groups } = setup({}, [{ id: 'a', items: many('a', INVENTORY_FILTER_AT) }])
    expect(list.filterable.value).toBe(false)
    list.query.value = 'a1'
    expect(list.shownGroups.value[0].items).toHaveLength(INVENTORY_FILTER_AT)
    groups.value = [{ id: 'a', items: many('a', INVENTORY_FILTER_AT + 1) }]
    expect(list.filterable.value).toBe(true)
    expect(list.shownGroups.value[0].items.map((i) => i.id)).toEqual(['a1'])
  })

  it('never appears when the list opts out, however long it is', () => {
    const { list } = setup({ filterable: () => false }, [
      { id: 'a', items: many('a', INVENTORY_FILTER_AT + 2) }
    ])
    expect(list.filterable.value).toBe(false)
    list.query.value = 'a1'
    expect(list.shownGroups.value[0].items).toHaveLength(INVENTORY_FILTER_AT + 2)
  })

  it('matches on searchText, case-insensitively, and drops groups with no match', () => {
    const { list } = setup({}, [
      { id: 'a', items: many('alpha', 4) },
      { id: 'b', items: many('beta', 4) }
    ])
    list.query.value = '  ITEM BETA2 '
    expect(list.shownGroups.value.map((g) => g.id)).toEqual(['b'])
    expect(list.shownGroups.value[0].items.map((i) => i.id)).toEqual(['beta2'])
    expect(list.noMatches.value).toBe(false)
    list.query.value = 'nothing'
    expect(list.noMatches.value).toBe(true)
  })

  it('opens a collapsed group while a filter matches inside it, and restores it after', () => {
    const hidden: InventoryGroup<Item> = {
      id: 'more',
      label: 'More',
      items: many('m', 4),
      collapsible: true
    }
    const { list } = setup({}, [{ id: 'main', items: many('x', 4) }, hidden])
    expect(list.groupOpen(hidden)).toBe(false)
    list.query.value = 'item m3'
    const shown = list.shownGroups.value.find((g) => g.id === 'more')!
    expect(list.groupOpen(shown)).toBe(true)
    expect(shown.items.map((i) => i.id)).toEqual(['m3'])
    list.query.value = ''
    expect(list.groupOpen(hidden)).toBe(false)
  })
})

describe('useInventoryList open row', () => {
  it('keeps one row open at a time and toggles it shut', () => {
    const { list } = setup({}, [{ id: 'a', items: many('a', 3) }])
    list.select(item('a0'))
    expect(list.openId.value).toBe('a0')
    list.select(item('a1'))
    expect(list.openId.value).toBe('a1')
    list.select(item('a1'))
    expect(list.openId.value).toBeNull()
  })

  it('ignores rows that are not expandable', () => {
    const fixed = item('f', false)
    const { list, onOpen } = setup({}, [{ id: 'a', items: [fixed] }])
    list.select(fixed)
    expect(list.openId.value).toBeNull()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('open(id) and close() drive the open row, and open(id) opens its collapsed group', () => {
    const g: InventoryGroup<Item> = { id: 'g', items: [item('deep')], collapsible: true }
    const { list } = setup({}, [{ id: 'a', items: [item('a')] }, g])
    list.open('deep')
    expect(list.openId.value).toBe('deep')
    expect(list.groupOpen(g)).toBe(true)
    list.close()
    expect(list.openId.value).toBeNull()
  })

  it('drill mode emits open instead of expanding, even for non-expandable rows', () => {
    const fixed = item('f', false)
    const { list, drill, onOpen } = setup({}, [{ id: 'a', items: [item('a'), fixed] }])
    drill.value = true
    list.select(item('a'))
    list.select(fixed)
    expect(onOpen.mock.calls.map(([i]) => i.id)).toEqual(['a', 'f'])
    expect(list.openId.value).toBeNull()
  })
})

describe('useInventoryList states', () => {
  it('shows skeletons while the first load runs', () => {
    const { list, loading } = setup()
    loading.value = true
    expect(list.view.value).toBe('loading')
  })

  it('shows the empty state once loaded with nothing', () => {
    const { list } = setup({}, [{ id: 'a', items: [] }])
    expect(list.view.value).toBe('empty')
  })

  it('treats an add row as content, so it is never the empty state', () => {
    const { list } = setup({ hasAddRow: () => true }, [{ id: 'a', items: [] }])
    expect(list.view.value).toBe('list')
  })

  it('shows only the error when nothing loaded', () => {
    const { list, error } = setup()
    error.value = true
    expect(list.view.value).toBe('error')
  })

  it('keeps the add row usable under a load error', () => {
    const { list, error } = setup({ hasAddRow: () => true }, [{ id: 'a', items: [] }])
    error.value = true
    expect(list.view.value).toBe('list')
  })

  it('keeps loaded rows through a refresh and through an error', () => {
    const { list, loading, error } = setup({}, [{ id: 'a', items: many('a', 2) }])
    loading.value = true
    expect(list.view.value).toBe('list')
    loading.value = false
    error.value = true
    expect(list.view.value).toBe('list')
    expect(list.total.value).toBe(2)
  })
})

describe('StatusDot states', () => {
  it('defines a class and a word for each of the six states', () => {
    expect(STATUS_DOT_STATES).toEqual(['ok', 'busy', 'idle', 'attention', 'failed', 'off'])
    for (const s of STATUS_DOT_STATES) {
      expect(STATUS_DOT_CLASS[s]).toBeTruthy()
      expect(STATUS_DOT_LABEL[s]).toBeTruthy()
    }
    expect(new Set(Object.values(STATUS_DOT_CLASS)).size).toBe(STATUS_DOT_STATES.length)
  })

  it('pulses only busy, and only when motion is allowed', () => {
    for (const s of STATUS_DOT_STATES) {
      const pulses = STATUS_DOT_CLASS[s].split(' ').filter((c) => c.includes('animate-'))
      expect(pulses).toEqual(s === 'busy' ? ['motion-safe:animate-pulse'] : [])
    }
  })
})

import { type Ref, type ComputedRef, ref, computed, watch } from 'vue'

export interface TypeaheadMenuOptions<T> {
  input: Ref<string>
  trigger: string
  items: Ref<T[]> | ComputedRef<T[]>
  filter: (item: T, query: string) => boolean
  extractQuery: (input: string) => string | null
}

export interface TypeaheadMenuReturn<T> {
  isOpen: ComputedRef<boolean>
  query: ComputedRef<string | null>
  filtered: ComputedRef<T[]>
  selectedIndex: Ref<number>
  onKeydown: (e: KeyboardEvent) => boolean
  select: (index: number) => void
  onSelect: (callback: (item: T) => void) => void
}

export function useTypeaheadMenu<T>(options: TypeaheadMenuOptions<T>): TypeaheadMenuReturn<T> {
  const { input, items, filter, extractQuery } = options

  let selectCallback: ((item: T) => void) | null = null

  const query = computed(() => extractQuery(input.value))

  const isOpen = computed(() => query.value !== null)

  const filtered = computed(() => {
    const q = query.value
    if (q === null) return []
    if (q === '') return items.value
    return items.value.filter((item) => filter(item, q))
  })

  const selectedIndex = ref(0)

  watch(filtered, () => {
    selectedIndex.value = 0
  })

  function select(index: number): void {
    const item = filtered.value[index]
    if (item != null && selectCallback) {
      selectCallback(item)
    }
  }

  function onKeydown(e: KeyboardEvent): boolean {
    if (!isOpen.value || filtered.value.length === 0) return false

    const len = filtered.value.length

    if (e.key === 'ArrowDown') {
      selectedIndex.value = (selectedIndex.value + 1) % len
      return true
    }

    if (e.key === 'ArrowUp') {
      selectedIndex.value = (selectedIndex.value - 1 + len) % len
      return true
    }

    if (e.key === 'Tab' || e.key === 'Enter') {
      select(selectedIndex.value)
      return true
    }

    if (e.key === 'Escape') {
      input.value = ''
      return true
    }

    return false
  }

  function onSelectHandler(callback: (item: T) => void): void {
    selectCallback = callback
  }

  return {
    isOpen,
    query,
    filtered,
    selectedIndex,
    onKeydown,
    select,
    onSelect: onSelectHandler
  }
}

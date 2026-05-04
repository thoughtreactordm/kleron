import { ref, computed, type Ref, type ComputedRef } from 'vue'

// cap prevents unbounded memory growth in long sessions
const MAX_HISTORY_SIZE = 100

interface PromptHistoryReturn {
  addEntry: (text: string) => void
  navigateUp: (currentInput: string) => string | null
  navigateDown: () => string | null
  reset: () => void
  isNavigating: Readonly<Ref<boolean>>
}

export function usePromptHistory(): PromptHistoryReturn {
  const history = ref<string[]>([])
  const index = ref(-1)
  const draft = ref('')

  const isNavigating: ComputedRef<boolean> = computed(() => index.value !== -1)

  function addEntry(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    if (history.value.length > 0 && history.value[history.value.length - 1] === trimmed) return
    history.value.push(trimmed)
    if (history.value.length > MAX_HISTORY_SIZE) {
      history.value.splice(0, history.value.length - MAX_HISTORY_SIZE)
    }
    reset()
  }

  function navigateUp(currentInput: string): string | null {
    if (history.value.length === 0) return null

    if (index.value === -1) {
      draft.value = currentInput
      index.value = history.value.length - 1
      return history.value[index.value]
    }

    if (index.value <= 0) return null

    index.value--
    return history.value[index.value]
  }

  function navigateDown(): string | null {
    if (index.value === -1) return null

    if (index.value >= history.value.length - 1) {
      const stashed = draft.value
      reset()
      return stashed
    }

    index.value++
    return history.value[index.value]
  }

  function reset(): void {
    index.value = -1
    draft.value = ''
  }

  return {
    addEntry,
    navigateUp,
    navigateDown,
    reset,
    isNavigating: computed(() => isNavigating.value)
  }
}

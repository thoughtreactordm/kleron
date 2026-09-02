import { computed, type Ref, type ComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'

// cap prevents unbounded memory growth in long sessions
const MAX_HISTORY_SIZE = 100

interface PromptHistoryReturn {
  addEntry: (text: string) => void
  navigateUp: (currentInput: string) => string | null
  navigateDown: () => string | null
  reset: () => void
  isNavigating: Readonly<Ref<boolean>>
}

/**
 * Prompt-history navigation keyed by conversation. State lives on the chat
 * store's ConversationState so it survives panel unmount/remount.
 */
export function usePromptHistory(convId: () => string | null): PromptHistoryReturn {
  const chat = useChatStore()

  function bucket(): {
    promptHistory: string[]
    promptHistoryIndex: number
    promptHistoryDraft: string
  } {
    return chat.ensureViewState(convId())
  }

  const isNavigating: ComputedRef<boolean> = computed(() => bucket().promptHistoryIndex !== -1)

  function addEntry(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    const s = bucket()
    if (s.promptHistory.length > 0 && s.promptHistory[s.promptHistory.length - 1] === trimmed) {
      reset()
      return
    }
    s.promptHistory.push(trimmed)
    if (s.promptHistory.length > MAX_HISTORY_SIZE) {
      s.promptHistory.splice(0, s.promptHistory.length - MAX_HISTORY_SIZE)
    }
    reset()
  }

  function navigateUp(currentInput: string): string | null {
    const s = bucket()
    if (s.promptHistory.length === 0) return null

    if (s.promptHistoryIndex === -1) {
      s.promptHistoryDraft = currentInput
      s.promptHistoryIndex = s.promptHistory.length - 1
      return s.promptHistory[s.promptHistoryIndex]
    }

    if (s.promptHistoryIndex <= 0) return null

    s.promptHistoryIndex--
    return s.promptHistory[s.promptHistoryIndex]
  }

  function navigateDown(): string | null {
    const s = bucket()
    if (s.promptHistoryIndex === -1) return null

    if (s.promptHistoryIndex >= s.promptHistory.length - 1) {
      const stashed = s.promptHistoryDraft
      reset()
      return stashed
    }

    s.promptHistoryIndex++
    return s.promptHistory[s.promptHistoryIndex]
  }

  function reset(): void {
    const s = bucket()
    s.promptHistoryIndex = -1
    s.promptHistoryDraft = ''
  }

  return {
    addEntry,
    navigateUp,
    navigateDown,
    reset,
    isNavigating: computed(() => isNavigating.value)
  }
}

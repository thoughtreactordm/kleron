import { computed, type Ref, type ComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'

// cap prevents unbounded memory growth in long sessions
const MAX_HISTORY_SIZE = 100

const MIRROR_STYLE_PROPS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'letterSpacing',
  'wordSpacing',
  'lineHeight',
  'tabSize',
  'textIndent',
  'textTransform',
  'wordBreak',
  'overflowWrap'
] as const

/**
 * Measure whether `offset` sits on the first (`'up'`) or last (`'down'`) visual
 * line of a soft-wrapped `<textarea>`. Returns `null` when layout geometry is
 * unavailable (e.g. detached nodes or jsdom), letting callers fall back to the
 * logical-line check.
 */
function isOnVisualEdgeLine(
  el: HTMLTextAreaElement,
  text: string,
  offset: number,
  direction: 'up' | 'down'
): boolean | null {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return null
  }
  const style = window.getComputedStyle(el)
  const padLeft = parseFloat(style.paddingLeft) || 0
  const padRight = parseFloat(style.paddingRight) || 0
  const contentWidth = el.clientWidth - padLeft - padRight
  if (contentWidth <= 0) return null

  const mirror = document.createElement('div')
  mirror.style.position = 'fixed'
  mirror.style.top = '-9999px'
  mirror.style.left = '-9999px'
  mirror.style.visibility = 'hidden'
  mirror.style.pointerEvents = 'none'
  mirror.style.boxSizing = 'content-box'
  mirror.style.width = `${contentWidth}px`
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  for (const prop of MIRROR_STYLE_PROPS) {
    mirror.style[prop] = style[prop]
  }

  // One untouched text node, measured with Ranges. Marker elements spliced in at
  // the caret change the wrapping they measure: a zero-width space is a break
  // opportunity, so mid-word it pulled the word's head back onto the line above
  // and a caret on the second visual line read as the first.
  const node = document.createTextNode(text)
  mirror.append(node)
  document.body.appendChild(mirror)
  try {
    const caretTop = charTop(node, offset)
    const edgeTop = charTop(node, direction === 'up' ? 0 : text.length)
    if (caretTop === null || edgeTop === null) return null
    return Math.abs(caretTop - edgeTop) <= 2
  } finally {
    mirror.remove()
  }
}

/**
 * Top of the visual line the caret at `offset` sits on, read from the character
 * after it. That matches the textarea, which draws a caret at a soft wrap at the
 * start of the next line. At the end of the text, or before a newline (which
 * has no box of its own), the character before the caret stands in.
 */
function charTop(node: Text, offset: number): number | null {
  const text = node.data
  const range = document.createRange()
  const at = (start: number): number | null => {
    if (start < 0 || start >= text.length || text[start] === '\n') return null
    range.setStart(node, start)
    range.setEnd(node, start + 1)
    return range.getClientRects()[0]?.top ?? null
  }
  return at(offset) ?? at(offset - 1)
}

/**
 * Whether pressing ArrowUp (`'up'`) or ArrowDown (`'down'`) in the chat prompt
 * should cycle prompt history instead of moving the caret within the input.
 *
 * Returns true only when the caret (and any active selection) sits on the first
 * logical/visual line for `'up'` or the last logical/visual line for `'down'`.
 */
export function canCyclePromptHistory(
  direction: 'up' | 'down',
  target: EventTarget | null,
  fallbackValue: string
): boolean {
  if (!(target instanceof HTMLTextAreaElement)) {
    return !fallbackValue.includes('\n')
  }

  const text = target.value
  if (text.length === 0) return true

  const start = target.selectionStart ?? 0
  const end = target.selectionEnd ?? start

  if (start !== end && text.slice(start, end).includes('\n')) {
    return false
  }

  if (direction === 'up') {
    if (text.slice(0, end).includes('\n')) return false
    if (end === 0) return true
    return isOnVisualEdgeLine(target, text, end, 'up') ?? true
  }

  if (text.slice(start).includes('\n')) return false
  if (start === text.length) return true
  return isOnVisualEdgeLine(target, text, start, 'down') ?? true
}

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

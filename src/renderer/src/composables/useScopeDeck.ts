import { computed, ref, watch, type ComputedRef } from 'vue'
import type { ShortcutAction } from '@shared/shortcuts'
import { isTextInputTarget, matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { useShortcuts } from './useShortcuts'

/** A Scope Deck's "new" entry, listed under Actions. */
export interface ScopeDeckAction {
  id: string
  label: string
  icon: string
  onSelect: () => void
}

/**
 * The open request a palette command or panel shortcut hands a panel's Scope
 * Deck. Each deck is keyed by its panel instance (`editor:<instanceId>`,
 * `media-2`, …), so a command opens the deck of the one panel it resolved.
 * The Kanban deck keeps its own flag in the kanban store.
 */
const requestedDeck = ref<string | null>(null)

export function requestScopeDeck(deckId: string): void {
  requestedDeck.value = deckId
}

/**
 * Run `open` when this deck is requested. Immediate, so a request made just
 * before the deck mounts (a command that first had to show the panel) still
 * lands.
 */
export function onScopeDeckRequest(deckId: () => string, open: () => void): void {
  watch(
    [requestedDeck, deckId],
    ([requested, id]) => {
      if (!requested || requested !== id) return
      requestedDeck.value = null
      open()
    },
    { immediate: true }
  )
}

const OVERLAY_SELECTOR = '[role="listbox"],[role="menu"],[role="dialog"]'

/**
 * A panel-scoped Scope Deck key (the bare `G` of Artifacts and Media, as on the
 * Kanban): bind `onKeydown` on the panel root. It stands down while typing and
 * while another overlay is open. `hint` is the binding for the deck's footer
 * when it is a single bare key.
 */
export function useScopeDeckKey(
  action: ShortcutAction,
  deckId: () => string
): { onKeydown: (e: KeyboardEvent) => void; hint: ComputedRef<string | undefined> } {
  const { resolve } = useShortcuts()

  const hint = computed(() => {
    const binding = resolve(action)
    return /^[a-z0-9]$/.test(binding) ? binding.toUpperCase() : undefined
  })

  function onKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented || isTextInputTarget(e.target)) return
    if (document.querySelector(OVERLAY_SELECTOR)) return
    const binding = resolve(action)
    if (!binding || !matchesNuxtShortcut(e, binding)) return
    e.preventDefault()
    requestScopeDeck(deckId())
  }

  return { onKeydown, hint }
}

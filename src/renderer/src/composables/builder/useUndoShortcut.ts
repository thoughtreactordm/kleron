// =============================================================================
// Phase X — WS-D — useUndoShortcut
// =============================================================================
// Top-level 'u' keybinding scoped to the BUILD view for post-apply undo via
// git stash pop. Single-level undo in v1 — only the most recent applied
// proposal is undoable. The shortcut is a no-op while the diff modal is open
// (the modal captures 'u' itself as no-op per WS-D spec).
//
// References:
//   - WS-D spec §Architecture → "The `u` undo handler"
//   - Charter §7 step 7 (User can press `u` to undo)
// =============================================================================

import { watch, onScopeDispose } from 'vue'
import { storeToRefs } from 'pinia'
import { useProposalStore } from '@renderer/stores/builder/proposalStore'

/**
 * Installs a document-level keydown listener for 'u' that triggers undo on
 * the most recent applied proposal. The listener is active only when:
 *   - canUndo is true (there's an applied proposal and no busy/staged state)
 *   - The key event target is not an input/textarea (defense in depth)
 *
 * Call inside the BUILD view's setup. Auto-disposes on scope teardown.
 */
export function useUndoShortcut(): void {
  const proposalStore = useProposalStore()
  const { canUndo } = storeToRefs(proposalStore)

  function onKeydown(e: KeyboardEvent): void {
    // Don't intercept when the user is typing in an input
    const tag = (e.target as HTMLElement)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

    // Only fire on bare 'u' — no modifiers
    if (e.key !== 'u' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return

    if (!canUndo.value) return

    e.preventDefault()
    void proposalStore.undo()
  }

  // Only attach the listener when undo is possible to minimize overhead
  let attached = false

  function attach(): void {
    if (!attached) {
      document.addEventListener('keydown', onKeydown, { capture: true })
      attached = true
    }
  }

  function detach(): void {
    if (attached) {
      document.removeEventListener('keydown', onKeydown, { capture: true })
      attached = false
    }
  }

  watch(
    canUndo,
    (can) => {
      if (can) attach()
      else detach()
    },
    { immediate: true }
  )

  onScopeDispose(detach)
}

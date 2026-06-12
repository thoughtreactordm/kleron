import { ref, type Ref } from 'vue'

// ---------------------------------------------------------------------------
// Wiki search popover open-state (singleton)
// ---------------------------------------------------------------------------
// Decouples the trigger (WikiToolbar search button + `wiki:search` command)
// from the popover (WikiSearchPopover.vue, mounted in WikiPanel). B3 fills the
// popover internals; this shared open-state is the seam.
// ---------------------------------------------------------------------------

const open = ref(false)

export function useWikiSearch(): {
  open: Ref<boolean>
  openSearch: () => void
  closeSearch: () => void
} {
  return {
    open,
    openSearch: () => {
      open.value = true
    },
    closeSearch: () => {
      open.value = false
    }
  }
}

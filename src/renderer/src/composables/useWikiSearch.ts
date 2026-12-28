import { ref, type Ref } from 'vue'

// Wiki search popover open state, a singleton. It decouples the trigger (WikiToolbar search button
// and `wiki:search` command) from the popover, which WikiPanel mounts (WikiSearchPopover.vue).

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

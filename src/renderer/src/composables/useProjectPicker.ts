import { ref, type Ref } from 'vue'

/**
 * Shared open-state for the top-bar Project Picker. Kept module-level so the
 * command palette entry and the `ctrl_k ctrl_w` chord can drive the same
 * popover the trigger button toggles, without event plumbing.
 */
const isOpen = ref(false)

export function useProjectPicker(): {
  isProjectPickerOpen: Ref<boolean>
  openProjectPicker: () => void
  toggleProjectPicker: () => void
} {
  return {
    isProjectPickerOpen: isOpen,
    openProjectPicker: () => {
      isOpen.value = true
    },
    toggleProjectPicker: () => {
      isOpen.value = !isOpen.value
    }
  }
}

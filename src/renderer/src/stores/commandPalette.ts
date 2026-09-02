import { defineStore } from 'pinia'
import { ref } from 'vue'

// ---------------------------------------------------------------------------
// Command palette store
// ---------------------------------------------------------------------------
// Open state + mode for the command palette. Lifted out of App.vue's local refs
// so other surfaces (e.g. the feature tour) can open it programmatically.
// ---------------------------------------------------------------------------

export type CommandPaletteMode =
  | 'file'
  | 'command'
  | 'terminal'
  | 'chat'
  | 'wiki'
  | 'kanban'
  | 'artifact'

export const useCommandPaletteStore = defineStore('commandPalette', () => {
  const isOpen = ref(false)
  const mode = ref<CommandPaletteMode>('file')

  function open(m: CommandPaletteMode = 'command'): void {
    mode.value = m
    isOpen.value = true
  }

  function close(): void {
    isOpen.value = false
  }

  return { isOpen, mode, open, close }
})

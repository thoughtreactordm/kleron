import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

// Open state and mode for the command palette. Kept in the store rather than App.vue so other
// surfaces, such as the feature tour, can open it programmatically.

export type CommandPaletteMode =
  'file' | 'command' | 'terminal' | 'chat' | 'wiki' | 'kanban' | 'artifact'

export const useCommandPaletteStore = defineStore('commandPalette', () => {
  const isOpen = ref(false)
  const mode = ref<CommandPaletteMode>('file')
  const pendingGitCommand = ref<string | null>(null)

  // A git sub-phase request lasts one palette session.
  watch(isOpen, (open) => {
    if (!open) pendingGitCommand.value = null
  })

  function open(m: CommandPaletteMode = 'command'): void {
    mode.value = m
    isOpen.value = true
  }

  /** Open command mode directly into a git input/confirm sub-phase (e.g. from a shortcut). */
  function openGitCommand(commandId: string): void {
    pendingGitCommand.value = commandId
    open('command')
  }

  function close(): void {
    isOpen.value = false
  }

  return { isOpen, mode, pendingGitCommand, open, openGitCommand, close }
})

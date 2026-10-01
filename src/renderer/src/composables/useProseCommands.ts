import { useCommandRegistry } from './useCommandRegistry'
import { useProseStore } from '@renderer/stores/prose'

/**
 * Wire the palette-only Prose commands. The source-mode toggle also has a
 * panel-scoped key binding handled inside `ProsePanel.vue`; here it acts on the
 * active tab from anywhere.
 */
export function useProseCommands(): void {
  const proseStore = useProseStore()
  const { registerAction } = useCommandRegistry()

  registerAction('prose:toggle-source', () => {
    const id = proseStore.activeTabId
    if (id) proseStore.toggleMode(id)
  })
}

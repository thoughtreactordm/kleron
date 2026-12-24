import { useShortcuts } from './useShortcuts'
import { useCommandPaletteStore, type CommandPaletteMode } from '@renderer/stores/commandPalette'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import type { ShortcutAction } from '@shared/shortcuts'

/**
 * Command-palette open shortcuts, shared so the main window and every pop-out bind the same keys.
 * Returns `handleKeydown(e)`, which opens the palette in the matching mode and reports whether it
 * consumed the event. Other shortcuts stay in App.vue.
 */
export const COMMAND_PALETTE_MODES: ReadonlyArray<readonly [ShortcutAction, CommandPaletteMode]> = [
  ['commandPalette.toggle', 'command'],
  ['commandPalette.fileSearch', 'file'],
  ['commandPalette.terminalRun', 'terminal'],
  ['commandPalette.chatRun', 'chat'],
  ['commandPalette.f1', 'command']
]

export function useCommandPaletteShortcuts(): {
  handleKeydown: (e: KeyboardEvent) => boolean
} {
  const { resolve } = useShortcuts()
  const palette = useCommandPaletteStore()

  function handleKeydown(e: KeyboardEvent): boolean {
    for (const [action, mode] of COMMAND_PALETTE_MODES) {
      const key = resolve(action)
      if (key && matchesNuxtShortcut(e, key)) {
        e.preventDefault()
        e.stopPropagation()
        palette.open(mode)
        return true
      }
    }
    return false
  }

  return { handleKeydown }
}

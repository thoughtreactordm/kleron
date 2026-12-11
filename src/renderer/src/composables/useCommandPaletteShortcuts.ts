import { useShortcuts } from './useShortcuts'
import { useCommandPaletteStore, type CommandPaletteMode } from '@renderer/stores/commandPalette'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import type { ShortcutAction } from '@shared/shortcuts'

/**
 * Command-palette open shortcuts, in one place so the main window and every
 * pop-out register the exact same bindings (a second copy would drift).
 *
 * These are the only genuinely-global shortcuts in `App.vue` — a palette is
 * meaningful in any window. The rest of `App.vue`'s capture-phase shortcuts are
 * layout- or main-session-specific (panel toggles, presets, chat/editor)
 * and stay there.
 *
 * Returns a `handleKeydown(e)` that opens the palette in the matching mode and
 * returns whether it consumed the event. The main window calls it inline at the
 * top of its own capture-phase handler (preserving ordering against the rest of
 * its shortcuts); `PopoutShell` registers it as a standalone capture listener.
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

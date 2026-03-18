import { ref, type Ref } from 'vue'
import { COMMAND_SEED, type Command } from '@shared/commands'
import { useShortcuts } from './useShortcuts'

/**
 * Reactive command registry.
 *
 * Initialises from the static COMMAND_SEED, resolves shortcuts via
 * useShortcuts(), and exposes a `registerAction` function so callers
 * (App.vue, menu handlers) can wire real actions in at runtime.
 *
 * Usage:
 * ```ts
 * const { commands, registerAction } = useCommandRegistry()
 * registerAction('file:open', () => openProject())
 * ```
 */
export function useCommandRegistry(): {
  commands: Ref<Command[]>
  registerAction: (id: string, action: () => void) => void
  refreshShortcuts: () => void
} {
  const { resolve } = useShortcuts()

  const commands = ref<Command[]>(
    COMMAND_SEED.map((seed) => ({
      ...seed,
      shortcut: undefined,
      action: () => {}
    }))
  )

  // Merge resolved shortcuts into the command list. Called once on init and
  // can be called again after settings change to refresh bindings.
  function refreshShortcuts(): void {
    for (const cmd of commands.value) {
      // Only known ShortcutAction IDs will resolve; others return empty string.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const key = resolve(cmd.id as any)
      cmd.shortcut = key || undefined
    }
  }

  refreshShortcuts()

  /**
   * Wire a live action handler for the given command id.
   * Safe to call multiple times — later calls overwrite earlier ones.
   */
  function registerAction(id: string, action: () => void): void {
    const cmd = commands.value.find((c) => c.id === id)
    if (cmd) {
      cmd.action = action
    }
  }

  return {
    commands,
    registerAction,
    refreshShortcuts
  }
}

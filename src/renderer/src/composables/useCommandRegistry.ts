import { ref, watchEffect, effectScope, type Ref } from 'vue'
import {
  COMMAND_SEED,
  COMMAND_SHORTCUT_MAP,
  type Command,
  type CommandSeed
} from '@shared/commands'
import { useShortcuts } from './useShortcuts'
import type { ShortcutAction } from '@shared/shortcuts'

// Module-level singleton so all consumers share the same command list.
let _commands: Ref<Command[]> | null = null
let _resolve: ((action: ShortcutAction) => string) | null = null

function refreshShortcutsInternal(): void {
  if (!_commands || !_resolve) return
  for (const cmd of _commands.value) {
    const action = COMMAND_SHORTCUT_MAP[cmd.id]
    const key = action ? _resolve(action) : ''
    cmd.shortcut = key || undefined
  }
}

function ensureInit(): Ref<Command[]> {
  if (!_commands) {
    const { resolve } = useShortcuts()
    _resolve = resolve

    _commands = ref<Command[]>(
      COMMAND_SEED.map((seed) => ({
        ...seed,
        shortcut: undefined,
        action: () => {}
      }))
    )

    // Run immediately, then re-run whenever settings.shortcuts changes.
    // Detached scope survives component unmounts — correct for a module singleton.
    const scope = effectScope(true)
    scope.run(() => {
      watchEffect(() => refreshShortcutsInternal())
    })
  }
  return _commands
}

/**
 * Reactive command registry (singleton).
 *
 * Initialises from the static COMMAND_SEED, resolves shortcuts via
 * useShortcuts(), and exposes helpers to wire actions and add new commands.
 */
export function useCommandRegistry(): {
  commands: Ref<Command[]>
  registerAction: (id: string, action: () => void) => void
  registerCommand: (seed: CommandSeed, action: () => void) => void
  refreshShortcuts: () => void
} {
  const commands = ensureInit()

  function refreshShortcuts(): void {
    refreshShortcutsInternal()
  }

  function registerAction(id: string, action: () => void): void {
    const cmd = commands.value.find((c) => c.id === id)
    if (cmd) {
      cmd.action = action
    }
  }

  /**
   * Add a new command at runtime (not from the menu schema).
   * If a command with the same id already exists, its action is updated.
   */
  function registerCommand(seed: CommandSeed, action: () => void): void {
    const existing = commands.value.find((c) => c.id === seed.id)
    if (existing) {
      existing.action = action
      return
    }
    const shortcutAction = COMMAND_SHORTCUT_MAP[seed.id]
    const shortcut = shortcutAction && _resolve ? _resolve(shortcutAction) || undefined : undefined
    commands.value.push({
      ...seed,
      shortcut,
      action
    })
  }

  return {
    commands,
    registerAction,
    registerCommand,
    refreshShortcuts
  }
}

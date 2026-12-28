import { ref, watchEffect, effectScope, type Ref } from 'vue'
import {
  COMMAND_SEED,
  COMMAND_SHORTCUT_MAP,
  type Command,
  type CommandSeed
} from '@shared/commands'
import { useShortcuts } from './useShortcuts'
import type { ShortcutAction } from '@shared/shortcuts'

/** A runtime command seed, optionally carrying its own display binding. */
export type RegisterableCommand = CommandSeed & { shortcut?: string }

// Module-level singleton so all consumers share the same command list.
let _commands: Ref<Command[]> | null = null
let _resolve: ((action: ShortcutAction) => string) | null = null

// Bindings owned by a subsystem rather than by `settings.shortcuts`, such as an editor's
// CodeMirror keybinding. Held separately so the refresh restores them instead of blanking them
// whenever shortcut settings change.
const _staticShortcuts = new Map<string, string>()

function shortcutFor(id: string): string | undefined {
  const action = COMMAND_SHORTCUT_MAP[id]
  const key = action && _resolve ? _resolve(action) : ''
  return key || _staticShortcuts.get(id) || undefined
}

function refreshShortcutsInternal(): void {
  if (!_commands || !_resolve) return
  for (const cmd of _commands.value) {
    cmd.shortcut = shortcutFor(cmd.id)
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
  registerCommand: (seed: RegisterableCommand, action: () => void) => void
  unregisterCommand: (id: string) => void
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
   * Add a command at runtime, or update the action of an existing command with the same id. A
   * `shortcut` on the seed is a subsystem-owned binding, shown as the display hint when the
   * command has no `COMMAND_SHORTCUT_MAP` entry the user can rebind.
   */
  function registerCommand(seed: RegisterableCommand, action: () => void): void {
    const { shortcut: staticShortcut, ...rest } = seed
    if (staticShortcut) _staticShortcuts.set(seed.id, staticShortcut)

    const existing = commands.value.find((c) => c.id === seed.id)
    if (existing) {
      Object.assign(existing, rest, {
        shortcut: shortcutFor(seed.id),
        action
      })
      return
    }
    commands.value.push({
      ...rest,
      shortcut: shortcutFor(seed.id),
      action
    })
  }

  /** Remove a command added with `registerCommand` (e.g. for a removed widget). */
  function unregisterCommand(id: string): void {
    const index = commands.value.findIndex((c) => c.id === id)
    if (index !== -1) commands.value.splice(index, 1)
    _staticShortcuts.delete(id)
  }

  return {
    commands,
    registerAction,
    registerCommand,
    unregisterCommand,
    refreshShortcuts
  }
}

/**
 * Command registry — shared type definitions and static seed data.
 *
 * The seed is derived from the menu schema so every menu action is also
 * reachable via the command palette. Actions are intentionally absent here
 * (shared code has no access to renderer APIs); `useCommandRegistry` fills
 * them in at runtime.
 */

import { menuSchema, type MenuActionId } from './menuSchema'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CommandCategory = 'Navigation' | 'File' | 'View' | 'Git' | 'Terminal' | 'Settings'

export interface Command {
  id: string
  label: string
  category: CommandCategory
  /** Resolved key string in Nuxt UI format (e.g. `ctrl_shift_p`). Populated by useCommandRegistry. */
  shortcut?: string
  /** Callable handler. Populated by useCommandRegistry; no-op until registered. */
  action: () => void
  icon?: string
}

/** Static command shape before actions are wired in by the renderer. */
export type CommandSeed = Omit<Command, 'action' | 'shortcut'>

// ---------------------------------------------------------------------------
// Menu action → category mapping
// ---------------------------------------------------------------------------

const MENU_ACTION_CATEGORY: Record<MenuActionId, CommandCategory> = {
  'file:new': 'File',
  'file:open': 'File',
  'file:openRecent': 'File',
  'file:save': 'File',
  'file:saveAs': 'File',
  'file:close': 'File',
  'edit:undo': 'File',
  'edit:redo': 'File',
  'edit:cut': 'File',
  'edit:copy': 'File',
  'edit:paste': 'File',
  'view:explorer': 'View',
  'view:timeline': 'View',
  'view:terminal': 'Terminal',
  'view:markdown': 'View',
  'view:settings': 'Settings',
  'go:back': 'Navigation',
  'go:forward': 'Navigation',
  'go:file': 'Navigation',
  'help:about': 'Settings',
  'help:openSource': 'Settings'
}

const MENU_ACTION_ICON: Partial<Record<MenuActionId, string>> = {
  'file:new': 'i-heroicons-document-plus',
  'file:open': 'i-heroicons-folder-open',
  'file:save': 'i-heroicons-arrow-down-tray',
  'file:close': 'i-heroicons-x-circle',
  'edit:undo': 'i-heroicons-arrow-uturn-left',
  'edit:redo': 'i-heroicons-arrow-uturn-right',
  'edit:cut': 'i-heroicons-scissors',
  'edit:copy': 'i-heroicons-document-duplicate',
  'edit:paste': 'i-heroicons-clipboard',
  'view:explorer': 'i-heroicons-folder',
  'view:timeline': 'i-lucide-activity',
  'view:terminal': 'i-heroicons-command-line',
  'view:settings': 'i-heroicons-cog-6-tooth',
  'go:back': 'i-heroicons-arrow-left',
  'go:forward': 'i-heroicons-arrow-right',
  'go:file': 'i-heroicons-magnifying-glass',
  'help:about': 'i-heroicons-information-circle'
}

// ---------------------------------------------------------------------------
// Static seed registry — one entry per menu leaf
// ---------------------------------------------------------------------------

function buildCommandSeed(): CommandSeed[] {
  const seeds: CommandSeed[] = []

  for (const group of menuSchema) {
    for (const section of group.sections) {
      for (const leaf of section) {
        seeds.push({
          id: leaf.action,
          label: leaf.label,
          category: MENU_ACTION_CATEGORY[leaf.action],
          icon: MENU_ACTION_ICON[leaf.action]
        })
      }
    }
  }

  return seeds
}

export const COMMAND_SEED: CommandSeed[] = buildCommandSeed()

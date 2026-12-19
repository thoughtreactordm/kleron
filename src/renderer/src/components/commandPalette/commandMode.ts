import { computed } from 'vue'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { bindingToKbds } from '@renderer/composables/useShortcuts'
import { useLayoutStore } from '@renderer/stores/layout'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import { CATEGORY_ORDER, type Command, type CommandCategory } from '@shared/commands'
import { getRecents, pushRecent } from './recents'
import type { GitMode } from './gitMode'
import type { PaletteContext, PaletteGroup, PaletteItem } from './types'

export interface CommandMode {
  groups: (query: string) => PaletteGroup[]
}

/**
 * `>` — the command registry. Git commands that need input/confirmation enter
 * the in-palette git sub-phase and keep the palette open; everything else runs
 * its action and closes.
 */
export function useCommandMode(ctx: PaletteContext, git: GitMode): CommandMode {
  const { commands } = useCommandRegistry()
  const layoutStore = useLayoutStore()
  // Commands for turned-off panels and Editor Mode aren't offered (WS24-2/3).
  const offeredCommands = computed(() =>
    commands.value.filter((cmd) => layoutStore.isCommandOffered(cmd.id))
  )

  function run(cmd: Command): void {
    pushRecent(ctx.projectPath(), 'command', cmd.id)
    // No command's action is wired in a pop-out, and the git sub-phases collect
    // input against a git panel the pop-out lacks — run every command in the main
    // window, where it (and any follow-up UI it opens) is fully wired.
    if (ctx.isPopout) {
      ctx.dispatchToMain({ kind: 'command', commandId: cmd.id })
      ctx.close()
      return
    }
    if (git.handles(cmd.id)) {
      git.enter(cmd.id)
      return
    }
    cmd.action()
    ctx.close({ handOffFocus: cmd.handsOffFocus })
  }

  function commandItem(cmd: Command, id: string): PaletteItem {
    return {
      id,
      label: cmd.label,
      icon: cmd.icon,
      kbds: cmd.shortcut ? bindingToKbds(cmd.shortcut) : undefined,
      onSelect: () => run(cmd)
    }
  }

  function groups(rawQuery: string): PaletteGroup[] {
    const query = rawQuery.toLowerCase()

    const scored = offeredCommands.value
      .map((cmd) => {
        const labelScore = fuzzyScore(query, cmd.label)
        const aliasScore = cmd.aliases?.length
          ? Math.max(...cmd.aliases.map((a) => fuzzyScore(query, a))) * 0.9
          : 0
        const catScore = fuzzyScore(query, cmd.category) * 0.5
        return { cmd, score: Math.max(labelScore, aliasScore, catScore) }
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)

    const byCategory = new Map<CommandCategory, typeof scored>()
    for (const item of scored) {
      const cat = item.cmd.category
      let bucket = byCategory.get(cat)
      if (!bucket) {
        bucket = []
        byCategory.set(cat, bucket)
      }
      bucket.push(item)
    }

    const result: PaletteGroup[] = []

    // Show recent commands when query is empty
    if (!query) {
      const cmdMap = new Map(offeredCommands.value.map((c) => [c.id, c]))
      const recentItems = getRecents(ctx.projectPath(), 'command')
        .map((id) => cmdMap.get(id))
        .filter((c) => c != null)
      if (recentItems.length) {
        result.push({
          id: 'recent-commands',
          label: 'Recent',
          ignoreFilter: true,
          items: recentItems.map((cmd) => commandItem(cmd, `recent-${cmd.id}`))
        })
      }
    }

    for (const cat of CATEGORY_ORDER) {
      const bucket = byCategory.get(cat)
      if (!bucket?.length) continue
      result.push({
        id: `category-${cat.toLowerCase()}`,
        label: cat,
        ignoreFilter: true,
        items: bucket.map(({ cmd }) => commandItem(cmd, cmd.id))
      })
    }

    return result
  }

  return { groups }
}

import { useTerminalStore } from '@renderer/stores/terminal'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useLayoutStore } from '@renderer/stores/layout'
import { getRecents, pushRecent } from './recents'
import type { PaletteContext, PaletteGroup } from './types'

export interface TerminalMode {
  /** Run a command in a new terminal tab (Enter, or a recent). */
  run: (command: string) => void
  groups: (query: string) => PaletteGroup[]
}

/** `!` — run a shell command in a new terminal. */
export function useTerminalMode(ctx: PaletteContext): TerminalMode {
  const terminalStore = useTerminalStore()
  const workspaceStore = useWorkspaceStore()
  const layoutStore = useLayoutStore()

  function run(command: string): void {
    const projectPath = ctx.projectPath() ?? ''
    pushRecent(projectPath || undefined, 'terminal', command)

    // Local in a terminal pop-out (its own per-window terminal store shows the
    // tab); otherwise there's no terminal here to run in, so route to the main
    // window.
    if (ctx.isPopout && ctx.popoutHost !== 'terminal') {
      ctx.dispatchToMain({ kind: 'terminal', command })
      ctx.close()
      return
    }

    // New terminals default to the active repo (WS19-13).
    terminalStore.openTab({ cwd: workspaceStore.activeRepoPath ?? projectPath, command })
    layoutStore.ensurePanel(terminalStore.activeGroupId ?? 'terminal')

    ctx.close()
  }

  function groups(query: string): PaletteGroup[] {
    if (query.trim()) return []
    const recentCmds = getRecents(ctx.projectPath(), 'terminal')
    if (!recentCmds.length) return []
    return [
      {
        id: 'recent-terminal',
        label: 'Recent',
        ignoreFilter: true,
        items: recentCmds.map((cmd) => ({
          id: `recent-term-${cmd}`,
          label: cmd,
          icon: 'i-tabler-terminal-2',
          onSelect: () => run(cmd)
        }))
      }
    ]
  }

  return { run, groups }
}

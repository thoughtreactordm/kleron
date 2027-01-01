import { startStartupSpan } from '@renderer/diagnostics/install'
import { useCodeStore } from '@renderer/stores/code'
import { useCommandRegistry } from '../useCommandRegistry'
import { useEditorPanel } from '../useEditorPanel'

/**
 * Bridges `EDITOR_COMMANDS` into the palette as `Editor` commands, with keybindings as shortcut
 * hints, dispatched through `codeStore.runEditorCommand`. CodeMirror stays out of the boot chunk,
 * so the bridge loads once the shell is idle.
 */
export function useEditorCommands(): void {
  const codeStore = useCodeStore()
  const { registerCommand } = useCommandRegistry()

  const install = async (): Promise<void> => {
    const [{ EDITOR_COMMANDS }, { setNavigationHost }] = await Promise.all([
      import('@renderer/codemirror/commandRegistry'),
      import('@renderer/codemirror')
    ])

    // The LSP navigation commands cannot import `useEditorPanel` themselves, since it reaches
    // `stores/code`, which the editor modules bind into. The dependency is installed here instead,
    // through `setNavigationHost`, to break that cycle.
    setNavigationHost({
      // openFile reports its own failures; the host only needs to know it finished.
      openLocation: async (path, line, column) => {
        await useEditorPanel().openFile(path, { pin: true, line, column })
      }
    })

    for (const command of EDITOR_COMMANDS) {
      // Deferred a frame on purpose: the palette runs `action()` and then closes, handing focus
      // back to whatever held it before, which would undo the view focus these commands need.
      // Running after the teardown frame lets the editor keep focus.
      const run = (): void => {
        requestAnimationFrame(() => {
          codeStore.runEditorCommand(command.id)
        })
      }

      registerCommand(
        {
          id: MENU_ID_BY_COMMAND[command.id] ?? command.id,
          label: command.label,
          category: 'Editor',
          icon: command.icon
        },
        run
      )
    }
  }

  requestIdleCallback(
    () => {
      // Loading CodeMirror can block the window for a while, and a packaged build's slow frames
      // carry no script names, so this span is what names it.
      const endSpan = startStartupSpan('editor.commands')
      install()
        .catch((err) => {
          console.error('[editor] could not load the editor command palette entries', err)
        })
        .finally(endSpan)
    },
    { timeout: 3000 }
  )
}

/**
 * Go-menu action id → registry command id. The menu schema owns these ids, so
 * they keep their `go:` namespace; `TopMenu` and the app-level shortcut
 * handlers in `App.vue` dispatch through this map.
 */
export const EDITOR_NAV_COMMANDS = {
  'go:definition': 'editor.goToDefinition',
  'go:references': 'editor.goToReferences',
  'go:symbol': 'editor.goToSymbol',
  'go:line': 'editor.gotoLine'
} as const

export const EDITOR_EDIT_COMMANDS = {
  'edit:find': 'editor.find',
  'edit:replace': 'editor.replace'
} as const

/**
 * The palette is already seeded with these menu ids, so registering under them updates that entry
 * instead of adding a duplicate.
 */
const MENU_ID_BY_COMMAND: Record<string, string> = Object.fromEntries(
  [...Object.entries(EDITOR_NAV_COMMANDS), ...Object.entries(EDITOR_EDIT_COMMANDS)].map(
    ([menuId, commandId]) => [commandId, menuId]
  )
)

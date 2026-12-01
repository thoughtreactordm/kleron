import { useCodeStore } from '@renderer/stores/code'
import { useCommandRegistry } from '../useCommandRegistry'
import { useEditorPanel } from '../useEditorPanel'

/**
 * Bridge the CodeMirror command registry into the app command palette.
 *
 * Every entry in `EDITOR_COMMANDS` becomes a palette command in the `Editor`
 * category, carrying its keybinding as a shortcut hint, and dispatches through
 * `codeStore.runEditorCommand` against the focused view. Adding a command to
 * the registry is therefore enough to make it searchable — there is no second
 * list to keep in sync, which is what the previous engine's `getSupportedActions()`
 * introspection used to buy us.
 *
 * The four `go:*` commands register under their menu-schema id rather than their
 * registry id, because the Go menu already seeds those into the palette;
 * `registerCommand` updates the existing entry in place, so they gain an action
 * and a shortcut hint without turning into duplicates.
 *
 * The registry imports CodeMirror, which stays out of the boot chunk
 * (spec-codebase-hardening D6), so the bridge loads once the shell is idle. A
 * command can only act on an open editor, and opening one loads the same
 * module, so nothing runs against a half-installed bridge.
 *
 * Call once at app init, alongside the other command composables.
 */
export function useEditorCommands(): void {
  const codeStore = useCodeStore()
  const { registerCommand } = useCommandRegistry()

  const install = async (): Promise<void> => {
    const [{ EDITOR_COMMANDS, editorCommandBinding }, { setNavigationHost }] = await Promise.all([
      import('@renderer/codemirror/commandRegistry'),
      import('@renderer/codemirror')
    ])

    // Teach the LSP navigation commands how to open a file they do not own. They
    // cannot import `useEditorPanel` themselves — it reaches `stores/code`, which
    // the editor modules bind into — so the dependency is installed from here
    // instead, the same shape the previous engine's editor-opener hook used to
    // break the identical cycle.
    setNavigationHost({
      // openFile reports its own failures; the host only needs to know it finished.
      openLocation: async (path, line, column) => {
        await useEditorPanel().openFile(path, { pin: true, line, column })
      }
    })

    for (const command of EDITOR_COMMANDS) {
      // Deferred a frame on purpose. The palette runs `action()` and *then*
      // closes, and closing hands focus back to whatever held it before the
      // palette opened — which would undo the view focus these commands depend
      // on, and steal focus from the panel `gotoLine` opens. Running after the
      // teardown frame lets the editor keep what it takes.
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
          icon: command.icon,
          shortcut: editorCommandBinding(command)
        },
        run
      )
    }
  }

  requestIdleCallback(
    () => {
      install().catch((err) => {
        console.error('[editor] could not load the editor command palette entries', err)
      })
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

export type EditorNavMenuId = keyof typeof EDITOR_NAV_COMMANDS

/** Same idea for the Edit menu's find/replace leaves. */
export const EDITOR_EDIT_COMMANDS = {
  'edit:find': 'editor.find',
  'edit:replace': 'editor.replace'
} as const

export type EditorEditMenuId = keyof typeof EDITOR_EDIT_COMMANDS

const MENU_ID_BY_COMMAND: Record<string, string> = Object.fromEntries(
  [...Object.entries(EDITOR_NAV_COMMANDS), ...Object.entries(EDITOR_EDIT_COMMANDS)].map(
    ([menuId, commandId]) => [commandId, menuId]
  )
)

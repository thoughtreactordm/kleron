import { useCodeStore } from '@renderer/stores/code'
import { EDITOR_NAV_ACTIONS } from '@renderer/monaco/editorNavActions'
import { useCommandRegistry } from './useCommandRegistry'

/**
 * Wire the editor code-navigation commands (Go to Definition / References /
 * Symbol / Line) so the command palette entries actually run. Each dispatches
 * the corresponding built-in Monaco action against the active editor.
 *
 * The same `go:*` ids are handled by TopMenu's actionHandlers for menu-bar
 * clicks; this composable covers the command-palette path. Call once at app
 * init, alongside the other command composables.
 */
export function useEditorCommands(): void {
  const codeStore = useCodeStore()
  const { registerAction } = useCommandRegistry()

  for (const [menuId, monacoActionId] of Object.entries(EDITOR_NAV_ACTIONS)) {
    registerAction(menuId, () => codeStore.runEditorAction(monacoActionId))
  }
}

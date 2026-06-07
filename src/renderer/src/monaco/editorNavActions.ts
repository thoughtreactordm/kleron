/**
 * Maps the app's `go:*` navigation menu/command ids to the built-in Monaco
 * editor action ids they trigger. Shared by:
 *   - useEditorCommands (palette command actions)
 *   - TopMenu (menu-bar click handlers)
 *   - CommandPalette (dedupe — these ids are surfaced explicitly, so they are
 *     filtered out of the dynamic getSupportedActions list to avoid doubles)
 *
 * These Monaco actions also carry default editor keybindings (F12, Shift+F12,
 * Ctrl+Shift+O, Ctrl+G), which we mirror in the Go menu for discoverability.
 */
export const EDITOR_NAV_ACTIONS = {
  'go:definition': 'editor.action.revealDefinition',
  'go:references': 'editor.action.goToReferences',
  'go:symbol': 'editor.action.quickOutline',
  'go:line': 'editor.action.gotoLine'
} as const

export type EditorNavMenuId = keyof typeof EDITOR_NAV_ACTIONS

/** Monaco action ids surfaced explicitly, excluded from the palette's dynamic list. */
export const SURFACED_EDITOR_ACTION_IDS = new Set<string>(Object.values(EDITOR_NAV_ACTIONS))

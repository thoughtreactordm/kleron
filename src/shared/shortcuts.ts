// ---------------------------------------------------------------------------
// Shared Shortcut Registry — single source of truth for all action bindings
// ---------------------------------------------------------------------------

/** Union of all registered shortcut action IDs. */
export type ShortcutAction =
  | 'terminal.toggle'
  | 'fileExplorer.toggle'
  | 'fileExplorer.toggleAlt'
  | 'timeline.toggle'
  | 'project.open'
  | 'project.openAlt'
  | 'settings.toggle'
  | 'commandPalette.toggle'
  | 'commandPalette.fileSearch'
  | 'commandPalette.terminalRun'
  | 'builder.picker.toggle'
  | 'contextCards.clearAll'

/**
 * Default key bindings in Nuxt UI defineShortcuts format (underscore-separated).
 * User overrides are stored in settings.shortcuts.* using the same format.
 * An empty string override means the shortcut is unbound.
 */
export const SHORTCUT_DEFAULTS: Record<ShortcutAction, string> = {
  'terminal.toggle': 'ctrl_`',
  'fileExplorer.toggle': 'ctrl_b',
  'fileExplorer.toggleAlt': 'ctrl_shift_e',
  'timeline.toggle': 'ctrl_shift_t',
  'project.open': 'ctrl_o',
  'project.openAlt': 'ctrl_shift_n',
  'settings.toggle': 'ctrl_,',
  'commandPalette.toggle': 'ctrl_shift_p',
  'commandPalette.fileSearch': 'ctrl_p',
  'commandPalette.terminalRun': 'ctrl_alt_p',
  // Builder-mode element picker. WS-C OQ-1 resolved to Ctrl+I (mnemonic:
  // Inspect). Scoped to the BUILD view — registered by Build.vue / PickerHud.
  'builder.picker.toggle': 'ctrl_i',
  // Dismiss all pinned context cards from the strip.
  'contextCards.clearAll': 'ctrl_shift_backspace'
}

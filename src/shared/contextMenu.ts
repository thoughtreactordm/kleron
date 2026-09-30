/**
 * Edit context menu (WS12-1). Main forwards Chromium's `context-menu` params
 * so the renderer can draw the menu in Nuxt UI; the actions run back in main
 * as Chromium edit commands. Only the fields the menu uses cross the bridge.
 * The top Edit menu (WS12-2) runs the same commands.
 */

/** Chromium edit commands; the names double as Electron menu roles. */
export type EditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'

export interface EditContextMenuParams {
  isEditable: boolean
  /** Empty when the word under the cursor is spelled correctly. */
  misspelledWord: string
  dictionarySuggestions: string[]
  canCut: boolean
  canCopy: boolean
  canPaste: boolean
}

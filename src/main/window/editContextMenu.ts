import type { WebContents } from 'electron'
import type { EditContextMenuParams } from '@shared/contextMenu'

/**
 * Forward right-clicks to the renderer, which draws the menu (WS12-1). Chromium
 * only raises `context-menu` when no DOM handler cancelled the event, so
 * component-level UContextMenus keep priority without any coordination here.
 * Subframes are skipped: their coordinates and focus don't belong to the app.
 */
export function forwardEditContextMenu(wc: WebContents): void {
  wc.on('context-menu', (_event, params) => {
    if (params.frame?.parent) return
    const payload: EditContextMenuParams = {
      isEditable: params.isEditable,
      misspelledWord: params.misspelledWord,
      dictionarySuggestions: params.dictionarySuggestions,
      canCut: params.editFlags.canCut,
      canCopy: params.editFlags.canCopy,
      canPaste: params.editFlags.canPaste
    }
    wc.send('contextMenu:show', payload)
  })
}

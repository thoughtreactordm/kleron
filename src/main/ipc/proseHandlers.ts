import { ipcMain } from 'electron'
import { PROSE_CONTEXT_DOC_LIMIT, type ProseImageSource, type ProseRef } from '../../shared/prose'
import { proseConfigService } from '../services/ProseConfigService'

/** Register the Prose navigator channels backed by `.kleron/prose.json` (WS27-2). */
export function registerProseHandlers(): void {
  ipcMain.handle('prose:get-config', () => proseConfigService.getState())

  ipcMain.handle('prose:pin', (_event, ref: ProseRef, label?: string) =>
    proseConfigService.pin(ref, label)
  )

  ipcMain.handle('prose:unpin', (_event, pinId: string) => proseConfigService.unpin(pinId))

  ipcMain.handle('prose:set-pin-label', (_event, pinId: string, label: string | null) =>
    proseConfigService.setPinLabel(pinId, label)
  )

  ipcMain.handle('prose:set-favorite', (_event, ref: ProseRef, favorite: boolean) =>
    proseConfigService.setFavorite(ref, favorite)
  )

  ipcMain.handle('prose:set-order', (_event, folder: ProseRef, names: string[]) =>
    proseConfigService.setOrder(folder, names)
  )

  // Navigator file operations (WS27-6)
  ipcMain.handle('prose:create-doc', (_event, folder: ProseRef, input: string) =>
    proseConfigService.createDoc(folder, input)
  )

  ipcMain.handle('prose:create-folder', (_event, folder: ProseRef, name: string) =>
    proseConfigService.createFolder(folder, name)
  )

  ipcMain.handle(
    'prose:move',
    (_event, from: ProseRef, toFolder: ProseRef, name: string, order?: string[]) =>
      proseConfigService.move(from, toFolder, name, order)
  )

  ipcMain.handle('prose:trash', (_event, ref: ProseRef) => proseConfigService.trash(ref))

  ipcMain.handle('prose:touch-recent', (_event, ref: ProseRef) =>
    proseConfigService.touchRecent(ref)
  )

  // Search across pins (WS27-7); each window's newest query cancels its older ones.
  ipcMain.handle('prose:search', (event, query: string) =>
    proseConfigService.search(query, event.sender.id)
  )

  // Doc or folder as chat context (WS27-9)
  ipcMain.handle('prose:list-docs', (_event, folder: ProseRef) =>
    proseConfigService.listDocs(folder, PROSE_CONTEXT_DOC_LIMIT)
  )

  // Paste or drop images into a doc (WS27-13)
  ipcMain.handle('prose:save-image', (_event, doc: ProseRef, source: ProseImageSource) =>
    proseConfigService.saveImage(doc, source)
  )
}

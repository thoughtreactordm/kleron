import { ipcMain } from 'electron'
import type { WikiDocCreate, WikiDocUpdate } from '../../shared/wiki'
import { wikiService } from '../services/WikiService'
import { settingsService } from '../services/SettingsService'

/** Register the renderer-facing CRUD, search, and link-index wiki channels. */
export function registerWikiHandlers(): void {
  ipcMain.handle('wiki:list', () => wikiService.list())

  ipcMain.handle('wiki:read', (_event, name: string) => wikiService.read(name))

  ipcMain.handle('wiki:create', (_event, input: WikiDocCreate) => wikiService.create(input))

  ipcMain.handle('wiki:update', (_event, name: string, patch: WikiDocUpdate) =>
    wikiService.update(name, patch)
  )

  ipcMain.handle('wiki:delete', (_event, name: string) =>
    wikiService.delete(name, { archive: settingsService.get('archive.wiki') })
  )

  ipcMain.handle('wiki:search', (_event, query: string) => wikiService.search(query))

  ipcMain.handle('wiki:resolveLink', (_event, target: string) => wikiService.resolveLink(target))

  ipcMain.handle('wiki:getBacklinks', (_event, target: string) => wikiService.getBacklinks(target))

  ipcMain.handle('wiki:getIndex', () => wikiService.getIndex())
}

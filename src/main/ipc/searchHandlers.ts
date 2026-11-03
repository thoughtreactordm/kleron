import { ipcMain } from 'electron'
import type { SearchStartOptions } from '../../shared/search'
import { searchService } from '../services/search/SearchService'

/** Workspace ripgrep search (WS29-4). Results stream back on `search:results`. */
export function registerSearchHandlers(): void {
  ipcMain.handle('search:start', (event, opts: SearchStartOptions) =>
    searchService.start(opts, event.sender)
  )

  ipcMain.handle('search:cancel', (_event, searchId: string) => {
    searchService.cancel(searchId)
  })
}

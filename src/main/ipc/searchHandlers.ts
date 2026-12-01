import type { SearchStartOptions } from '../../shared/search'
import { searchService } from '../services/search/SearchService'
import { handleIpc } from './typedIpc'

/** Workspace ripgrep search (WS29-4). Results stream back on `search:results`. */
export function registerSearchHandlers(): void {
  handleIpc('search:start', (event, opts: SearchStartOptions) =>
    searchService.start(opts, event.sender)
  )

  handleIpc('search:cancel', (_event, searchId: string) => {
    searchService.cancel(searchId)
  })
}

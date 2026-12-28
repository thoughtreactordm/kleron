import type { WikiDocCreate, WikiDocUpdate } from '../../shared/wiki'
import { WikiService, wikiService } from '../services/WikiService'
import { settingsService } from '../services/SettingsService'
import { handleIpc } from './typedIpc'

/**
 * Creates `root`'s vault when its space opens, if the user opted in (`wiki.enabled` and
 * `wiki.autoCreateVault`); the wiki counterpart of maybeAutoInitKanban. Best-effort: a failure
 * here must never block opening the project.
 */
export function maybeAutoInitWiki(root: string): void {
  try {
    if (settingsService.get('wiki.enabled') && settingsService.get('wiki.autoCreateVault')) {
      new WikiService(() => root).init().catch((err: unknown) => {
        // Opening the space goes on; the vault is made on its first write instead.
        console.warn('[wiki:auto-init] could not create the vault', { root }, err)
      })
    }
  } catch {
    // Unreadable settings — ignore.
  }
}

export function registerWikiHandlers(): void {
  handleIpc('wiki:list', () => wikiService.list())

  handleIpc('wiki:read', (_event, name: string) => wikiService.read(name))

  handleIpc('wiki:create', (_event, input: WikiDocCreate) => wikiService.create(input))

  handleIpc('wiki:update', (_event, name: string, patch: WikiDocUpdate) =>
    wikiService.update(name, patch)
  )

  handleIpc('wiki:delete', (_event, name: string) =>
    wikiService.delete(name, { archive: settingsService.get('archive.wiki') })
  )

  handleIpc('wiki:search', (_event, query: string) => wikiService.search(query))

  handleIpc('wiki:resolveLink', (_event, target: string) => wikiService.resolveLink(target))

  handleIpc('wiki:getBacklinks', (_event, target: string) => wikiService.getBacklinks(target))

  handleIpc('wiki:getIndex', () => wikiService.getIndex())
}

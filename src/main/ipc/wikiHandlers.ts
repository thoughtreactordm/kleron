import type { WikiDocCreate, WikiDocUpdate } from '../../shared/wiki'
import { WikiService, wikiService } from '../services/WikiService'
import { settingsService } from '../services/SettingsService'
import { handleIpc } from './typedIpc'

/**
 * Create `root`'s vault when its space opens IF the user opted into it
 * (`wiki.enabled` + `wiki.autoCreateVault`) — the wiki counterpart of
 * maybeAutoInitKanban, called from the same place.
 * Best-effort: a failure here must never block opening the project.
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

/** Register the renderer-facing CRUD, search, and link-index wiki channels. */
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

  handleIpc('wiki:resolveAnchor', (_event, ref: string) => wikiService.resolveAnchor(ref))

  handleIpc('wiki:ensureAnchor', (_event, doc: string, heading: string) =>
    wikiService.ensureAnchor(doc, heading)
  )
}

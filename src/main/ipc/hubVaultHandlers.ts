import { dialog, shell, type BrowserWindow } from 'electron'
import type { ArtifactVersionRef } from '../../shared/artifacts'
import type { HubVaultSubdir } from '../../shared/hubVault'
import type { WikiDocCreate, WikiDocUpdate } from '../../shared/wiki'
import { hubVaultService } from '../services/HubVaultService'
import { handleIpc } from './typedIpc'

export function registerHubVaultHandlers(getWindow: () => BrowserWindow | null): void {
  handleIpc('hubVault:snapshot', () => hubVaultService.snapshot())

  handleIpc('hubVault:readFile', (_event, relPath: string) => hubVaultService.readFile(relPath))

  handleIpc('hubVault:writeFile', (_event, relPath: string, content: string) =>
    hubVaultService.writeFile(relPath, content)
  )

  handleIpc('hubVault:importFiles', async (_event, sourcePaths?: string[]) => {
    if (sourcePaths && sourcePaths.length > 0) {
      return hubVaultService.importFiles(sourcePaths)
    }
    const win = getWindow()
    const opts = {
      title: 'Add files to Hub Vault',
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return []
    return hubVaultService.importFiles(res.filePaths)
  })

  handleIpc('hubVault:deleteFile', (_event, relPath: string) => hubVaultService.deleteFile(relPath))

  handleIpc('hubVault:readWiki', (_event, name: string) => hubVaultService.readWiki(name))

  handleIpc('hubVault:createWiki', (_event, input: WikiDocCreate) =>
    hubVaultService.createWiki(input)
  )

  handleIpc('hubVault:updateWiki', (_event, name: string, patch: WikiDocUpdate) =>
    hubVaultService.updateWiki(name, patch)
  )

  handleIpc('hubVault:deleteWiki', (_event, name: string) => hubVaultService.deleteWiki(name))

  handleIpc('hubVault:readArtifact', (_event, id: string, ref?: ArtifactVersionRef) =>
    hubVaultService.readArtifact(id, ref)
  )

  handleIpc('hubVault:artifactVersionPath', (_event, id: string, ref?: ArtifactVersionRef) =>
    hubVaultService.artifactVersionPath(id, ref)
  )

  handleIpc('hubVault:deleteArtifact', (_event, id: string) => hubVaultService.deleteArtifact(id))

  handleIpc('hubVault:openFolder', async (_event, subdir?: HubVaultSubdir) => {
    hubVaultService.ensureDirs()
    const err = await shell.openPath(hubVaultService.dirFor(subdir))
    if (err) throw new Error(err)
  })

  handleIpc('hubVault:openFile', async (_event, relPath: string) => {
    const fullPath = hubVaultService.resolveFilePath(relPath)
    const err = await shell.openPath(fullPath)
    if (err) throw new Error(err)
  })

  handleIpc('hubVault:listSpaceSources', (_event, spacePath: string) =>
    hubVaultService.listSpaceSources(spacePath)
  )

  handleIpc(
    'hubVault:spaceArtifactVersionPath',
    (_event, spacePath: string, id: string, ref?: ArtifactVersionRef) =>
      hubVaultService.spaceArtifactVersionPath(spacePath, id, ref)
  )
}

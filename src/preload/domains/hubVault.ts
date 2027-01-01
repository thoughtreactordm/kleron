import type { ArtifactVersionRef } from '../../shared/artifacts'
import type { HubVaultSubdir } from '../../shared/hubVault'
import type { WikiDocCreate, WikiDocUpdate } from '../../shared/wiki'
import { invokeIpc, onIpc } from '../ipc'

export const hubVaultApi = {
  hubVaultSnapshot: () => invokeIpc('hubVault:snapshot'),
  hubVaultReadFile: (relPath: string) => invokeIpc('hubVault:readFile', relPath),
  hubVaultWriteFile: (relPath: string, content: string) =>
    invokeIpc('hubVault:writeFile', relPath, content),
  hubVaultImportFiles: (sourcePaths?: string[]) => invokeIpc('hubVault:importFiles', sourcePaths),
  hubVaultDeleteFile: (relPath: string) => invokeIpc('hubVault:deleteFile', relPath),
  hubVaultReadWiki: (name: string) => invokeIpc('hubVault:readWiki', name),
  hubVaultCreateWiki: (input: WikiDocCreate) => invokeIpc('hubVault:createWiki', input),
  hubVaultUpdateWiki: (name: string, patch: WikiDocUpdate) =>
    invokeIpc('hubVault:updateWiki', name, patch),
  hubVaultDeleteWiki: (name: string) => invokeIpc('hubVault:deleteWiki', name),
  hubVaultReadArtifact: (id: string, ref?: ArtifactVersionRef) =>
    invokeIpc('hubVault:readArtifact', id, ref),
  hubVaultArtifactVersionPath: (id: string, ref?: ArtifactVersionRef) =>
    invokeIpc('hubVault:artifactVersionPath', id, ref),
  hubVaultDeleteArtifact: (id: string) => invokeIpc('hubVault:deleteArtifact', id),
  hubVaultOpenFolder: (subdir?: HubVaultSubdir) => invokeIpc('hubVault:openFolder', subdir),
  hubVaultOpenFile: (relPath: string) => invokeIpc('hubVault:openFile', relPath),
  hubVaultListSpaceSources: (spacePath: string) =>
    invokeIpc('hubVault:listSpaceSources', spacePath),
  hubVaultSpaceArtifactVersionPath: (spacePath: string, id: string, ref?: ArtifactVersionRef) =>
    invokeIpc('hubVault:spaceArtifactVersionPath', spacePath, id, ref),
  onHubVaultChanged: (callback: () => void): (() => void) => onIpc('hubVault:changed', callback)
}

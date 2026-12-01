import { invokeIpc, sendIpc, onIpc } from '../ipc'
import type {
  HubDispatchReply,
  HubDispatchRequest,
  HubJobDispatchRequest,
  LiveSpace,
  SpaceOpenInput,
  SpaceStatusReport,
  SpaceUpsert
} from '@shared/spaces'
import type { ActiveRepo } from '@shared/workspace'

export const workspaceApi = {
  getStartupProject: () => invokeIpc('project:getStartupProject'),
  /** A space folder's own app icon as a data URL, or null (WS35). */
  projectSpaceIcon: (dir: string) => invokeIpc('project:spaceIcon', dir),
  // Space registry (WS35-1): typed, never raw storeGet/storeSet.
  spacesList: () => invokeIpc('spaces:list'),
  setSpacesStatus: (reports: SpaceStatusReport[]): void => sendIpc('spaces:set-status', reports),
  spacesUpsert: (input: SpaceUpsert) => invokeIpc('spaces:upsert', input),
  spacesSetPinned: (id: string, pinned: boolean) => invokeIpc('spaces:setPinned', id, pinned),
  spacesSetFamiliarsOff: (id: string, off: boolean) => invokeIpc('spaces:setFamiliarsOff', id, off),
  spacesFamiliarsSkip: (id: string) => invokeIpc('spaces:familiarsSkip', id),
  spacesReorderPins: (ids: string[]) => invokeIpc('spaces:reorderPins', ids),
  spacesRename: (id: string, name: string) => invokeIpc('spaces:rename', id, name),
  spacesRemove: (id: string) => invokeIpc('spaces:remove', id),
  spacesReveal: (id: string) => invokeIpc('spaces:reveal', id),
  // Hub dispatch (WS35-24): main asks the window to start a chat in a space.
  onHubDispatch: (callback: (request: HubDispatchRequest) => void): (() => void) =>
    onIpc('hub:dispatch', callback),
  // A squad Hub job (WS37-26): its chat is made in the Hub, answered on hub:dispatch-reply.
  onHubJobDispatch: (callback: (request: HubJobDispatchRequest) => void): (() => void) =>
    onIpc('hub:dispatch-hub', callback),
  hubDispatchReply: (reply: HubDispatchReply): void => sendIpc('hub:dispatch-reply', reply),
  hubDispatchStatus: (chatId: string) => invokeIpc('hub:dispatch-status', chatId),
  onSpacesChanged: (callback: () => void): (() => void) => onIpc('spaces:changed', callback),
  // Live spaces in main (WS35-9): open, show, hide, suspend, close.
  spaceList: () => invokeIpc('space:list'),
  spaceOpen: (input: SpaceOpenInput) => invokeIpc('space:open', input),
  spaceShow: (id: string) => invokeIpc('space:show', id),
  spaceTakeRestoreFailures: () => invokeIpc('space:takeRestoreFailures'),
  spaceHide: (id?: string) => invokeIpc('space:hide', id),
  spaceSuspend: (id: string) => invokeIpc('space:suspend', id),
  spaceClose: (id: string) => invokeIpc('space:close', id),
  onSpaceLiveChanged: (callback: (spaces: LiveSpace[]) => void): (() => void) =>
    onIpc('space:live-changed', callback),
  /** Project paths currently open in OTHER live Kleron instances. */
  getClaimedByOthers: () => invokeIpc('project:getClaimedByOthers'),
  projectGitState: (dir: string) => invokeIpc('project:gitState', dir),
  projectInitGit: (dir: string) => invokeIpc('project:initGit', dir),
  /** The other live instance holding this project right now, or null. */
  projectClaimHolder: (projectPath: string) => invokeIpc('project:claimHolder', projectPath),
  /** Fires when this instance's view of cross-instance claims may have changed. */
  onProjectClaimsChanged: (callback: () => void): (() => void) =>
    onIpc('project:claims-changed', callback),
  onProjectReopen: (callback: (path: string) => void): (() => void) =>
    onIpc('project:reopen', callback),

  // Workspace registry (WS19-8) — the active workspace and multi-folder mutation.
  workspaceGet: () => invokeIpc('workspace:get'),
  workspaceAddFolder: (folderPath: string) => invokeIpc('workspace:addFolder', folderPath),
  workspaceRemoveFolder: (folderId: string) => invokeIpc('workspace:removeFolder', folderId),
  workspaceRename: (folderId: string, name: string) =>
    invokeIpc('workspace:rename', folderId, name),
  workspaceRenameWorkspace: (name: string) => invokeIpc('workspace:renameWorkspace', name),
  workspaceSetActiveRepo: (activeRepo: ActiveRepo) =>
    invokeIpc('workspace:setActiveRepo', activeRepo),
  workspaceSetPmRoot: (folderId: string) => invokeIpc('workspace:setPmRoot', folderId),
  workspaceSaveAs: (filePath: string) => invokeIpc('workspace:saveAs', filePath),
  onWorkspaceChanged: (callback: () => void): (() => void) => onIpc('workspace:changed', callback)
}

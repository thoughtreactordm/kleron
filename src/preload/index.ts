import type { NoctaliaStatus, NoctaliaVersion, NoctaliaSetupResult } from '@shared/theme/noctalia'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { previewApi } from './preview'
import type { SpaceTag } from '../shared/spaces'
import type { TerminalShellInfo } from '@shared/terminalShell'
import type { SpacesMenuModel } from '@shared/spacesMenu'
import type { WidgetDiscoveryResult } from '@shared/widgets'
import type { DiffPatchResult } from '@shared/diffCard'
import type { AgentImageBlock } from '@shared/agentImages'
import type { PermissionDecision } from '@shared/permissions'
import type { WorktreeApplyResult, WorktreeChurn, WorktreeFileChange } from '@shared/worktree'
import type { GitStatusResult } from '@shared/gitHealth'
import type {
  FileTransferOptions,
  FileTransferResult,
  FsExistsResult,
  StagedDelete
} from '@shared/fileOps'
import { errorMessage } from '../shared/errorStrategy'
import type { EditCommand, EditContextMenuParams } from '@shared/contextMenu'
import type {
  TtsProviderId as SpeechTtsProvider,
  SttProviderId as SpeechSttProvider,
  EnsureSttOptions,
  TranscribeOptions,
  WhisperInstallProgress
} from '@shared/speech/types'
import type { SearchDoneEvent, SearchResultsEvent, SearchStartOptions } from '@shared/search'
import type {
  LspDiagnosticsPayload,
  LspNotification,
  LspRequestKind,
  LspRequestParams,
  LspRequestResult,
  LspResult,
  LspReleasedPayload,
  LspServerStatus,
  LspRegistrySnapshot,
  LspUserServerInput,
  LspUserServerScope,
  LspAddServerResult,
  LspRemoveServerResult
} from '@shared/lsp'

// Windows build number (e.g. 26200 from "10.0.26200"). Used by xterm.js's
// `windowsPty` option to enable the right ConPTY reflow heuristics.
// Fetched via sync IPC so the preload stays sandbox-compatible (no Node `os`).
const windowsBuild: number = ipcRenderer.sendSync('platform:windowsBuild')

// Resolved diagnostics on/off flag (see src/main/diagnostics/mainDiagnostics.ts
// installMainDiagnostics — `diagnostics.mode` resolved against app.isPackaged).
// The renderer has no way to read `app.isPackaged` itself, so main hands over
// the already-resolved boolean here, synchronously, at preload init — the
// renderer diagnostics installer (src/renderer/src/diagnostics/install.ts)
// needs it before it decides whether to run its dock health probes.
const diagnosticsEnabled: boolean = ipcRenderer.sendSync('diagnostics:enabled')

// Main sends change events (fs, git, kanban, workstreams, wiki, prose) for
// every live space, each tagged with its spaces (WS35-10). The bridges below
// hand the tag to the renderer, whose per-space stores route it (WS35-11).

// Custom APIs for renderer
//
// IMPORTANT: contextBridge.exposeInMainWorld does not support nested objects
// containing functions — they get stripped during serialization. All methods
// must be top-level properties on the exposed object.
/**
 * `ipcRenderer.invoke` for the fs:* channels (WS26-4). A rejection reaches the
 * renderer as a plain `Error` carrying main's readable message, without
 * Electron's "Error invoking remote method 'fs:…'" wrapper.
 */
function invokeFs<T>(channel: string, ...args: unknown[]): Promise<T> {
  return (ipcRenderer.invoke(channel, ...args) as Promise<T>).catch((err: unknown) => {
    throw new Error(errorMessage(err))
  })
}

const api = {
  // Platform info — synchronously available in the renderer at module init
  platform: process.platform as NodeJS.Platform,
  windowsBuild,
  diagnosticsEnabled,

  openFolder: (opts?: { title?: string; defaultPath?: string }) =>
    ipcRenderer.invoke('dialog:openFolder', opts) as Promise<string | null>,
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url) as Promise<void>,
  clipboardWriteText: (text: string) =>
    ipcRenderer.invoke('clipboard:writeText', text) as Promise<boolean>,
  clipboardReadText: () => ipcRenderer.invoke('clipboard:readText') as Promise<string>,

  // Edit context menu (WS12-1)
  onContextMenu: (callback: (params: EditContextMenuParams) => void): (() => void) => {
    const handler = (_: unknown, params: EditContextMenuParams): void => callback(params)
    ipcRenderer.on('contextMenu:show', handler)
    return () => {
      ipcRenderer.removeListener('contextMenu:show', handler)
    }
  },
  contextMenuEdit: (command: EditCommand) =>
    ipcRenderer.invoke('contextMenu:edit', command) as Promise<void>,
  contextMenuReplaceMisspelling: (word: string) =>
    ipcRenderer.invoke('contextMenu:replaceMisspelling', word) as Promise<void>,
  contextMenuAddToDictionary: (word: string) =>
    ipcRenderer.invoke('contextMenu:addToDictionary', word) as Promise<void>,

  setWindowTitle: (title: string) => ipcRenderer.invoke('window:setTitle', title) as Promise<void>,
  readDirectory: (dirPath: string) =>
    ipcRenderer.invoke('fs:readDirectory', dirPath) as Promise<
      Array<{
        name: string
        path: string
        type: 'file' | 'directory'
        ext?: string
        children?: unknown
      }>
    >,

  // File IPC (WS-2)
  fsReadFile: (filePath: string) =>
    invokeFs<string | null>('fs:readFile', filePath).then((v) => {
      if (v === null) throw new Error(`File not found: ${filePath}`)
      return v
    }),
  // Like fsReadFile, but a missing file resolves null instead of rejecting.
  fsReadFileIfExists: (filePath: string) => invokeFs<string | null>('fs:readFile', filePath),
  fsReadFileBytes: (filePath: string) =>
    invokeFs<Uint8Array | null>('fs:readFileBytes', filePath).then((v) => {
      if (v === null) throw new Error(`File not found: ${filePath}`)
      return v
    }),
  fsWriteFile: (filePath: string, content: string) =>
    invokeFs<void>('fs:writeFile', filePath, content),
  screenshotSaveTempFile: (dataUri: string) =>
    ipcRenderer.invoke('screenshot:saveTempFile', dataUri) as Promise<string>,
  attachmentsWriteImage: (dataUri: string) =>
    ipcRenderer.invoke('attachments:writeImage', dataUri) as Promise<string>,
  fsEnsureDir: (dirPath: string) => invokeFs<void>('fs:ensureDir', dirPath),
  fsExists: (filePath: string) => invokeFs<FsExistsResult>('fs:exists', filePath),
  fsCreateFile: (dirPath: string, name: string) =>
    invokeFs<string>('fs:createFile', { dirPath, name }),
  fsCreateDir: (dirPath: string, name: string) =>
    invokeFs<string>('fs:createDir', { dirPath, name }),
  fsRename: (oldPath: string, newPath: string) => invokeFs<void>('fs:rename', { oldPath, newPath }),
  fsDuplicate: (filepath: string) => invokeFs<string>('fs:duplicate', { filepath }),
  fsMove: (sources: string[], targetDir: string, options?: FileTransferOptions) =>
    invokeFs<FileTransferResult>('fs:move', { sources, targetDir, options }),
  fsCopy: (sources: string[], targetDir: string, options?: FileTransferOptions) =>
    invokeFs<FileTransferResult>('fs:copy', { sources, targetDir, options }),
  fsStageDelete: (paths: string[]) => invokeFs<StagedDelete>('fs:stageDelete', paths),
  fsRestoreStaged: (stageId: string) => invokeFs<string[]>('fs:restoreStaged', stageId),
  fsFlushStaged: (stageId: string) => invokeFs<void>('fs:flushStaged', stageId),
  fsReveal: (filepath: string) => invokeFs<void>('fs:reveal', filepath),
  // The disk path of a File from an OS drop; '' for one with no backing file (WS29-11).
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  // Terminal IPC (WS-1)
  terminalSpawn: (opts: {
    id: string
    shell?: string
    command?: string
    stdinData?: string
    cwd?: string
    env?: Record<string, string>
    agentId?: string
    agentBrand?: string
    headless?: boolean
  }) => ipcRenderer.invoke('terminal:spawn', opts) as Promise<string>,
  terminalListShells: () =>
    ipcRenderer.invoke('terminal:listShells') as Promise<TerminalShellInfo[]>,
  terminalInput: (payload: { id: string; data: string }) =>
    ipcRenderer.send('terminal:input', payload),
  terminalResize: (payload: { id: string; cols: number; rows: number }) =>
    ipcRenderer.send('terminal:resize', payload),
  terminalInterrupt: (payload: { id: string }) =>
    ipcRenderer.invoke('terminal:interrupt', payload) as Promise<void>,
  terminalKill: (payload: { id: string }) =>
    ipcRenderer.invoke('terminal:kill', payload) as Promise<void>,
  onTerminalData: (callback: (payload: { id: string; data: string }) => void): (() => void) => {
    const handler = (_: unknown, payload: { id: string; data: string }): void => callback(payload)
    ipcRenderer.on('terminal:data', handler)
    return () => {
      ipcRenderer.removeListener('terminal:data', handler)
    }
  },
  onTerminalExit: (callback: (payload: { id: string; exitCode: number }) => void): (() => void) => {
    const handler = (_: unknown, payload: { id: string; exitCode: number }): void =>
      callback(payload)
    ipcRenderer.on('terminal:exit', handler)
    return () => {
      ipcRenderer.removeListener('terminal:exit', handler)
    }
  },

  // Remote-control session URL detected in terminal output
  onRemoteControlUrl: (callback: (payload: { id: string; url: string }) => void): (() => void) => {
    const handler = (_: unknown, payload: { id: string; url: string }): void => callback(payload)
    ipcRenderer.on('terminal:remote-control-url', handler)
    return () => {
      ipcRenderer.removeListener('terminal:remote-control-url', handler)
    }
  },

  // File watcher (fs:changed push). `root` is the owning workspace root the
  // changed dir belongs to (WS19-10 multi-root).
  onFsChanged: (
    callback: (payload: { dir: string; root?: string } & Partial<SpaceTag>) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: { dir: string; root?: string } & Partial<SpaceTag>
    ): void => callback(payload)
    ipcRenderer.on('fs:changed', handler)
    return () => {
      ipcRenderer.removeListener('fs:changed', handler)
    }
  },

  // Workspace search (WS29-4). Matches stream in batches; `done` ends the run.
  searchStart: (opts: SearchStartOptions) =>
    ipcRenderer.invoke('search:start', opts) as Promise<string>,
  searchCancel: (searchId: string) =>
    ipcRenderer.invoke('search:cancel', searchId) as Promise<void>,
  onSearchResults: (callback: (event: SearchResultsEvent) => void): (() => void) => {
    const handler = (_: unknown, event: SearchResultsEvent): void => callback(event)
    ipcRenderer.on('search:results', handler)
    return () => {
      ipcRenderer.removeListener('search:results', handler)
    }
  },
  onSearchDone: (callback: (event: SearchDoneEvent) => void): (() => void) => {
    const handler = (_: unknown, event: SearchDoneEvent): void => callback(event)
    ipcRenderer.on('search:done', handler)
    return () => {
      ipcRenderer.removeListener('search:done', handler)
    }
  },

  // Git watcher (git:changed push) — payload flags what changed: `refs` (commit
  // graph / ref pointers) and/or `status` (working tree / index). `root` is the
  // owning workspace root the change belongs to (WS19-10 multi-root).
  onGitChanged: (
    callback: (
      payload: { refs: boolean; status: boolean; root?: string } & Partial<SpaceTag>
    ) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload?: { refs: boolean; status: boolean; root?: string } & Partial<SpaceTag>
    ): void => callback(payload ?? { refs: true, status: true })
    ipcRenderer.on('git:changed', handler)
    return () => {
      ipcRenderer.removeListener('git:changed', handler)
    }
  },

  // Git IPC (WS-3)
  gitStatus: () => ipcRenderer.invoke('git:status', {}) as Promise<GitStatusResult>,
  gitGetFileAtRef: (ref: string, filepath: string) =>
    ipcRenderer.invoke('git:getFileAtRef', { ref, filepath }) as Promise<string>,
  gitHeadSha: () => ipcRenderer.invoke('git:headSha') as Promise<string | null>,
  gitDiffNames: (ref: string) => ipcRenderer.invoke('git:diffNames', { ref }) as Promise<string[]>,
  gitStage: (filepath: string) => ipcRenderer.invoke('git:stage', { filepath }) as Promise<void>,
  gitStageOwnedFile: (filepath: string) =>
    ipcRenderer.invoke('git:stageOwnedFile', { filepath }) as Promise<boolean>,
  gitUnstage: (filepath: string) =>
    ipcRenderer.invoke('git:unstage', { filepath }) as Promise<void>,
  gitCommit: (message: string) => ipcRenderer.invoke('git:commit', { message }) as Promise<void>,
  gitAmendCommit: (message?: string) =>
    ipcRenderer.invoke('git:amendCommit', { message }) as Promise<void>,
  gitPush: () => ipcRenderer.invoke('git:push', {}) as Promise<void>,
  gitPull: () => ipcRenderer.invoke('git:pull', {}) as Promise<void>,
  gitFetch: () => ipcRenderer.invoke('git:fetch', {}) as Promise<void>,
  gitMerge: (branch: string) => ipcRenderer.invoke('git:merge', { branch }) as Promise<void>,
  gitRebase: (branch: string) => ipcRenderer.invoke('git:rebase', { branch }) as Promise<void>,
  gitLog: (maxCount?: number) =>
    ipcRenderer.invoke('git:log', { maxCount }) as Promise<
      { hash: string; fullHash: string; message: string; date: string; refs: string }[]
    >,
  gitGraphLog: (opts?: { maxCount?: number; scope?: import('../shared/gitGraph').GraphScope }) =>
    ipcRenderer.invoke('git:graphLog', opts ?? {}) as Promise<
      import('../shared/gitGraph').RawGraphCommit[]
    >,
  gitRemoteUrl: () => ipcRenderer.invoke('git:remoteUrl') as Promise<string | null>,
  gitBranches: () =>
    ipcRenderer.invoke('git:branches') as Promise<import('../shared/gitGraph').GitBranchList>,
  gitCreateBranch: (name: string, checkout?: boolean) =>
    ipcRenderer.invoke('git:createBranch', { name, checkout }) as Promise<void>,
  gitCheckoutBranch: (name: string) =>
    ipcRenderer.invoke('git:checkoutBranch', { name }) as Promise<void>,
  gitFileStatuses: () =>
    ipcRenderer.invoke('git:fileStatuses') as Promise<{ filepath: string; status: string }[]>,
  gitStatusesForRoots: (roots: string[]) =>
    ipcRenderer.invoke('git:statusesForRoots', roots) as Promise<
      Record<string, { filepath: string; status: string }[]>
    >,
  gitBranchesForRoots: (roots: string[]) =>
    ipcRenderer.invoke('git:branchesForRoots', roots) as Promise<
      Record<string, { branch: string | null; dirty: boolean }>
    >,
  gitPanelStatus: () =>
    ipcRenderer.invoke('git:panelStatus') as Promise<{
      staged: Array<{ path: string; status: string }>
      unstaged: Array<{ path: string; status: string }>
      untracked: string[]
      unpushed: number
      hasUpstream: boolean
      ahead: number
      behind: number
    }>,
  gitStagedDiff: () => ipcRenderer.invoke('git:stagedDiff') as Promise<string>,
  gitDiffPatch: (ref: string, cwd?: string, exclude?: string[]) =>
    ipcRenderer.invoke('git:diffPatch', { ref, cwd, exclude }) as Promise<DiffPatchResult>,
  gitStash: () => ipcRenderer.invoke('git:stash') as Promise<void>,
  gitStashPop: () => ipcRenderer.invoke('git:stashPop') as Promise<void>,
  gitDiscardAll: () => ipcRenderer.invoke('git:discardAll') as Promise<void>,
  gitDiscardFile: (filepath: string) =>
    ipcRenderer.invoke('git:discardFile', { filepath }) as Promise<void>,

  // Worktree IPC (Phase 2 — WS-B)
  worktreeCreate: (opts: { projectPath: string; agentLabel: string; terminalId: string }) =>
    ipcRenderer.invoke('worktree:create', opts) as Promise<{
      id: string
      branch: string
      path: string
      status: string
      agentLabel: string
      terminalId: string
      createdAt: string
    }>,
  worktreeList: (folderPath?: string) =>
    ipcRenderer.invoke('worktree:list', folderPath) as Promise<Array<{
      id: string
      branch: string
      path: string
      status: string
      agentLabel: string
      terminalId: string
      createdAt: string
    }> | null>,
  worktreeMerge: (branchName: string, worktreePath?: string) =>
    ipcRenderer.invoke('worktree:merge', { branchName, worktreePath }) as Promise<{
      success: boolean
      merged: boolean
      error?: string
    }>,
  worktreeDiscard: (wtPath: string, branchName: string) =>
    ipcRenderer.invoke('worktree:discard', { wtPath, branchName }) as Promise<void>,
  worktreeApplyToIndex: (worktreeId: string, folderPath?: string) =>
    ipcRenderer.invoke('worktree:applyToIndex', {
      worktreeId,
      folderPath
    }) as Promise<WorktreeApplyResult>,
  worktreeChanges: (worktreeId: string, folderPath?: string) =>
    ipcRenderer.invoke('worktree:changes', { worktreeId, folderPath }) as Promise<{
      files: WorktreeFileChange[]
    }>,
  worktreeChurn: (worktreeId: string, folderPath?: string) =>
    ipcRenderer.invoke('worktree:churn', { worktreeId, folderPath }) as Promise<WorktreeChurn>,
  worktreeDiscardChanges: (worktreeId: string, folderPath?: string) =>
    ipcRenderer.invoke('worktree:discardChanges', { worktreeId, folderPath }) as Promise<void>,
  worktreeGetDiff: (branchName: string, worktreePath?: string) =>
    ipcRenderer.invoke('worktree:getDiff', { branchName, worktreePath }) as Promise<{
      files: string[]
      patches: Record<string, string>
    }>,

  // Store IPC (WS-2)
  storeGet: (key: string) => ipcRenderer.invoke('store:get', { key }) as Promise<unknown>,
  storeSet: (key: string, value: unknown) =>
    ipcRenderer.invoke('store:set', { key, value }) as Promise<void>,
  /** Synchronous store write — blocks until data is on disk. Use only in beforeunload. */
  storeSetSync: (key: string, value: unknown) =>
    ipcRenderer.sendSync('store:setSync', { key, value }) as { ok: boolean; error?: string },
  getStartupProject: () =>
    ipcRenderer.invoke('project:getStartupProject') as Promise<string | null>,
  /** A space folder's own app icon as a data URL, or null (WS35). */
  projectSpaceIcon: (dir: string) =>
    ipcRenderer.invoke('project:spaceIcon', dir) as Promise<string | null>,
  // Space registry (WS35-1): typed, never raw storeGet/storeSet.
  spacesList: () =>
    ipcRenderer.invoke('spaces:list') as Promise<import('../shared/spaces').SpaceEntry[]>,
  setSpacesStatus: (reports: import('../shared/spaces').SpaceStatusReport[]): void =>
    ipcRenderer.send('spaces:set-status', reports),
  spacesUpsert: (input: import('../shared/spaces').SpaceUpsert) =>
    ipcRenderer.invoke('spaces:upsert', input) as Promise<import('../shared/spaces').SpaceEntry>,
  spacesSetPinned: (id: string, pinned: boolean) =>
    ipcRenderer.invoke('spaces:setPinned', id, pinned) as Promise<
      import('../shared/spaces').SpaceEntry
    >,
  spacesSetFamiliarsOff: (id: string, off: boolean) =>
    ipcRenderer.invoke('spaces:setFamiliarsOff', id, off) as Promise<
      import('../shared/spaces').SpaceEntry
    >,
  spacesFamiliarsSkip: (id: string) =>
    ipcRenderer.invoke('spaces:familiarsSkip', id) as Promise<
      import('../shared/spaces').FamiliarsSkip | null
    >,
  spacesReorderPins: (ids: string[]) =>
    ipcRenderer.invoke('spaces:reorderPins', ids) as Promise<
      import('../shared/spaces').SpaceEntry[]
    >,
  spacesRename: (id: string, name: string) =>
    ipcRenderer.invoke('spaces:rename', id, name) as Promise<import('../shared/spaces').SpaceEntry>,
  spacesRemove: (id: string) => ipcRenderer.invoke('spaces:remove', id) as Promise<void>,
  spacesReveal: (id: string) => ipcRenderer.invoke('spaces:reveal', id) as Promise<void>,
  // Hub dispatch (WS35-24): main asks the window to start a chat in a space.
  onHubDispatch: (
    callback: (request: import('../shared/spaces').HubDispatchRequest) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      request: import('../shared/spaces').HubDispatchRequest
    ): void => callback(request)
    ipcRenderer.on('hub:dispatch', handler)
    return () => {
      ipcRenderer.removeListener('hub:dispatch', handler)
    }
  },
  // A squad Hub job (WS37-26): its chat is made in the Hub, answered on hub:dispatch-reply.
  onHubJobDispatch: (
    callback: (request: import('../shared/spaces').HubJobDispatchRequest) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      request: import('../shared/spaces').HubJobDispatchRequest
    ): void => callback(request)
    ipcRenderer.on('hub:dispatch-hub', handler)
    return () => {
      ipcRenderer.removeListener('hub:dispatch-hub', handler)
    }
  },
  hubDispatchReply: (reply: import('../shared/spaces').HubDispatchReply): void =>
    ipcRenderer.send('hub:dispatch-reply', reply),
  hubDispatchStatus: (chatId: string) =>
    ipcRenderer.invoke('hub:dispatch-status', chatId) as Promise<
      import('../shared/spaces').DispatchStatusSnapshot | null
    >,
  // Squad (WS37-2): start a job by hand. Dev builds only; packaged builds reject it.
  squadDevStartJob: (input: {
    familiar: string
    space: string
    cardId?: string
    message?: string
  }) =>
    ipcRenderer.invoke('squad:dev-start-job', input) as Promise<
      import('../shared/familiar/squad').Job
    >,
  // Squad routing (WS37-5): the board's chips, a drop on an avatar, a route ask's answer.
  squadBoard: (spaceId: string) =>
    ipcRenderer.invoke('squad:board', spaceId) as Promise<
      import('../shared/familiar/squad').SquadCardView[]
    >,
  squadAssign: (input: { spaceId: string; cardIds: string[]; familiar: string }) =>
    ipcRenderer.invoke('squad:assign', input) as Promise<void>,
  squadAnswerRoute: (input: { askId: string; familiar: string }) =>
    ipcRenderer.invoke('squad:answer-route', input) as Promise<void>,
  onSquadChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('squad:changed', handler)
    return () => {
      ipcRenderer.removeListener('squad:changed', handler)
    }
  },
  // Familiar threads in the Hub (WS37-8).
  squadRoster: () =>
    ipcRenderer.invoke('squad:roster') as Promise<
      import('../shared/familiar/squadThread').SquadRosterEntry[]
    >,
  squadStatus: () =>
    ipcRenderer.invoke('squad:status') as Promise<
      import('../shared/familiar/squadThread').SquadFamiliarStatus[]
    >,
  // Needs you (WS37-11): the squad's open asks, a click on one, a stuck job's ways out.
  squadAsks: () =>
    ipcRenderer.invoke('squad:asks') as Promise<
      import('../shared/familiar/squadThread').SquadAskView[]
    >,
  squadActAsk: (input: { id: string; action: 'do' | 'dismiss'; draft?: string }) =>
    ipcRenderer.invoke('squad:act-ask', input) as Promise<unknown>,
  squadRetryJob: (input: { jobId: string; hint: string }) =>
    ipcRenderer.invoke('squad:retry-job', input) as Promise<void>,
  squadStuckToTodo: (input: { jobId: string }) =>
    ipcRenderer.invoke('squad:stuck-to-todo', input) as Promise<void>,
  // The job chat (WS37-13): its header's job, Stop, and Take over (U14).
  squadJob: (jobId: string) =>
    ipcRenderer.invoke('squad:job', jobId) as Promise<
      import('../shared/familiar/squad').Job | null
    >,
  squadStopJob: (input: { jobId: string }) =>
    ipcRenderer.invoke('squad:stop-job', input) as Promise<import('../shared/familiar/squad').Job>,
  squadTakeOver: (input: { jobId: string }) =>
    ipcRenderer.invoke('squad:take-over', input) as Promise<import('../shared/familiar/squad').Job>,
  squadSummary: () =>
    ipcRenderer.invoke('squad:summary') as Promise<
      import('../shared/familiar/squadThread').SquadSummary | null
    >,
  squadPause: (input: { familiar?: string; paused: boolean }) =>
    ipcRenderer.invoke('squad:pause', input) as Promise<void>,
  // The squad list and the first-run card (U7, U9, U10): these work while the squad is off.
  squadList: () =>
    ipcRenderer.invoke('squad:list') as Promise<import('../shared/familiar/squad').SquadList>,
  // Each Familiar's avatar as a PNG, for its chat app webhook (spec-familiar-squad U30).
  squadAvatarRenders: (renders: { familiar: string; png: string }[]) =>
    ipcRenderer.invoke('squad:avatar-renders', renders) as Promise<void>,
  squadSetOn: (input: { familiar: string; on: boolean }) =>
    ipcRenderer.invoke('squad:set-on', input) as Promise<
      import('../shared/familiar/squad').SquadList
    >,
  squadSetLook: (input: {
    familiar: string
    avatar: import('../shared/familiar/squad').SquadAvatar
  }) =>
    ipcRenderer.invoke('squad:set-look', input) as Promise<
      import('../shared/familiar/squad').SquadList
    >,
  squadResetBuiltIn: (input: { familiar: string }) =>
    ipcRenderer.invoke('squad:reset-built-in', input) as Promise<
      import('../shared/familiar/squad').SquadList
    >,
  squadRemove: (input: { familiar: string }) =>
    ipcRenderer.invoke('squad:remove', input) as Promise<
      import('../shared/familiar/squad').SquadList
    >,
  squadRestoreBuiltIns: () =>
    ipcRenderer.invoke('squad:restore-built-ins') as Promise<
      import('../shared/familiar/squad').SquadList
    >,
  squadDraftFamiliar: (sentence: string) =>
    ipcRenderer.invoke('squad:draft-familiar', sentence) as Promise<
      import('../shared/familiar/squad').FamiliarDraftCheck
    >,
  squadCheckFamiliar: (file: string) =>
    ipcRenderer.invoke('squad:check-familiar', file) as Promise<
      import('../shared/familiar/squad').FamiliarDraftCheck
    >,
  squadAddFamiliar: (file: string) =>
    ipcRenderer.invoke('squad:add-familiar', file) as Promise<
      import('../shared/familiar/squad').SquadList
    >,
  squadDomainFile: (familiar: string) =>
    ipcRenderer.invoke('squad:domain-file', familiar) as Promise<string>,
  // Settings → Squad's Memory section (U27).
  squadMemory: () =>
    ipcRenderer.invoke('squad:memory') as Promise<
      import('../shared/familiar/squad').SquadMemoryItem[]
    >,
  squadForgetMemory: (input: {
    id: string
    scope: import('../shared/familiar/squad').SquadMemoryScope
  }) => ipcRenderer.invoke('squad:forget-memory', input) as Promise<void>,
  squadJobs: (familiar: string) =>
    ipcRenderer.invoke('squad:jobs', familiar) as Promise<import('../shared/familiar/squad').Job[]>,
  squadRouteMessage: (text: string) =>
    ipcRenderer.invoke('squad:route-message', text) as Promise<
      import('../shared/familiar/squadThread').SquadMessageRoute
    >,
  squadSummarizeThread: (input: { name: string; transcript: string }) =>
    ipcRenderer.invoke('squad:summarize-thread', input) as Promise<string | null>,
  squadCompactThread: (input: {
    conversationId: string
    foldIds: string[]
    summary: Omit<import('../shared/chatDb').CreateMessageInput, 'sortOrder'>
  }) => ipcRenderer.invoke('squad:compact-thread', input) as Promise<void>,
  onSquadThreadLine: (
    callback: (line: import('../shared/familiar/squadThread').SquadJobLine) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      line: import('../shared/familiar/squadThread').SquadJobLine
    ): void => callback(line)
    ipcRenderer.on('squad:thread-line', handler)
    return () => {
      ipcRenderer.removeListener('squad:thread-line', handler)
    }
  },
  onSquadDeliver: (
    callback: (request: import('../shared/familiar/squadThread').SquadDeliverRequest) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      request: import('../shared/familiar/squadThread').SquadDeliverRequest
    ): void => callback(request)
    ipcRenderer.on('squad:deliver', handler)
    return () => {
      ipcRenderer.removeListener('squad:deliver', handler)
    }
  },
  squadDeliverReply: (reply: import('../shared/familiar/squadThread').SquadDeliverReply): void =>
    ipcRenderer.send('squad:deliver-reply', reply),
  squadMirrorReply: (reply: import('../shared/familiar/squadThread').SquadMirrorReply): void =>
    ipcRenderer.send('squad:mirror-reply', reply),
  onSpacesChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('spaces:changed', handler)
    return () => {
      ipcRenderer.removeListener('spaces:changed', handler)
    }
  },
  // Live spaces in main (WS35-9): open, show, hide, suspend, close.
  spaceList: () =>
    ipcRenderer.invoke('space:list') as Promise<import('../shared/spaces').LiveSpace[]>,
  spaceOpen: (input: import('../shared/spaces').SpaceOpenInput) =>
    ipcRenderer.invoke('space:open', input) as Promise<import('../shared/spaces').SpaceOpenResult>,
  spaceShow: (id: string) =>
    ipcRenderer.invoke('space:show', id) as Promise<
      import('../shared/spaces').SpaceLifecycleResult
    >,
  spaceTakeRestoreFailures: () =>
    ipcRenderer.invoke('space:takeRestoreFailures') as Promise<
      import('../shared/spaces').SpaceRestoreFailure[]
    >,
  spaceHide: (id?: string) =>
    ipcRenderer.invoke('space:hide', id) as Promise<
      import('../shared/spaces').SpaceLifecycleResult
    >,
  spaceSuspend: (id: string) =>
    ipcRenderer.invoke('space:suspend', id) as Promise<
      import('../shared/spaces').SpaceLifecycleResult
    >,
  spaceClose: (id: string) =>
    ipcRenderer.invoke('space:close', id) as Promise<
      import('../shared/spaces').SpaceLifecycleResult
    >,
  onSpaceLiveChanged: (
    callback: (spaces: import('../shared/spaces').LiveSpace[]) => void
  ): (() => void) => {
    const handler = (_e: unknown, spaces: import('../shared/spaces').LiveSpace[]): void =>
      callback(spaces)
    ipcRenderer.on('space:live-changed', handler)
    return () => {
      ipcRenderer.removeListener('space:live-changed', handler)
    }
  },
  /** Project paths currently open in OTHER live Kleron instances. */
  getClaimedByOthers: () => ipcRenderer.invoke('project:getClaimedByOthers') as Promise<string[]>,
  projectGitState: (dir: string) =>
    ipcRenderer.invoke('project:gitState', dir) as Promise<{ isRepo: boolean | null }>,
  projectInitGit: (dir: string) => ipcRenderer.invoke('project:initGit', dir) as Promise<void>,
  /** The other live instance holding this project right now, or null. */
  projectClaimHolder: (projectPath: string) =>
    ipcRenderer.invoke('project:claimHolder', projectPath) as Promise<
      import('../shared/spaces').ClaimHolder | null
    >,
  /** Fires when this instance's view of cross-instance claims may have changed. */
  onProjectClaimsChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('project:claims-changed', handler)
    return () => {
      ipcRenderer.removeListener('project:claims-changed', handler)
    }
  },
  onProjectReopen: (callback: (path: string) => void): (() => void) => {
    const handler = (_: unknown, path: string): void => callback(path)
    ipcRenderer.on('project:reopen', handler)
    return () => {
      ipcRenderer.removeListener('project:reopen', handler)
    }
  },

  // Workspace registry (WS19-8) — the active workspace and multi-folder mutation.
  workspaceGet: () =>
    ipcRenderer.invoke('workspace:get') as Promise<import('../shared/workspace').Workspace | null>,
  workspaceAddFolder: (folderPath: string) =>
    ipcRenderer.invoke('workspace:addFolder', folderPath) as Promise<
      import('../shared/workspace').AddFolderResult
    >,
  workspaceRemoveFolder: (folderId: string) =>
    ipcRenderer.invoke('workspace:removeFolder', folderId) as Promise<
      import('../shared/workspace').RemoveFolderResult
    >,
  workspaceRename: (folderId: string, name: string) =>
    ipcRenderer.invoke('workspace:rename', folderId, name) as Promise<{ ok: boolean }>,
  workspaceRenameWorkspace: (name: string) =>
    ipcRenderer.invoke('workspace:renameWorkspace', name) as Promise<{ ok: boolean }>,
  workspaceSetActiveRepo: (activeRepo: import('../shared/workspace').ActiveRepo) =>
    ipcRenderer.invoke('workspace:setActiveRepo', activeRepo) as Promise<void>,
  workspaceSetPmRoot: (folderId: string) =>
    ipcRenderer.invoke('workspace:setPmRoot', folderId) as Promise<{ ok: boolean }>,
  workspaceSaveAs: (filePath: string) =>
    ipcRenderer.invoke('workspace:saveAs', filePath) as Promise<{ ok: boolean }>,
  // Native save/open dialogs for the workspace file; return the chosen path (or
  // null when cancelled). The renderer then drives workspace:saveAs / :open.
  workspaceSaveAsDialog: () => ipcRenderer.invoke('dialog:saveWorkspace') as Promise<string | null>,
  workspaceOpenDialog: () => ipcRenderer.invoke('dialog:openWorkspace') as Promise<string | null>,
  onWorkspaceChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('workspace:changed', handler)
    return () => {
      ipcRenderer.removeListener('workspace:changed', handler)
    }
  },

  // Ctrl+W close-tab shortcut — intercepted in main to prevent Chromium closing the window
  /** Main asks before the window closes or the app quits (WS24-13 leave-chat gate). */
  onRequestClose: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('app:request-close', handler)
    return () => {
      ipcRenderer.removeListener('app:request-close', handler)
    }
  },
  /** Tell main the renderer is handling the close (stops its no-answer timeout). */
  ackClose: (): void => ipcRenderer.send('app:close-ack'),
  /** Answer a close request: true closes or quits, false cancels. */
  respondClose: (proceed: boolean): void => ipcRenderer.send('app:close-response', proceed),
  onCloseTab: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('shortcut:close-tab', handler)
    return () => {
      ipcRenderer.removeListener('shortcut:close-tab', handler)
    }
  },

  // Native menu IPC — macOS dispatches menu actions here; renderer handles them
  onMenuAction: (callback: (action: string) => void): (() => void) => {
    const handler = (_: unknown, action: string): void => callback(action)
    ipcRenderer.on('menu:execute', handler)
    return () => {
      ipcRenderer.removeListener('menu:execute', handler)
    }
  },
  setSpacesMenu: (model: SpacesMenuModel): void => ipcRenderer.send('menu:set-spaces', model),

  // Settings IPC (WS-A-2)
  settingsGet: (key: string) => ipcRenderer.invoke('settings:get', key) as Promise<unknown>,
  settingsGetAll: () => ipcRenderer.invoke('settings:getAll') as Promise<Record<string, unknown>>,
  settingsSet: (key: string, value: unknown) =>
    ipcRenderer.invoke('settings:set', key, value) as Promise<void>,
  settingsReset: (key: string) => ipcRenderer.invoke('settings:reset', key) as Promise<void>,
  settingsGetOverrideKeys: () =>
    ipcRenderer.invoke('settings:getOverrideKeys') as Promise<string[]>,
  settingsSwitchMode: (mode: string, resetCustomizations: boolean) =>
    ipcRenderer.invoke('settings:switchMode', mode, resetCustomizations) as Promise<void>,
  settingsOpenFile: () => ipcRenderer.invoke('settings:openFile') as Promise<void>,
  settingsGetFilePath: () => ipcRenderer.invoke('settings:getFilePath') as Promise<string>,
  settingsWriteFile: (content: string) =>
    ipcRenderer.invoke('settings:writeFile', content) as Promise<void>,
  onSettingsChanged: (
    callback: (settings: Record<string, unknown>, overrideKeys: string[]) => void
  ): (() => void) => {
    const handler = (_: unknown, settings: Record<string, unknown>, overrideKeys: string[]): void =>
      callback(settings, overrideKeys)
    ipcRenderer.on('settings:changed', handler)
    return () => {
      ipcRenderer.removeListener('settings:changed', handler)
    }
  },
  onSettingsOpenFile: (callback: (filePath: string, content: string) => void): (() => void) => {
    const handler = (_: unknown, filePath: string, content: string): void =>
      callback(filePath, content)
    ipcRenderer.on('settings:openFile', handler)
    return () => {
      ipcRenderer.removeListener('settings:openFile', handler)
    }
  },

  // Provider API keys (WS2-8) — plaintext never rides settings:get / getAll.
  secretsStatus: () =>
    ipcRenderer.invoke('secrets:status') as Promise<
      import('../shared/settings/secrets').SecretsStatus
    >,
  secretsSet: (key: import('../shared/settings/secrets').SecretSettingKey, value: string) =>
    ipcRenderer.invoke('secrets:set', key, value) as Promise<void>,
  secretsClear: (key: import('../shared/settings/secrets').SecretSettingKey) =>
    ipcRenderer.invoke('secrets:clear', key) as Promise<void>,
  onSecretsChanged: (
    callback: (status: import('../shared/settings/secrets').SecretsStatus) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      status: import('../shared/settings/secrets').SecretsStatus
    ): void => callback(status)
    ipcRenderer.on('secrets:changed', handler)
    return () => {
      ipcRenderer.removeListener('secrets:changed', handler)
    }
  },
  // Delegator router settings (WS23-11): ladder row status + "Suggest from catalog".
  delegatorLadderStatus: (ladder: import('../shared/delegate/route').TierLadder) =>
    ipcRenderer.invoke('delegator:ladderStatus', ladder) as Promise<
      import('../shared/delegate/route').LadderStatus
    >,
  delegatorSuggestLadder: () =>
    ipcRenderer.invoke('delegator:suggestLadder') as Promise<
      import('../shared/delegate/route').TierLadder
    >,
  // Gemini models an API key or Vertex `agy acp` session lists (WS40-3); [] without one.
  delegatorGeminiModels: () =>
    ipcRenderer.invoke('delegator:geminiModels') as Promise<Array<{ id: string; label?: string }>>,
  // Jev decisions (WS23-3): one sample decision, all transports in order or just one.
  decisionTest: (transport?: import('../shared/decision/types').DecisionTransportId) =>
    ipcRenderer.invoke('decision:test', transport) as Promise<
      import('../shared/decision/types').DecisionTestOutcome
    >,

  // MCP library (configured servers available to agents)
  mcpLibraryList: () =>
    ipcRenderer.invoke('mcpLibrary:list') as Promise<
      import('../shared/mcpRegistry').McpLibraryResult
    >,

  // Appearance IPC (WS-B-1)
  setTitleBarOverlay: (color: string, symbolColor?: string) =>
    ipcRenderer.invoke('window:setTitleBarOverlay', color, symbolColor) as Promise<void>,
  noctaliaStatus: () => ipcRenderer.invoke('theme:noctaliaStatus') as Promise<NoctaliaStatus>,
  noctaliaRetry: () => ipcRenderer.invoke('theme:noctaliaRetry') as Promise<NoctaliaStatus>,
  noctaliaSetup: (version: NoctaliaVersion) =>
    ipcRenderer.invoke('theme:noctaliaSetup', version) as Promise<NoctaliaSetupResult>,
  onNoctaliaChanged: (callback: (status: NoctaliaStatus) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: NoctaliaStatus): void =>
      callback(status)
    ipcRenderer.on('theme:noctaliaChanged', handler)
    return () => {
      ipcRenderer.removeListener('theme:noctaliaChanged', handler)
    }
  },
  setNativeColorMode: (mode: 'system' | 'light' | 'dark') =>
    ipcRenderer.invoke('window:setNativeColorMode', mode) as Promise<void>,

  // File listing for command palette (CMND-02)
  fsListAllFiles: (rootDir: string) =>
    ipcRenderer.invoke('fs:listAllFiles', rootDir) as Promise<string[]>,

  // Recently-modified project files, newest first (WS15 — editor empty state)
  fsRecentFiles: (rootDir: string, limit?: number) =>
    ipcRenderer.invoke('fs:recentFiles', rootDir, limit) as Promise<
      { path: string; modified: number }[]
    >,

  // Slash command discovery for chat typeahead
  listSlashCommands: (projectPath?: string) =>
    ipcRenderer.invoke('slashCommands:list', projectPath) as Promise<
      Array<{ name: string; description: string; argumentHint?: string; source: string }>
    >,

  // Stream parser IPC (WS-A — Phase 3). The main process coalesces events into
  // batched arrays per event-loop turn; unpack and invoke the callback per event
  // so consumers see one StreamEvent at a time (single events tolerated too).
  onParserEvent: (
    callback: (event: import('../shared/streamEvents').StreamEvent) => void
  ): (() => void) => {
    type ParserEventPayload =
      import('../shared/streamEvents').StreamEvent | import('../shared/streamEvents').StreamEvent[]
    const handler = (_: unknown, data: ParserEventPayload): void => {
      if (Array.isArray(data)) {
        for (const event of data) callback(event)
      } else {
        callback(data)
      }
    }
    ipcRenderer.on('parser:event', handler)
    return () => {
      ipcRenderer.removeListener('parser:event', handler)
    }
  },
  onParserCost: (
    callback: (cost: import('../shared/streamEvents').AgentCostData) => void
  ): (() => void) => {
    const handler = (_: unknown, data: import('../shared/streamEvents').AgentCostData): void =>
      callback(data)
    ipcRenderer.on('parser:cost', handler)
    return () => {
      ipcRenderer.removeListener('parser:cost', handler)
    }
  },
  onParserHandoff: (
    callback: (handoff: import('../shared/streamEvents').HandoffData) => void
  ): (() => void) => {
    const handler = (_: unknown, data: import('../shared/streamEvents').HandoffData): void =>
      callback(data)
    ipcRenderer.on('parser:handoff', handler)
    return () => {
      ipcRenderer.removeListener('parser:handoff', handler)
    }
  },

  // Ollama IPC (OLLA-01)
  ollamaGenerate: (prompt: string, model: string, format?: 'json') =>
    ipcRenderer.invoke('ollama:generate', { prompt, model, format }) as Promise<
      | { ok: true; result: string }
      | { ok: false; error: { type: string; message: string; model?: string } }
    >,
  ollamaChat: (
    messages: Array<{ role: string; content: string }>,
    model: string,
    format?: 'json'
  ) =>
    ipcRenderer.invoke('ollama:chat', { messages, model, format }) as Promise<
      | { ok: true; result: string }
      | { ok: false; error: { type: string; message: string; model?: string } }
    >,
  ollamaChatStream: (
    sessionId: string,
    messages: Array<{ role: string; content: string }>,
    model: string,
    numCtx?: number
  ) =>
    ipcRenderer.invoke('ollama:chatStream', { sessionId, messages, model, numCtx }) as Promise<
      | { ok: true; aborted?: boolean }
      | { ok: false; error: { type: string; message: string; model?: string } }
    >,
  ollamaChatAbort: (sessionId: string) => ipcRenderer.send('ollama:chatAbort', { sessionId }),
  onOllamaChatToken: (
    callback: (payload: { sessionId: string; token: string; done?: boolean }) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: { sessionId: string; token: string; done?: boolean }
    ): void => callback(payload)
    ipcRenderer.on('ollama:chatToken', handler)
    return () => {
      ipcRenderer.removeListener('ollama:chatToken', handler)
    }
  },
  ollamaListModels: () =>
    ipcRenderer.invoke('ollama:listModels') as Promise<
      | { ok: true; result: Array<{ name: string; size: number; modified_at: string }> }
      | { ok: false; error: { type: string; message: string } }
    >,
  ollamaModelCapabilities: (model: string) =>
    ipcRenderer.invoke('ollama:modelCapabilities', { model }) as Promise<{ tools: boolean }>,
  // Ollama models (install / update / delete / detect)
  ollamaPull: (model: string) =>
    ipcRenderer.invoke('ollama:pull', { model }) as Promise<
      import('@shared/ollamaRegistry').OllamaPullResult
    >,
  ollamaPullAbort: (model: string) => ipcRenderer.send('ollama:pullAbort', { model }),
  onOllamaPullProgress: (
    callback: (payload: import('@shared/ollamaRegistry').OllamaPullProgress) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: import('@shared/ollamaRegistry').OllamaPullProgress
    ): void => callback(payload)
    ipcRenderer.on('ollama:pullProgress', handler)
    return () => {
      ipcRenderer.removeListener('ollama:pullProgress', handler)
    }
  },
  ollamaDelete: (model: string) =>
    ipcRenderer.invoke('ollama:delete', { model }) as Promise<
      import('@shared/ollamaRegistry').OllamaDeleteResult
    >,
  ollamaDetect: () =>
    ipcRenderer.invoke('ollama:detect') as Promise<import('@shared/ollamaRegistry').OllamaStatus>,
  // Provider usage (plan windows + credits per agent brand, for the chat HUD)
  usageGet: (brand: import('@shared/adapters/types').AgentBrand) =>
    ipcRenderer.invoke('usage:get', brand) as Promise<
      import('@shared/providerUsage').ProviderUsageSnapshot | null
    >,
  usageGetAll: () =>
    ipcRenderer.invoke('usage:getAll') as Promise<
      import('@shared/providerUsage').ProviderUsageSnapshot[]
    >,
  usageRefresh: (brand: import('@shared/adapters/types').AgentBrand) =>
    ipcRenderer.invoke('usage:refresh', brand) as Promise<
      import('@shared/providerUsage').ProviderUsageSnapshot
    >,
  usageActivity: (brand: import('@shared/adapters/types').AgentBrand) =>
    ipcRenderer.invoke('usage:activity', brand) as Promise<void>,
  usageProbeSignIn: () => ipcRenderer.invoke('usage:probeSignIn') as Promise<void>,
  usageSetBackground: (brands: import('@shared/adapters/types').AgentBrand[]) =>
    ipcRenderer.invoke('usage:background', brands) as Promise<void>,
  onUsageUpdate: (
    callback: (snapshot: import('@shared/providerUsage').ProviderUsageSnapshot) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      snapshot: import('@shared/providerUsage').ProviderUsageSnapshot
    ): void => callback(snapshot)
    ipcRenderer.on('usage:update', handler)
    return () => {
      ipcRenderer.removeListener('usage:update', handler)
    }
  },
  familiarStatus: () =>
    ipcRenderer.invoke('familiar:status') as Promise<
      import('@shared/familiar/types').FamiliarStatus
    >,
  familiarSaveAvatar: (avatar: import('@shared/familiar/types').FamiliarAvatar | null) =>
    ipcRenderer.invoke('familiar:saveAvatar', avatar) as Promise<
      import('@shared/familiar/types').FamiliarAvatar | null
    >,
  familiarRuns: (query?: import('@shared/familiar/types').FamiliarRunQuery) =>
    ipcRenderer.invoke('familiar:runs', query) as Promise<import('@shared/familiar/types').Run[]>,
  familiarInbox: () =>
    ipcRenderer.invoke('familiar:inbox') as Promise<import('@shared/familiar/types').InboxItem[]>,
  familiarCards: (limit?: number) =>
    ipcRenderer.invoke('familiar:cards:list', limit) as Promise<
      import('@shared/familiar/types').FamiliarFeedCard[]
    >,
  familiarMarkCardRead: (cardId: string) =>
    ipcRenderer.invoke('familiar:cards:markRead', cardId) as Promise<
      import('@shared/familiar/types').FamiliarCard | null
    >,
  familiarDecideProposal: (cardId: string, decision: 'approve' | 'reject') =>
    ipcRenderer.invoke('familiar:proposals:decide', cardId, decision) as Promise<
      import('@shared/familiar/types').FamiliarCard
    >,
  familiarCancelScheduled: (requestId: string) =>
    ipcRenderer.invoke('familiar:requests:cancel-scheduled', requestId) as Promise<
      import('@shared/familiar/types').FamiliarCard
    >,
  familiarTrustMcp: (approvalId: string, level: 'read' | 'all') =>
    ipcRenderer.invoke('familiar:approvals:trustMcp', approvalId, level) as Promise<
      import('@shared/familiar/types').FamiliarCard
    >,
  familiarMcpServers: (projectRoot: string | null, accessId?: string) =>
    ipcRenderer.invoke('familiar:mcpServers', projectRoot, accessId) as Promise<string[]>,
  familiarApprove: (approvalId: string) =>
    ipcRenderer.invoke('familiar:approve', approvalId) as Promise<
      import('@shared/familiar/types').Approval
    >,
  familiarDeny: (approvalId: string) =>
    ipcRenderer.invoke('familiar:deny', approvalId) as Promise<
      import('@shared/familiar/types').Approval
    >,
  familiarAssign: (taskId: string) =>
    ipcRenderer.invoke('familiar:assign', taskId) as Promise<import('@shared/familiar/types').Run>,
  familiarUnassign: (taskId: string) =>
    ipcRenderer.invoke('familiar:unassign', taskId) as Promise<void>,
  familiarLoginItem: () =>
    ipcRenderer.invoke('familiar:loginItem') as Promise<
      import('@shared/familiar/types').FamiliarLoginItem
    >,
  familiarConnectorStatus: () =>
    ipcRenderer.invoke('familiar:connectorStatus') as Promise<
      import('@shared/familiar/types').FamiliarConnectorStatus
    >,
  familiarConnectorPair: () =>
    ipcRenderer.invoke('familiar:connectorPair') as Promise<
      import('@shared/familiar/types').ConnectorPairCode
    >,
  familiarConnectorUnpair: () => ipcRenderer.invoke('familiar:connectorUnpair') as Promise<void>,
  familiarConnectorTest: () => ipcRenderer.invoke('familiar:connectorTest') as Promise<void>,
  familiarRunEvents: (runId: string, query?: import('@shared/familiar/types').RunEventQuery) =>
    ipcRenderer.invoke('familiar:runEvents', runId, query) as Promise<
      import('@shared/familiar/types').RunEvent[]
    >,
  familiarResume: (runId: string) =>
    ipcRenderer.invoke('familiar:resume', runId) as Promise<import('@shared/familiar/types').Run>,
  familiarDiscard: (runId: string) =>
    ipcRenderer.invoke('familiar:discard', runId) as Promise<void>,
  familiarSteer: (runId: string, text: string, opts?: { interrupt?: boolean; cardId?: string }) =>
    ipcRenderer.invoke('familiar:runs:steer', runId, text, opts) as Promise<
      import('@shared/familiar/types').RunSteerResult
    >,
  familiarSupervise: (input: import('@shared/familiar/types').SuperviseInput) =>
    ipcRenderer.invoke('familiar:supervise', input) as Promise<
      import('@shared/familiar/types').Run
    >,
  familiarReplyToRequest: (cardId: string, text: string) =>
    ipcRenderer.invoke('familiar:requests:reply', cardId, text) as Promise<
      import('@shared/familiar/types').Run
    >,
  familiarRefileRequest: (cardId: string, directiveId: string) =>
    ipcRenderer.invoke('familiar:requests:refile', cardId, directiveId) as Promise<
      import('@shared/familiar/types').RequestFiling
    >,
  familiarMedia: (path: string) => ipcRenderer.invoke('familiar:media', path) as Promise<string>,
  familiarLinkPreview: (url: string) =>
    ipcRenderer.invoke('familiar:link-preview', url) as Promise<
      import('@shared/familiar/types').LinkPreview | null
    >,
  familiarCatchUpRun: (sourceId: string) =>
    ipcRenderer.invoke('familiar:catchUpRun', sourceId) as Promise<void>,
  familiarCatchUpSkip: (sourceId: string) =>
    ipcRenderer.invoke('familiar:catchUpSkip', sourceId) as Promise<void>,
  familiarSchedules: () =>
    ipcRenderer.invoke('familiar:schedules') as Promise<
      import('../shared/familiar/types').FamiliarSchedule[]
    >,
  familiarSchedulePause: (sourceId: string) =>
    ipcRenderer.invoke('familiar:schedulePause', sourceId) as Promise<void>,
  familiarScheduleResume: (sourceId: string) =>
    ipcRenderer.invoke('familiar:scheduleResume', sourceId) as Promise<void>,
  familiarScheduleRunNow: (sourceId: string) =>
    ipcRenderer.invoke('familiar:scheduleRunNow', sourceId) as Promise<void>,
  familiarScheduleDelete: (sourceId: string) =>
    ipcRenderer.invoke('familiar:scheduleDelete', sourceId) as Promise<void>,
  familiarScheduleMove: (requestId: string, at: number) =>
    ipcRenderer.invoke('familiar:scheduleMove', requestId, at) as Promise<void>,
  familiarBriefs: (limit?: number) =>
    ipcRenderer.invoke('familiar:briefs', limit) as Promise<
      import('@shared/familiar/types').FamiliarBrief[]
    >,
  familiarGenerateBrief: () =>
    ipcRenderer.invoke('familiar:generateBrief') as Promise<
      import('@shared/familiar/types').FamiliarBrief
    >,
  familiarRefreshCatalog: () =>
    ipcRenderer.invoke('familiar:refreshCatalog') as Promise<
      import('@shared/familiar/types').CatalogRefreshSummary
    >,
  familiarUpkeepTemplates: () =>
    ipcRenderer.invoke('familiar:upkeepTemplates') as Promise<
      import('@shared/familiar/types').UpkeepTemplateInfo[]
    >,
  familiarOwnerships: (query?: import('@shared/familiar/types').FamiliarOwnershipQuery) =>
    ipcRenderer.invoke('familiar:ownerships:list', query) as Promise<
      import('@shared/familiar/types').WorkstreamOwnership[]
    >,
  familiarOwnWorkstream: (input: import('@shared/familiar/types').WorkstreamOwnershipInput) =>
    ipcRenderer.invoke('familiar:ownerships:own', input) as Promise<
      import('@shared/familiar/types').WorkstreamOwnership
    >,
  familiarReleaseWorkstream: (ownershipId: string) =>
    ipcRenderer.invoke('familiar:ownerships:release', ownershipId) as Promise<
      import('@shared/familiar/types').WorkstreamOwnership
    >,
  familiarChains: (query?: import('@shared/familiar/types').FamiliarChainQuery) =>
    ipcRenderer.invoke('familiar:chains:list', query) as Promise<
      import('@shared/familiar/types').Chain[]
    >,
  familiarPauseChain: (chainId: string) =>
    ipcRenderer.invoke('familiar:chains:pause', chainId) as Promise<
      import('@shared/familiar/types').Chain
    >,
  familiarResumeChain: (chainId: string) =>
    ipcRenderer.invoke('familiar:chains:resume', chainId) as Promise<
      import('@shared/familiar/types').Chain
    >,
  familiarStopChain: (chainId: string) =>
    ipcRenderer.invoke('familiar:chains:stop', chainId) as Promise<
      import('@shared/familiar/types').Chain
    >,
  familiarRetryChainStep: (chainId: string, note?: string, discardChanges?: boolean) =>
    ipcRenderer.invoke('familiar:chains:retry', chainId, note, discardChanges) as Promise<
      import('@shared/familiar/types').Run
    >,
  familiarSkipChainStep: (chainId: string) =>
    ipcRenderer.invoke('familiar:chains:skip', chainId) as Promise<
      import('@shared/familiar/types').Chain
    >,
  familiarRetryLanding: (chainId: string) =>
    ipcRenderer.invoke('familiar:chains:retryLanding', chainId) as Promise<
      import('@shared/familiar/types').Chain
    >,
  familiarPlanChain: (query: import('@shared/familiar/types').ChainPlanQuery) =>
    ipcRenderer.invoke('familiar:chains:plan', query) as Promise<
      import('@shared/familiar/types').ChainPlan
    >,
  familiarExportBrief: (day: string, projectRoot: string) =>
    ipcRenderer.invoke('familiar:exportBrief', day, projectRoot) as Promise<
      import('@shared/familiar/types').BriefExportResult
    >,
  familiarAccesses: () =>
    ipcRenderer.invoke('familiar:accesses') as Promise<
      import('@shared/familiar/types').ProjectAccess[]
    >,
  familiarSaveAccess: (input: import('@shared/familiar/types').ProjectAccessInput) =>
    ipcRenderer.invoke('familiar:accesses:save', input) as Promise<
      import('@shared/familiar/types').ProjectAccess
    >,
  familiarDirectives: () =>
    ipcRenderer.invoke('familiar:directives') as Promise<
      import('@shared/familiar/types').Directive[]
    >,
  familiarSaveDirective: (input: import('@shared/familiar/types').DirectiveInput) =>
    ipcRenderer.invoke('familiar:directives:save', input) as Promise<
      import('@shared/familiar/types').Directive
    >,
  familiarApproveDirective: (directiveId: string) =>
    ipcRenderer.invoke('familiar:directives:approve', directiveId) as Promise<
      import('@shared/familiar/types').Directive
    >,
  familiarSetDefaultDirective: (directiveId: string) =>
    ipcRenderer.invoke('familiar:directives:setDefault', directiveId) as Promise<
      import('@shared/familiar/types').Directive
    >,
  familiarDeleteDirective: (directiveId: string) =>
    ipcRenderer.invoke('familiar:directives:delete', directiveId) as Promise<
      import('@shared/familiar/types').Directive
    >,
  familiarApproveAccess: (accessId: string) =>
    ipcRenderer.invoke('familiar:accesses:approve', accessId) as Promise<
      import('@shared/familiar/types').ProjectAccess
    >,
  familiarPauseAccesses: (accessIds?: string[]) =>
    ipcRenderer.invoke('familiar:accesses:pause', accessIds) as Promise<
      import('@shared/familiar/types').ProjectAccess[]
    >,
  familiarResumeAccesses: (accessIds?: string[]) =>
    ipcRenderer.invoke('familiar:accesses:resume', accessIds) as Promise<
      import('@shared/familiar/types').ProjectAccess[]
    >,
  familiarRunWorkspace: (runId: string) =>
    ipcRenderer.invoke('familiar:runWorkspace', runId) as Promise<
      import('@shared/familiar/types').RunWorkspace
    >,
  familiarRunDiff: (runId: string) =>
    ipcRenderer.invoke('familiar:runDiff', runId) as Promise<
      import('@shared/familiar/types').RunFileDiff[]
    >,
  familiarCheckoutRunBranch: (runId: string) =>
    ipcRenderer.invoke('familiar:checkoutRunBranch', runId) as Promise<void>,
  familiarContinueInChat: (runId: string, conversationId: string) =>
    ipcRenderer.invoke('familiar:continueInChat', runId, conversationId) as Promise<
      import('@shared/familiar/types').ContinueInChatPlan
    >,
  onFamiliarNotice: (
    callback: (notice: import('@shared/familiar/types').FamiliarNotice) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      notice: import('@shared/familiar/types').FamiliarNotice
    ): void => callback(notice)
    ipcRenderer.on('familiar:notice', handler)
    return () => {
      ipcRenderer.removeListener('familiar:notice', handler)
    }
  },
  notify: (req: import('@shared/notifications').NotifyRequest) => {
    ipcRenderer.send('notifications:notify', req)
  },
  notificationTest: () => ipcRenderer.invoke('notifications:test') as Promise<void>,
  notificationNtfyTest: () => ipcRenderer.invoke('notifications:ntfyTest') as Promise<void>,
  onNotificationActivate: (
    callback: (target: import('@shared/notifications').NotificationTarget) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      target: import('@shared/notifications').NotificationTarget
    ): void => callback(target)
    ipcRenderer.on('notifications:activate', handler)
    return () => {
      ipcRenderer.removeListener('notifications:activate', handler)
    }
  },
  onNotificationToast: (
    callback: (toast: import('@shared/notifications').NotificationToast) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      toast: import('@shared/notifications').NotificationToast
    ): void => callback(toast)
    ipcRenderer.on('notifications:toast', handler)
    return () => {
      ipcRenderer.removeListener('notifications:toast', handler)
    }
  },
  onFamiliarChanged: (
    callback: (change: import('@shared/familiar/types').FamiliarChange) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      change: import('@shared/familiar/types').FamiliarChange
    ): void => callback(change)
    ipcRenderer.on('familiar:changed', handler)
    return () => {
      ipcRenderer.removeListener('familiar:changed', handler)
    }
  },
  ollamaInstallCommand: () =>
    ipcRenderer.invoke('ollama:installCommand') as Promise<
      import('@shared/ollamaRegistry').OllamaInstallCommand
    >,
  ollamaOpenExternal: (url: string) =>
    ipcRenderer.invoke('ollama:openExternal', url) as Promise<void>,

  // HTTP-agentic provider catalog (OpenRouter, …) — key-gated; NOT_CONFIGURED when unset.
  httpAgenticListModels: (brand: import('../shared/adapters/types').AgentBrand, force?: boolean) =>
    ipcRenderer.invoke(
      'httpAgentic:listModels',
      brand,
      force ? { force: true } : undefined
    ) as Promise<import('../shared/httpAgentic').CatalogListResult>,
  // Catalog prices for agent runs' estimated cost, keyed by `runPricingKey`.
  httpAgenticRunPricing: (reqs: import('@shared/agents/runCost').RunPricingRequest[]) =>
    ipcRenderer.invoke('httpAgentic:runPricing', reqs) as Promise<
      Record<string, import('@shared/agents/runCost').RunPricing | null>
    >,

  // Antigravity model catalog: a short `agy acp` session on the configured sign-in.
  antigravityListModels: (force?: boolean) =>
    ipcRenderer.invoke('antigravity:listModels', force === true) as Promise<
      import('../shared/antigravityCatalog').AntigravityModelList
    >,
  antigravityIsInstalled: () => ipcRenderer.invoke('antigravity:isInstalled') as Promise<boolean>,

  // Kiro model/mode catalog — discovered through a throwaway ACP session in
  // main and kept current by live sessions (`kiro:catalogChanged`).
  kiroListModels: (force?: boolean) =>
    ipcRenderer.invoke('kiro:listModels', force === true) as Promise<
      import('../shared/kiroCatalog').KiroCatalogResult
    >,
  onKiroCatalogChanged: (
    callback: (result: import('../shared/kiroCatalog').KiroCatalogResult) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      result: import('../shared/kiroCatalog').KiroCatalogResult
    ): void => callback(result)
    ipcRenderer.on('kiro:catalogChanged', handler)
    return () => ipcRenderer.removeListener('kiro:catalogChanged', handler)
  },

  // Capability detection — which agent CLIs / bundled engines are present
  capabilitiesDetect: () =>
    ipcRenderer.invoke('capabilities:detect') as Promise<
      import('@shared/capabilities').CapabilityMap
    >,
  capabilitiesRefresh: () =>
    ipcRenderer.invoke('capabilities:refresh') as Promise<
      import('@shared/capabilities').CapabilityMap
    >,

  // Storage (WS20-13): what Kleron keeps on disk, and reclaiming it
  storageUsage: () =>
    ipcRenderer.invoke('storage:usage') as Promise<import('@shared/storage').StorageUsage>,
  storageChatDetail: (hash: string) =>
    ipcRenderer.invoke('storage:chatDetail', hash) as Promise<
      import('@shared/storage').ChatDbDetail
    >,
  storageRun: (action: import('@shared/storage').StorageAction) =>
    ipcRenderer.invoke('storage:run', action) as Promise<
      import('@shared/storage').StorageActionResult
    >,
  storageCompact: (hash: string) =>
    ipcRenderer.invoke('storage:compact', hash) as Promise<
      import('@shared/storage').StorageActionResult
    >,

  // Speech IPC (SPEECH-P1) — main-process providers only (system runs renderer-side)
  speechSynthesize: (
    id: string,
    provider: SpeechTtsProvider,
    opts: { text: string; voice?: string; rate?: number }
  ) =>
    ipcRenderer.invoke('speech:synthesize', { id, provider, opts }) as Promise<
      | { ok: true; result: { audio: Uint8Array; mime: 'audio/wav' } }
      | { ok: false; error: { type: string; message: string } }
    >,
  speechSynthesizeAbort: (id: string, provider: SpeechTtsProvider) =>
    ipcRenderer.send('speech:synthesizeAbort', { id, provider }),
  speechListVoices: (provider: SpeechTtsProvider) =>
    ipcRenderer.invoke('speech:listVoices', { provider }) as Promise<
      | { ok: true; result: Array<{ id: string; label: string; lang: string }> }
      | { ok: false; error: { type: string; message: string } }
    >,
  speechTranscribe: (id: string, provider: SpeechSttProvider, opts: TranscribeOptions) =>
    ipcRenderer.invoke('speech:transcribe', { id, provider, opts }) as Promise<
      | { ok: true; result: { text: string } }
      | { ok: false; error: { type: string; message: string } }
    >,
  speechTranscribeAbort: (id: string, provider: SpeechSttProvider) =>
    ipcRenderer.send('speech:transcribeAbort', { id, provider }),
  speechEnsureWhisper: (opts: EnsureSttOptions) =>
    ipcRenderer.invoke('speech:ensureWhisper', { opts }) as Promise<
      { ok: true } | { ok: false; error: { type: string; message: string } }
    >,
  onWhisperInstallProgress: (callback: (payload: WhisperInstallProgress) => void): (() => void) => {
    const handler = (_: unknown, payload: WhisperInstallProgress): void => callback(payload)
    ipcRenderer.on('speech:whisperInstallProgress', handler)
    return () => {
      ipcRenderer.removeListener('speech:whisperInstallProgress', handler)
    }
  },

  // Formatter config IPC
  formatterResolveConfig: () =>
    ipcRenderer.invoke('formatter:resolveConfig') as Promise<{
      biome: Record<string, unknown> | null
    }>,
  formatterPrettierFormat: (source: string, filePath: string) =>
    ipcRenderer.invoke('formatter:prettier-format', { source, filePath }) as Promise<
      | { ok: true; code: string }
      | { ok: false; error: string }
      | { fallback: true; config: Record<string, unknown> | null }
    >,
  formatterBiomeFormat: (source: string, languageId: string, filePath?: string) =>
    ipcRenderer.invoke('formatter:biome-format', { source, languageId, filePath }) as Promise<
      { ok: true; code: string } | { ok: false; error: string }
    >,
  rustFormat: (source: string, filePath: string) =>
    ipcRenderer.invoke('rust:format', { source, filePath }) as Promise<
      { ok: true; code: string } | { ok: false; error: string }
    >,
  // Language servers (WS15-6) — one request channel, one notify channel, two
  // push channels. `lspNotify` is `send` rather than `invoke` because document
  // sync runs on the typing path and has no answer worth awaiting.
  lspRequest: <K extends LspRequestKind>(kind: K, params: LspRequestParams<K>) =>
    ipcRenderer.invoke('lsp:request', { kind, params }) as Promise<LspResult<LspRequestResult<K>>>,
  lspNotify: (notification: LspNotification): void => {
    ipcRenderer.send('lsp:notify', notification)
  },
  lspStatuses: () => ipcRenderer.invoke('lsp:status') as Promise<LspServerStatus[]>,
  lspLanguages: () => ipcRenderer.invoke('lsp:languages') as Promise<string[]>,
  lspRegistry: () => ipcRenderer.invoke('lsp:registry') as Promise<LspRegistrySnapshot>,
  // Your own servers in lsp.json: `at.index` puts a removed server back where it was (Undo).
  lspAddUserServer: (
    input: LspUserServerInput,
    at?: { scope?: LspUserServerScope; index?: number }
  ) => ipcRenderer.invoke('lsp:addUserServer', input, at) as Promise<LspAddServerResult>,
  lspUpdateUserServer: (scope: LspUserServerScope, id: string, input: LspUserServerInput) =>
    ipcRenderer.invoke('lsp:updateUserServer', scope, id, input) as Promise<LspAddServerResult>,
  lspRemoveUserServer: (scope: LspUserServerScope, id: string) =>
    ipcRenderer.invoke('lsp:removeUserServer', scope, id) as Promise<LspRemoveServerResult>,
  onLspRegistryChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('lsp:registryChanged', handler)
    return () => {
      ipcRenderer.removeListener('lsp:registryChanged', handler)
    }
  },
  onLspDiagnostics: (callback: (payload: LspDiagnosticsPayload) => void): (() => void) => {
    const handler = (_: unknown, payload: LspDiagnosticsPayload): void => callback(payload)
    ipcRenderer.on('lsp:diagnostics', handler)
    return () => {
      ipcRenderer.removeListener('lsp:diagnostics', handler)
    }
  },
  onLspServerStatus: (callback: (status: LspServerStatus) => void): (() => void) => {
    const handler = (_: unknown, status: LspServerStatus): void => callback(status)
    ipcRenderer.on('lsp:serverStatus', handler)
    return () => {
      ipcRenderer.removeListener('lsp:serverStatus', handler)
    }
  },
  onLspReleased: (callback: (payload: LspReleasedPayload) => void): (() => void) => {
    const handler = (_: unknown, payload: LspReleasedPayload): void => callback(payload)
    ipcRenderer.on('lsp:released', handler)
    return () => {
      ipcRenderer.removeListener('lsp:released', handler)
    }
  },

  // External editor IPC (M1 — WS-E)
  editorOpenExternal: (filePath: string, line?: number) =>
    ipcRenderer.invoke('editor:openExternal', filePath, line) as Promise<{
      ok: boolean
      error?: string
    }>,

  // Preview Mode (Phase X — WS-A) — preview session lifecycle.
  // detectSupport, create/start/stop/sleep/wake/list, mount surface
  // (setBounds/setVisible), and the raw CDP escape hatch are wired here.
  previewDetectSupport: (projectRoot: string) =>
    ipcRenderer.invoke('preview:detectSupport', projectRoot) as Promise<
      import('@shared/preview/preview').ProjectSupport
    >,
  previewCreate: (opts: import('@shared/preview/preview').CreatePreviewSessionOptions) =>
    ipcRenderer.invoke('preview:create', opts) as Promise<
      import('@shared/preview/preview').PreviewSession
    >,
  previewStart: (sessionId: string) =>
    ipcRenderer.invoke('preview:start', sessionId) as Promise<
      import('@shared/preview/preview').PreviewSession
    >,
  previewStop: (sessionId: string) =>
    ipcRenderer.invoke('preview:stop', sessionId) as Promise<void>,
  previewSleep: (sessionId: string) =>
    ipcRenderer.invoke('preview:sleep', sessionId) as Promise<void>,
  previewWake: (sessionId: string) =>
    ipcRenderer.invoke('preview:wake', sessionId) as Promise<
      import('@shared/preview/preview').PreviewSession
    >,
  previewRestart: (sessionId: string) =>
    ipcRenderer.invoke('preview:restart', sessionId) as Promise<
      import('@shared/preview/preview').PreviewSession
    >,
  previewList: () =>
    ipcRenderer.invoke('preview:list') as Promise<
      Array<import('@shared/preview/preview').PreviewSession>
    >,
  previewSetBounds: (
    sessionId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ) => ipcRenderer.send('preview:setBounds', { sessionId, bounds }),
  previewSetVisible: (sessionId: string, visible: boolean) =>
    ipcRenderer.send('preview:setVisible', { sessionId, visible }),
  /** Page zoom for the embedded view (1 = 100%); main clamps and re-applies across navigations. */
  previewSetZoom: (sessionId: string, factor: number) =>
    ipcRenderer.send('preview:setZoom', { sessionId, factor }),
  previewSendCommand: <T = unknown>(sessionId: string, method: string, params?: object) =>
    ipcRenderer.invoke('preview:sendCommand', {
      sessionId,
      method,
      params
    }) as Promise<T>,
  previewCapturePage: (sessionId: string) =>
    ipcRenderer.invoke('preview:capturePage', sessionId) as Promise<string | null>,
  /**
   * Subscribe to lifecycle events pushed from the manager. Discriminate on
   * `payload.type` — see PreviewSessionEvents in @shared/preview/preview for
   * the per-event payload shape.
   */
  onPreviewEvent: (callback: (event: { type: string; payload: unknown }) => void): (() => void) => {
    const handler = (_: unknown, event: { type: string; payload: unknown }): void => callback(event)
    ipcRenderer.on('preview:event', handler)
    return () => {
      ipcRenderer.removeListener('preview:event', handler)
    }
  },
  /** Subscribe to agent preview-control grant changes (WS18-2 "agent is driving" indicator). */
  onPreviewAgentControl: (
    callback: (payload: { conversationId: string; active: boolean; tiers: string[] }) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: { conversationId: string; active: boolean; tiers: string[] }
    ): void => callback(payload)
    ipcRenderer.on('preview:agent-control', handler)
    return () => {
      ipcRenderer.removeListener('preview:agent-control', handler)
    }
  },
  /** An agent tool needs the Preview panel shown (WS18-7): reveal it without taking focus. */
  onKleronOpenPreview: (callback: (payload: { sessionId: string }) => void): (() => void) => {
    const handler = (_: unknown, payload: { sessionId: string }): void => callback(payload)
    ipcRenderer.on('kleron:open-preview', handler)
    return () => {
      ipcRenderer.removeListener('kleron:open-preview', handler)
    }
  },
  /** User-initiated revoke of a conversation's preview-control grant. */
  previewRevokeAgentControl: (conversationId: string): Promise<void> =>
    ipcRenderer.invoke('preview:revokeAgentControl', conversationId) as Promise<void>,

  // Preview build config IPC (per-folder — pass the active repo path so each
  // workspace folder keeps its own configs; omitting it targets the PM root)
  previewConfigGet: (projectPath?: string) =>
    ipcRenderer.invoke('preview-config:get', projectPath) as Promise<
      import('../shared/previewConfig').ResolvedPreviewConfig
    >,
  previewConfigSetConfigs: (
    configs: import('../shared/previewConfig').PreviewBuildConfig[],
    projectPath?: string
  ) => ipcRenderer.invoke('preview-config:setConfigs', configs, projectPath) as Promise<void>,
  previewConfigSetActive: (id: string, projectPath?: string) =>
    ipcRenderer.invoke('preview-config:setActive', id, projectPath) as Promise<void>,
  onPreviewConfigChanged: (
    callback: (payload: {
      projectPath: string
      config: import('../shared/previewConfig').ProjectPreviewConfig
    }) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: {
        projectPath: string
        config: import('../shared/previewConfig').ProjectPreviewConfig
      }
    ): void => callback(payload)
    ipcRenderer.on('preview-config:changed', handler)
    return () => {
      ipcRenderer.removeListener('preview-config:changed', handler)
    }
  },

  // Widget plugin IPC
  widgetsDiscover: () => ipcRenderer.invoke('widgets:discover') as Promise<WidgetDiscoveryResult[]>,
  widgetsReload: () => ipcRenderer.invoke('widgets:reload') as Promise<WidgetDiscoveryResult[]>,
  widgetsOpenExternal: (url: string) =>
    ipcRenderer.invoke('widgets:openExternal', url) as Promise<void>,
  widgetsOpenFolder: (id?: string) => ipcRenderer.invoke('widgets:openFolder', id) as Promise<void>,
  // WS3-3 capability dispatcher — the renderer forwards origin-checked widget
  // calls here; main authorizes (deny-by-default) and executes.
  widgetsCall: (req: { widgetId: string; name: string; args?: Record<string, unknown> }) =>
    ipcRenderer.invoke('widgets:call', req) as Promise<
      { ok: true; data?: unknown } | { ok: false; error: string }
    >,

  // Chat persistence IPC (M3 — P1)
  chatCreateConversation: (
    input: import('../shared/chatDb').CreateConversationInput,
    scope?: import('../shared/chatDb').ChatCreateTarget
  ) =>
    ipcRenderer.invoke('chat:createConversation', input, scope) as Promise<
      import('../shared/chatDb').Conversation
    >,
  chatGetConversation: (id: string) =>
    ipcRenderer.invoke('chat:getConversation', id) as Promise<
      import('../shared/chatDb').Conversation | null
    >,
  chatListConversations: (scope?: import('../shared/chatDb').ChatScope) =>
    ipcRenderer.invoke('chat:listConversations', scope) as Promise<
      import('../shared/chatDb').Conversation[]
    >,
  chatListConversationSummaries: (scope?: import('../shared/chatDb').ChatScope) =>
    ipcRenderer.invoke('chat:listConversationSummaries', scope) as Promise<
      import('../shared/chatDb').ConversationSummary[]
    >,
  chatUpdateConversation: (id: string, input: import('../shared/chatDb').UpdateConversationInput) =>
    ipcRenderer.invoke('chat:updateConversation', { id, input }) as Promise<void | null>,
  chatDeleteConversation: (id: string) =>
    ipcRenderer.invoke('chat:deleteConversation', id) as Promise<void | null>,
  chatAddMessage: (conversationId: string, input: import('../shared/chatDb').CreateMessageInput) =>
    ipcRenderer.invoke('chat:addMessage', { conversationId, input }) as Promise<
      import('../shared/chatDb').PersistedChatMessage | null
    >,
  // Overloaded: with page options → ChatMessagesPage envelope; without → full
  // ascending history (legacy shape, byte-for-byte what existing callers get).
  chatGetMessages: ((
    conversationId: string,
    options?: import('../shared/chatDb').ChatMessagesPageOptions
  ) => ipcRenderer.invoke('chat:getMessages', conversationId, options)) as {
    (conversationId: string): Promise<import('../shared/chatDb').PersistedChatMessage[]>
    (
      conversationId: string,
      options: import('../shared/chatDb').ChatMessagesPageOptions
    ): Promise<import('../shared/chatDb').ChatMessagesPage>
  },
  chatDeleteMessage: (conversationId: string, messageId: string) =>
    ipcRenderer.invoke('chat:deleteMessage', { conversationId, messageId }) as Promise<void | null>,
  chatSearchMessages: (query: string, scope?: import('../shared/chatDb').ChatScope) =>
    ipcRenderer.invoke('chat:searchMessages', query, scope) as Promise<
      import('../shared/chatDb').ChatSearchResult[]
    >,
  chatPruneConversations: (maxCount: number, scope?: import('../shared/chatDb').ChatScope) =>
    ipcRenderer.invoke('chat:pruneConversations', maxCount, scope) as Promise<number>,
  chatUpsertAgentRun: (input: import('../shared/chatDb').UpsertAgentRunInput) =>
    ipcRenderer.invoke('chat:upsertAgentRun', input) as Promise<void | null>,
  chatListAgentRuns: () =>
    ipcRenderer.invoke('chat:listAgentRuns') as Promise<
      import('../shared/chatDb').PersistedAgentRun[]
    >,
  chatDeleteAgentRun: (conversationId: string, model: string) =>
    ipcRenderer.invoke('chat:deleteAgentRun', conversationId, model) as Promise<void | null>,
  chatUpsertSubagentRun: (input: import('../shared/chatDb').UpsertSubagentRunInput) =>
    ipcRenderer.invoke('chat:upsertSubagentRun', input) as Promise<void | null>,
  chatListSubagentRuns: (conversationId: string) =>
    ipcRenderer.invoke('chat:listSubagentRuns', conversationId) as Promise<
      import('../shared/chatDb').PersistedSubagentRun[]
    >,
  chatCountSubagentRuns: () =>
    ipcRenderer.invoke('chat:countSubagentRuns') as Promise<
      Record<string, import('../shared/chatDb').SubagentRunCounts>
    >,

  // Claude stream session IPC (M3 — B3)
  claudeStreamStart: (opts: {
    conversationId: string
    cwd: string
    model?: string
    effort?: string
    resumeSessionId?: string
    /** With `resumeSessionId`: fork that session rather than continue it (Claude, Kiro). */
    forkSession?: boolean
    brand?: string
    agentLabel?: string
  }) => ipcRenderer.invoke('claudeStream:start', opts) as Promise<string>,
  claudeStreamSendUser: (conversationId: string, text: string, images?: AgentImageBlock[]) =>
    ipcRenderer.invoke('claudeStream:sendUser', conversationId, text, images) as Promise<boolean>,
  claudeStreamInterrupt: (conversationId: string, opts?: { endCommands?: boolean }) =>
    ipcRenderer.invoke('claudeStream:interrupt', conversationId, opts) as Promise<void>,
  claudeStreamSetPermissionMode: (
    conversationId: string,
    mode: 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'
  ) =>
    ipcRenderer.invoke('claudeStream:setPermissionMode', conversationId, mode) as Promise<boolean>,
  claudeStreamRespondToPermission: (conversationId: string, decision: PermissionDecision) =>
    ipcRenderer.invoke('claudeStream:respondToPermission', conversationId, decision) as Promise<{
      delivered: boolean
      needsResume: boolean
    }>,
  claudeStreamEnd: (conversationId: string) =>
    ipcRenderer.invoke('claudeStream:end', conversationId) as Promise<void>,
  claudeStreamIsAlive: (conversationId: string) =>
    ipcRenderer.invoke('claudeStream:isAlive', conversationId) as Promise<boolean>,
  claudeStreamGetAgent: (conversationId: string) =>
    ipcRenderer.invoke('claudeStream:getAgent', conversationId) as Promise<{
      brand: import('../shared/adapters/types').AgentBrand
      model?: string
    } | null>,
  claudeStreamLostResume: (conversationId: string) =>
    ipcRenderer.invoke('claudeStream:lostResume', conversationId) as Promise<boolean>,
  claudeStreamGetActiveTurn: (
    conversationId: string
  ): Promise<import('../shared/streamEvents').ActiveTurnSnapshot | null> =>
    ipcRenderer.invoke('claudeStream:getActiveTurn', conversationId),

  // Kleron MCP bridge (0.9 — runtime adapter)
  kleronMcpIssueSession: (opts: {
    conversationId: string
    brand: import('../shared/adapters/types').AgentBrand
    agentLabel?: string
    transport?: 'one-shot' | 'stream-session'
    terminalId?: string
    wantsConfigFile?: boolean
  }) =>
    ipcRenderer.invoke('kleronMcp:issueSession', opts) as Promise<{
      url: string
      port: number
      sessionToken: string
      bearerToken: string
      headerAuthUrl: string
      configFilePath?: string
    }>,
  kleronMcpBindTerminal: (sessionToken: string, terminalId: string) =>
    ipcRenderer.invoke('kleronMcp:bindTerminal', sessionToken, terminalId) as Promise<void>,
  kleronMcpRevokeByConversation: (conversationId: string) =>
    ipcRenderer.invoke('kleronMcp:revokeByConversation', conversationId) as Promise<void>,
  kleronMcpIsInteractionDetached: (requestId: string) =>
    ipcRenderer.invoke('kleronMcp:isInteractionDetached', requestId) as Promise<boolean>,
  kleronMcpStatus: () =>
    ipcRenderer.invoke('kleronMcp:status') as Promise<{
      running: boolean
      port?: number
      sessions: { conversationId: string; brand: string; bound: boolean }[]
    }>,
  kleronMcpRestart: () => ipcRenderer.invoke('kleronMcp:restart') as Promise<void>,
  onKleronMcpInteractionCancelled: (
    callback: (payload: { conversationId: string; requestId: string }) => void
  ): (() => void) => {
    const handler = (_: unknown, payload: { conversationId: string; requestId: string }): void =>
      callback(payload)
    ipcRenderer.on('kleronMcp:interaction-cancelled', handler)
    return () => {
      ipcRenderer.removeListener('kleronMcp:interaction-cancelled', handler)
    }
  },
  onStreamIdleEnd: (
    callback: (payload: { conversationId: string; terminalId: string }) => void
  ): (() => void) => {
    const handler = (_: unknown, payload: { conversationId: string; terminalId: string }): void =>
      callback(payload)
    ipcRenderer.on('stream:idle-end', handler)
    return () => {
      ipcRenderer.removeListener('stream:idle-end', handler)
    }
  },

  // Kanban store (0.9 — .kleron/ project data layer)
  kanbanIsInitialized: () => ipcRenderer.invoke('kanban:isInitialized') as Promise<boolean>,
  kanbanInit: () =>
    ipcRenderer.invoke('kanban:init') as Promise<import('../shared/kanban').KanbanBoard>,
  kanbanGetBoard: (root?: string) =>
    ipcRenderer.invoke('kanban:getBoard', root) as Promise<
      import('../shared/kanban').KanbanBoardSnapshot | null
    >,
  kanbanListCards: (filter?: { status?: string }) =>
    ipcRenderer.invoke('kanban:listCards', filter) as Promise<
      import('../shared/kanban').KanbanCard[]
    >,
  kanbanGetCard: (taskId: string) =>
    ipcRenderer.invoke('kanban:getCard', taskId) as Promise<
      import('../shared/kanban').KanbanCard | null
    >,
  kanbanCreateCard: (input: import('../shared/kanban').KanbanCardCreate) =>
    ipcRenderer.invoke('kanban:createCard', input) as Promise<
      import('../shared/kanban').KanbanCard
    >,
  kanbanUpdateCard: (taskId: string, patch: import('../shared/kanban').KanbanCardUpdate) =>
    ipcRenderer.invoke('kanban:updateCard', taskId, patch) as Promise<
      import('../shared/kanban').KanbanCard
    >,
  kanbanMoveCard: (taskId: string, status: string, order?: number) =>
    ipcRenderer.invoke('kanban:moveCard', taskId, status, order) as Promise<
      import('../shared/kanban').KanbanCard
    >,
  kanbanDeleteCard: (taskId: string) =>
    ipcRenderer.invoke('kanban:deleteCard', taskId) as Promise<boolean>,
  kanbanGetCardPath: (taskId: string) =>
    ipcRenderer.invoke('kanban:getCardPath', taskId) as Promise<string | null>,
  onKanbanChanged: (callback: (tag?: SpaceTag) => void): (() => void) => {
    const handler = (_: unknown, tag?: SpaceTag): void => callback(tag)
    ipcRenderer.on('kanban:changed', handler)
    return () => {
      ipcRenderer.removeListener('kanban:changed', handler)
    }
  },

  // Workstreams (Phase W — .kleron/workstreams.json registry)
  workstreamGetSnapshot: () =>
    ipcRenderer.invoke('workstream:getSnapshot') as Promise<
      import('../shared/kanban').WorkstreamSnapshot
    >,
  workstreamList: () =>
    ipcRenderer.invoke('workstream:list') as Promise<import('../shared/kanban').Workstream[]>,
  workstreamGet: (tag: string) =>
    ipcRenderer.invoke('workstream:get', tag) as Promise<
      import('../shared/kanban').Workstream | null
    >,
  workstreamResolveConfig: () =>
    ipcRenderer.invoke('workstream:resolveConfig') as Promise<
      import('../shared/kanban').WorkstreamConfig
    >,
  workstreamCreate: (input: import('../shared/kanban').WorkstreamCreate) =>
    ipcRenderer.invoke('workstream:create', input) as Promise<
      import('../shared/kanban').Workstream
    >,
  workstreamUpdate: (tag: string, patch: import('../shared/kanban').WorkstreamUpdate) =>
    ipcRenderer.invoke('workstream:update', tag, patch) as Promise<
      import('../shared/kanban').Workstream
    >,
  workstreamDelete: (tag: string) =>
    ipcRenderer.invoke('workstream:delete', tag) as Promise<boolean>,
  workstreamSetProjectConfig: (
    config: Partial<import('../shared/kanban').WorkstreamConfig> | null
  ) => ipcRenderer.invoke('workstream:setProjectConfig', config) as Promise<void>,
  onWorkstreamsChanged: (callback: (tag?: SpaceTag) => void): (() => void) => {
    const handler = (_: unknown, tag?: SpaceTag): void => callback(tag)
    ipcRenderer.on('workstreams:changed', handler)
    return () => {
      ipcRenderer.removeListener('workstreams:changed', handler)
    }
  },

  // Task ↔ worktree bindings (0.9 — D1)
  taskBindWorktree: (input: import('../shared/kanban').TaskWorktreeBindInput) =>
    ipcRenderer.invoke('task:bindWorktree', input) as Promise<
      import('../shared/kanban').TaskWorktreeBinding
    >,
  taskUnbindWorktree: (taskId: string) =>
    ipcRenderer.invoke('task:unbindWorktree', taskId) as Promise<void>,
  taskListBindings: () =>
    ipcRenderer.invoke('task:listBindings') as Promise<
      import('../shared/kanban').TaskWorktreeBinding[]
    >,
  onTaskBindingsChanged: (
    callback: (payload: import('../shared/kanban').TaskBindingsChangedPayload) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: import('../shared/kanban').TaskBindingsChangedPayload
    ): void => callback(payload)
    ipcRenderer.on('task:bindings-changed', handler)
    return () => {
      ipcRenderer.removeListener('task:bindings-changed', handler)
    }
  },

  // Wiki store (0.9 — .kleron/wiki project knowledge base)
  wikiList: () => ipcRenderer.invoke('wiki:list') as Promise<import('../shared/wiki').WikiDoc[]>,
  wikiRead: (name: string) =>
    ipcRenderer.invoke('wiki:read', name) as Promise<import('../shared/wiki').WikiDoc | null>,
  wikiCreate: (input: import('../shared/wiki').WikiDocCreate) =>
    ipcRenderer.invoke('wiki:create', input) as Promise<import('../shared/wiki').WikiDoc>,
  wikiUpdate: (name: string, patch: import('../shared/wiki').WikiDocUpdate) =>
    ipcRenderer.invoke('wiki:update', name, patch) as Promise<import('../shared/wiki').WikiDoc>,
  wikiDelete: (name: string) => ipcRenderer.invoke('wiki:delete', name) as Promise<boolean>,
  wikiSearch: (query: string) =>
    ipcRenderer.invoke('wiki:search', query) as Promise<
      import('../shared/wiki').WikiSearchResult[]
    >,
  wikiResolveLink: (target: string) =>
    ipcRenderer.invoke('wiki:resolveLink', target) as Promise<
      import('../shared/wiki').WikiResolveResult
    >,
  wikiGetBacklinks: (target: string) =>
    ipcRenderer.invoke('wiki:getBacklinks', target) as Promise<
      import('../shared/wiki').WikiBacklink[]
    >,
  wikiGetIndex: () =>
    ipcRenderer.invoke('wiki:getIndex') as Promise<import('../shared/wiki').WikiIndexEntry[]>,
  onWikiChanged: (callback: (tag?: SpaceTag) => void): (() => void) => {
    const handler = (_: unknown, tag?: SpaceTag): void => callback(tag)
    ipcRenderer.on('wiki:changed', handler)
    return () => {
      ipcRenderer.removeListener('wiki:changed', handler)
    }
  },
  // Prose navigator state (WS27-2 — .kleron/prose.json + local Recent)
  proseGetConfig: () =>
    ipcRenderer.invoke('prose:get-config') as Promise<import('../shared/prose').ProseState>,
  prosePin: (ref: import('../shared/prose').ProseRef, label?: string) =>
    ipcRenderer.invoke('prose:pin', ref, label) as Promise<import('../shared/prose').ProseState>,
  proseUnpin: (pinId: string) =>
    ipcRenderer.invoke('prose:unpin', pinId) as Promise<import('../shared/prose').ProseState>,
  proseSetPinLabel: (pinId: string, label: string | null) =>
    ipcRenderer.invoke('prose:set-pin-label', pinId, label) as Promise<
      import('../shared/prose').ProseState
    >,
  proseSetFavorite: (ref: import('../shared/prose').ProseRef, favorite: boolean) =>
    ipcRenderer.invoke('prose:set-favorite', ref, favorite) as Promise<
      import('../shared/prose').ProseState
    >,
  proseSetOrder: (folder: import('../shared/prose').ProseRef, names: string[]) =>
    ipcRenderer.invoke('prose:set-order', folder, names) as Promise<
      import('../shared/prose').ProseState
    >,
  proseCreateDoc: (folder: import('../shared/prose').ProseRef, input: string) =>
    ipcRenderer.invoke('prose:create-doc', folder, input) as Promise<
      import('../shared/prose').ProseEntryResult
    >,
  proseCreateFolder: (folder: import('../shared/prose').ProseRef, name: string) =>
    ipcRenderer.invoke('prose:create-folder', folder, name) as Promise<
      import('../shared/prose').ProseEntryResult
    >,
  proseMove: (
    from: import('../shared/prose').ProseRef,
    toFolder: import('../shared/prose').ProseRef,
    name: string,
    order?: string[]
  ) =>
    ipcRenderer.invoke('prose:move', from, toFolder, name, order) as Promise<
      import('../shared/prose').ProseMoveResult
    >,
  proseTrash: (ref: import('../shared/prose').ProseRef) =>
    ipcRenderer.invoke('prose:trash', ref) as Promise<import('../shared/prose').ProseEntryResult>,
  proseTouchRecent: (ref: import('../shared/prose').ProseRef) =>
    ipcRenderer.invoke('prose:touch-recent', ref) as Promise<import('../shared/prose').ProseState>,
  proseSearch: (query: string) =>
    ipcRenderer.invoke('prose:search', query) as Promise<
      import('../shared/prose').ProseSearchResult[] | null
    >,
  proseListDocs: (folder: import('../shared/prose').ProseRef) =>
    ipcRenderer.invoke('prose:list-docs', folder) as Promise<
      import('../shared/prose').ProseDocListing
    >,
  proseSaveImage: (
    doc: import('../shared/prose').ProseRef,
    source: import('../shared/prose').ProseImageSource
  ) =>
    ipcRenderer.invoke('prose:save-image', doc, source) as Promise<
      import('../shared/prose').ProseImageResult
    >,
  prosePromotePlan: (ref: import('../shared/prose').ProseRef) =>
    ipcRenderer.invoke('prose:promote-plan', ref) as Promise<
      import('../shared/prose').ProsePromotePlan
    >,
  prosePromote: (ref: import('../shared/prose').ProseRef, name: string) =>
    ipcRenderer.invoke('prose:promote', ref, name) as Promise<
      import('../shared/prose').ProsePromoteResult
    >,
  proseAiStart: (prompt: string) =>
    ipcRenderer.invoke('prose:ai-start', prompt) as Promise<import('../shared/prose').ProseAiStart>,
  proseAiAwait: (jobId: string) =>
    ipcRenderer.invoke('prose:ai-await', jobId) as Promise<import('../shared/prose').ProseAiResult>,
  proseAiCancel: (jobId: string) =>
    ipcRenderer.invoke('prose:ai-cancel', jobId) as Promise<boolean>,
  onProseConfigChanged: (
    callback: (state: import('../shared/prose').ProseState, tag?: SpaceTag) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      state: import('../shared/prose').ProseState,
      tag?: SpaceTag
    ): void => callback(state, tag)
    ipcRenderer.on('prose:config-changed', handler)
    return () => {
      ipcRenderer.removeListener('prose:config-changed', handler)
    }
  },

  // Artifact store (WS14 — .kleron/artifacts versioned agent output). Reads
  // only; artifacts are ingested by agent tools in main, not by the renderer.
  artifactsList: () =>
    ipcRenderer.invoke('artifacts:list') as Promise<import('../shared/artifacts').ArtifactMeta[]>,
  artifactsGet: (id: string) =>
    ipcRenderer.invoke('artifacts:get', id) as Promise<
      import('../shared/artifacts').ArtifactMeta | null
    >,
  artifactsReadVersion: (id: string, version?: import('../shared/artifacts').ArtifactVersionRef) =>
    ipcRenderer.invoke('artifacts:readVersion', id, version) as Promise<
      import('../shared/artifacts').ArtifactVersionContent | null
    >,
  artifactsVersionPath: (id: string, version?: import('../shared/artifacts').ArtifactVersionRef) =>
    ipcRenderer.invoke('artifacts:versionPath', id, version) as Promise<string | null>,

  // Artifact view (WS14-5 — `html` on a partition-isolated WebContentsView).
  // Returns the static PreviewSession whose bounds ArtifactPanel reports.
  artifactsOpenView: (id: string, version?: import('../shared/artifacts').ArtifactVersionRef) =>
    ipcRenderer.invoke('artifacts:openView', id, version) as Promise<
      import('../shared/preview/preview').PreviewSession
    >,
  artifactsCloseView: (id: string) =>
    ipcRenderer.invoke('artifacts:closeView', id) as Promise<void>,
  artifactsOpenExternal: (id: string, version?: import('../shared/artifacts').ArtifactVersionRef) =>
    ipcRenderer.invoke('artifacts:openExternal', id, version) as Promise<
      import('../shared/artifacts').ArtifactExportResult
    >,
  artifactsSaveAs: (id: string, version?: import('../shared/artifacts').ArtifactVersionRef) =>
    ipcRenderer.invoke('artifacts:saveAs', id, version) as Promise<
      import('../shared/artifacts').ArtifactExportResult
    >,
  artifactsSaveScreenshot: (id: string, dataUri: string) =>
    ipcRenderer.invoke('artifacts:saveScreenshot', id, dataUri) as Promise<
      import('../shared/artifacts').ArtifactExportResult
    >,
  // Refine with… (WS14-11 — hand the artifact to any configured model). Start
  // rejects when the run never got off the ground; everything after that
  // arrives on `artifacts:refine-state`.
  artifactsRefine: (request: import('../shared/artifacts').ArtifactRefineRequest) =>
    ipcRenderer.invoke('artifacts:refine', request) as Promise<
      import('../shared/artifacts').ArtifactRefineRun
    >,
  artifactsRefineCancel: (runId: string) =>
    ipcRenderer.invoke('artifacts:refineCancel', runId) as Promise<boolean>,
  artifactsRefineActive: (artifactId: string) =>
    ipcRenderer.invoke('artifacts:refineActive', artifactId) as Promise<
      import('../shared/artifacts').ArtifactRefineRun | null
    >,
  onArtifactRefineState: (
    callback: (run: import('../shared/artifacts').ArtifactRefineRun) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      run: import('../shared/artifacts').ArtifactRefineRun
    ): void => callback(run)
    ipcRenderer.on('artifacts:refine-state', handler)
    return () => {
      ipcRenderer.removeListener('artifacts:refine-state', handler)
    }
  },
  /** Requests the egress policy cancelled, so the panel can explain a broken artifact. */
  onArtifactBlockedRequest: (
    callback: (blocked: import('../shared/artifacts').ArtifactBlockedRequest) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      blocked: import('../shared/artifacts').ArtifactBlockedRequest
    ): void => callback(blocked)
    ipcRenderer.on('artifacts:blocked-request', handler)
    return () => {
      ipcRenderer.removeListener('artifacts:blocked-request', handler)
    }
  },

  // Agent-driven navigation (0.9 — B3) — KleronMcpService broadcasts these when
  // a live agent asks Kleron to surface a wiki doc / kanban card.
  onKleronOpenDoc: (callback: (payload: { path: string }) => void): (() => void) => {
    const handler = (_: unknown, payload: { path: string }): void => callback(payload)
    ipcRenderer.on('kleron:open-doc', handler)
    return () => {
      ipcRenderer.removeListener('kleron:open-doc', handler)
    }
  },
  onKleronOpenCard: (callback: (payload: { taskId: string }) => void): (() => void) => {
    const handler = (_: unknown, payload: { taskId: string }): void => callback(payload)
    ipcRenderer.on('kleron:open-card', handler)
    return () => {
      ipcRenderer.removeListener('kleron:open-card', handler)
    }
  },
  onKleronOpenArtifact: (
    callback: (payload: import('../shared/artifacts').ArtifactOpenPayload) => void
  ): (() => void) => {
    const handler = (
      _: unknown,
      payload: import('../shared/artifacts').ArtifactOpenPayload
    ): void => callback(payload)
    ipcRenderer.on('kleron:open-artifact', handler)
    return () => {
      ipcRenderer.removeListener('kleron:open-artifact', handler)
    }
  },
  onKleronOpenProject: (
    callback: (payload: { path: string; name: string }) => void
  ): (() => void) => {
    const handler = (_: unknown, payload: { path: string; name: string }): void => callback(payload)
    ipcRenderer.on('kleron:open-project', handler)
    return () => {
      ipcRenderer.removeListener('kleron:open-project', handler)
    }
  },

  // Popout window IPC (Phase 3)
  popoutCreate: (
    panelId: string,
    bounds?: Partial<{ x: number; y: number; width: number; height: number }>,
    params?: Record<string, unknown>
  ) =>
    ipcRenderer.invoke('popout:create', panelId, bounds, params) as Promise<{
      panelId: string
    } | null>,
  popoutClose: (panelId: string) => ipcRenderer.invoke('popout:close', panelId) as Promise<void>,
  popoutDockBack: (panelId: string) =>
    ipcRenderer.invoke('popout:dockBack', panelId) as Promise<void>,
  popoutGetParams: (panelId: string) =>
    ipcRenderer.invoke('popout:getParams', panelId) as Promise<Record<string, unknown> | null>,
  popoutList: () => ipcRenderer.invoke('popout:list') as Promise<string[]>,
  popoutCloseAll: () => ipcRenderer.invoke('popout:closeAll') as Promise<void>,
  onPopoutClosed: (callback: (panelId: string) => void): (() => void) => {
    const handler = (_: unknown, panelId: string): void => callback(panelId)
    ipcRenderer.on('popout:closed', handler)
    return () => {
      ipcRenderer.removeListener('popout:closed', handler)
    }
  },
  onPopoutDockBack: (
    callback: (panelId: string, params?: Record<string, unknown>) => void
  ): (() => void) => {
    const handler = (_: unknown, panelId: string, params?: Record<string, unknown>): void =>
      callback(panelId, params)
    ipcRenderer.on('popout:dockBack', handler)
    return () => {
      ipcRenderer.removeListener('popout:dockBack', handler)
    }
  },
  popoutDispatch: (payload: import('@shared/popout').PopoutDispatch) =>
    ipcRenderer.invoke('popout:dispatch', payload) as Promise<void>,
  onPopoutDispatch: (
    callback: (payload: import('@shared/popout').PopoutDispatch) => void
  ): (() => void) => {
    const handler = (_: unknown, payload: import('@shared/popout').PopoutDispatch): void =>
      callback(payload)
    ipcRenderer.on('popout:dispatch', handler)
    return () => {
      ipcRenderer.removeListener('popout:dispatch', handler)
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
// Phase X — Preview Mode (WS-C). Exposed as a separate world key per the
// spec; modern Electron contextBridge supports nested objects with functions,
// so the picker/inspect/CDP-wrapper surface lives under `window.kleron.preview`.
const kleron = {
  preview: previewApi
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('kleron', kleron)
  } catch (error) {
    console.error('[preload:expose] contextBridge.exposeInMainWorld failed', error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
  // @ts-ignore (define in dts)
  window.kleron = kleron
}

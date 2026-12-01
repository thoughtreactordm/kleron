import type { NoctaliaStatus, NoctaliaVersion, NoctaliaSetupResult } from '@shared/theme/noctalia'
import { ElectronAPI } from '@electron-toolkit/preload'
import type { PreviewApi } from './preview'
import type { DiffPatchResult } from '@shared/diffCard'
import type {
  DispatchStatusSnapshot,
  FamiliarsSkip,
  HubDispatchReply,
  HubDispatchRequest,
  HubJobDispatchRequest,
  LiveSpace,
  SpaceRestoreFailure,
  SpaceEntry,
  SpaceId,
  SpaceLifecycleResult,
  SpaceOpenInput,
  SpaceOpenResult,
  SpaceStatusReport,
  SpaceTag,
  SpaceUpsert
} from '../shared/spaces'
import type { SpacesMenuModel } from '../shared/spacesMenu'
import type { TerminalShellInfo } from '../shared/terminalShell'
import type { AgentImageBlock } from '../shared/agentImages'
import type { GitStatusResult } from '../shared/gitHealth'
import type { FileTransferOptions, FileTransferResult, StagedDelete } from '../shared/fileOps'
import type { SearchDoneEvent, SearchResultsEvent, SearchStartOptions } from '../shared/search'
import type { WorktreeApplyResult, WorktreeChurn, WorktreeFileChange } from '../shared/worktree'
import type { EditCommand, EditContextMenuParams } from '../shared/contextMenu'
import type {
  Workspace,
  ActiveRepo,
  AddFolderResult,
  RemoveFolderResult
} from '../shared/workspace'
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
} from '../shared/lsp'

declare global {
  interface Window {
    electron: ElectronAPI
    kleron: {
      preview: PreviewApi
    }
    api: {
      platform: NodeJS.Platform
      windowsBuild: number
      diagnosticsEnabled: boolean
      openFolder: (opts?: { title?: string; defaultPath?: string }) => Promise<string | null>
      openExternal: (url: string) => Promise<void>
      /** Resolves true only when the OS clipboard actually holds the text afterwards. */
      clipboardWriteText: (text: string) => Promise<boolean>
      clipboardReadText: () => Promise<string>
      /** Chromium right-click params (spelling, edit flags), forwarded by main. */
      onContextMenu: (callback: (params: EditContextMenuParams) => void) => () => void
      contextMenuEdit: (command: EditCommand) => Promise<void>
      contextMenuReplaceMisspelling: (word: string) => Promise<void>
      contextMenuAddToDictionary: (word: string) => Promise<void>
      setWindowTitle: (title: string) => Promise<void>
      readDirectory: (path: string) => Promise<
        Array<{
          name: string
          path: string
          type: 'file' | 'directory'
          ext?: string
          children?: unknown
        }>
      >
      // File IPC (WS-2)
      fsReadFile: (filePath: string) => Promise<string>
      /** Like fsReadFile, but a missing file resolves null. Other failures still reject. */
      fsReadFileIfExists: (filePath: string) => Promise<string | null>
      fsReadFileBytes: (filePath: string) => Promise<Uint8Array>
      fsWriteFile: (filePath: string, content: string) => Promise<void>
      screenshotSaveTempFile: (dataUri: string) => Promise<string>
      attachmentsWriteImage: (dataUri: string) => Promise<string>
      fsEnsureDir: (dirPath: string) => Promise<void>
      fsExists: (filePath: string) => Promise<import('@shared/fileOps').FsExistsResult>
      fsCreateFile: (dirPath: string, name: string) => Promise<string>
      fsCreateDir: (dirPath: string, name: string) => Promise<string>
      fsRename: (oldPath: string, newPath: string) => Promise<void>
      fsDuplicate: (filepath: string) => Promise<string>
      // Move / copy / staged delete (WS29-2)
      fsMove: (
        sources: string[],
        targetDir: string,
        options?: FileTransferOptions
      ) => Promise<FileTransferResult>
      fsCopy: (
        sources: string[],
        targetDir: string,
        options?: FileTransferOptions
      ) => Promise<FileTransferResult>
      fsStageDelete: (paths: string[]) => Promise<StagedDelete>
      fsRestoreStaged: (stageId: string) => Promise<string[]>
      fsFlushStaged: (stageId: string) => Promise<void>
      fsReveal: (filepath: string) => Promise<void>
      pathForFile: (file: File) => string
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
      }) => Promise<string>
      terminalListShells: () => Promise<TerminalShellInfo[]>
      terminalInput: (payload: { id: string; data: string }) => void
      terminalResize: (payload: { id: string; cols: number; rows: number }) => void
      terminalInterrupt: (payload: { id: string }) => Promise<void>
      terminalKill: (payload: { id: string }) => Promise<void>
      onTerminalData: (callback: (payload: { id: string; data: string }) => void) => () => void
      onTerminalExit: (callback: (payload: { id: string; exitCode: number }) => void) => () => void
      onRemoteControlUrl: (callback: (payload: { id: string; url: string }) => void) => () => void
      onFsChanged: (
        callback: (payload: { dir: string; root?: string } & Partial<SpaceTag>) => void
      ) => () => void
      // Workspace search (WS29-4)
      searchStart: (opts: SearchStartOptions) => Promise<string>
      searchCancel: (searchId: string) => Promise<void>
      onSearchResults: (callback: (event: SearchResultsEvent) => void) => () => void
      onSearchDone: (callback: (event: SearchDoneEvent) => void) => () => void
      onGitChanged: (
        callback: (
          payload: { refs: boolean; status: boolean; root?: string } & Partial<SpaceTag>
        ) => void
      ) => () => void
      gitStatus: () => Promise<GitStatusResult>
      gitGetFileAtRef: (ref: string, filepath: string) => Promise<string>
      gitHeadSha: () => Promise<string | null>
      gitDiffNames: (ref: string) => Promise<string[]>
      gitStage: (filepath: string) => Promise<void>
      /** Stage an absolute path in its owning repo; false when outside any repo or ignored. */
      gitStageOwnedFile: (filepath: string) => Promise<boolean>
      gitUnstage: (filepath: string) => Promise<void>
      gitCommit: (message: string) => Promise<void>
      gitAmendCommit: (message?: string) => Promise<void>
      gitPush: () => Promise<void>
      gitPull: () => Promise<void>
      gitFetch: () => Promise<void>
      gitMerge: (branch: string) => Promise<void>
      gitRebase: (branch: string) => Promise<void>
      gitLog: (
        maxCount?: number
      ) => Promise<
        { hash: string; fullHash: string; message: string; date: string; refs: string }[]
      >
      gitGraphLog: (opts?: {
        maxCount?: number
        scope?: import('../shared/gitGraph').GraphScope
      }) => Promise<import('../shared/gitGraph').RawGraphCommit[]>
      gitRemoteUrl: () => Promise<string | null>
      gitBranches: () => Promise<import('../shared/gitGraph').GitBranchList>
      gitCreateBranch: (name: string, checkout?: boolean) => Promise<void>
      gitCheckoutBranch: (name: string) => Promise<void>
      gitFileStatuses: () => Promise<{ filepath: string; status: string }[]>
      gitStatusesForRoots: (
        roots: string[]
      ) => Promise<Record<string, { filepath: string; status: string }[]>>
      gitBranchesForRoots: (
        roots: string[]
      ) => Promise<Record<string, { branch: string | null; dirty: boolean }>>
      gitPanelStatus: () => Promise<{
        staged: Array<{ path: string; status: string }>
        unstaged: Array<{ path: string; status: string }>
        untracked: string[]
        unpushed: number
        hasUpstream: boolean
        ahead: number
        behind: number
      }>
      gitStagedDiff: () => Promise<string>
      /** Capped per WS20-12; `exclude` drops paths dirty before the turn. */
      gitDiffPatch: (ref: string, cwd?: string, exclude?: string[]) => Promise<DiffPatchResult>
      gitStash(): Promise<void>
      gitStashPop(): Promise<void>
      gitDiscardAll(): Promise<void>
      gitDiscardFile(filepath: string): Promise<void>
      // Worktree IPC (Phase 2 — WS-B)
      worktreeCreate: (opts: {
        projectPath: string
        agentLabel: string
        terminalId: string
      }) => Promise<{
        id: string
        branch: string
        path: string
        status: string
        agentLabel: string
        terminalId: string
        createdAt: string
      }>
      worktreeList: (folderPath?: string) => Promise<Array<{
        id: string
        branch: string
        path: string
        status: string
        agentLabel: string
        terminalId: string
        createdAt: string
      }> | null>
      worktreeMerge: (
        branchName: string,
        worktreePath?: string
      ) => Promise<{ success: boolean; merged: boolean; error?: string }>
      worktreeDiscard: (wtPath: string, branchName: string) => Promise<void>
      /** Stage a chat worktree's changes in its checkout, uncommitted, then remove it (WS24-11). */
      worktreeApplyToIndex: (
        worktreeId: string,
        folderPath?: string
      ) => Promise<WorktreeApplyResult>
      /** Everything a chat worktree changed since it branched, with per-file diffs (WS24-13). */
      worktreeChanges: (
        worktreeId: string,
        folderPath?: string
      ) => Promise<{ files: WorktreeFileChange[] }>
      /** Files and lines a worktree changed since it branched, uncommitted edits included (WS9-28). */
      worktreeChurn: (worktreeId: string, folderPath?: string) => Promise<WorktreeChurn>
      /** Remove a chat worktree and its branch, dropping its changes. */
      worktreeDiscardChanges: (worktreeId: string, folderPath?: string) => Promise<void>
      worktreeGetDiff: (
        branchName: string,
        worktreePath?: string
      ) => Promise<{
        files: string[]
        patches: Record<string, string>
      }>
      storeGet: (key: string) => Promise<unknown>
      storeSet: (key: string, value: unknown) => Promise<void>
      storeSetSync: (key: string, value: unknown) => { ok: boolean; error?: string }
      getStartupProject: () => Promise<string | null>
      projectSpaceIcon: (dir: string) => Promise<string | null>
      getClaimedByOthers: () => Promise<string[]>
      /** The space registry (WS35-1), most recently opened first. */
      spacesList: () => Promise<SpaceEntry[]>
      /** Every live space's peek status, for Hub chats' `kleron_spaces_list` (WS35-23). */
      setSpacesStatus: (reports: SpaceStatusReport[]) => void
      /** Record an open: bumps the matching entry's lastOpened or adds one. */
      spacesUpsert: (input: SpaceUpsert) => Promise<SpaceEntry>
      spacesSetPinned: (id: string, pinned: boolean) => Promise<SpaceEntry>
      /** Stop or allow Familiars' automatic runs in a space. */
      spacesSetFamiliarsOff: (id: string, off: boolean) => Promise<SpaceEntry>
      /** Why Familiars' automatic runs skip the space, or null when they run there. */
      spacesFamiliarsSkip: (id: string) => Promise<FamiliarsSkip | null>
      /** Pins in this order; unlisted pins follow. */
      spacesReorderPins: (ids: string[]) => Promise<SpaceEntry[]>
      spacesRename: (id: string, name: string) => Promise<SpaceEntry>
      spacesRemove: (id: string) => Promise<void>
      /** Show the space's folder (or workspace file) in the OS file manager. */
      spacesReveal: (id: string) => Promise<void>
      /** Main asks this window to start a Hub dispatch's chat (WS35-24). Main window only. */
      onHubDispatch: (callback: (request: HubDispatchRequest) => void) => () => void
      /** Main asks this window to start a squad Hub job's chat in the Hub (WS37-26). Main window only. */
      onHubJobDispatch: (callback: (request: HubJobDispatchRequest) => void) => () => void
      /** Answer a dispatch once its chat exists (or why it couldn't be made). */
      hubDispatchReply: (reply: HubDispatchReply) => void
      /** A dispatched chat's status from its space's db, for the Hub's dispatch card (WS35-25). */
      hubDispatchStatus: (chatId: string) => Promise<DispatchStatusSnapshot | null>
      /** Start a squad job by hand (WS37-2). Dev builds only. `space` is an id or name. */
      squadDevStartJob: (input: {
        familiar: string
        space: string
        cardId?: string
        message?: string
      }) => Promise<import('../shared/familiar/squad').Job>
      /** What each card the squad touched shows: route, Familiar, job (WS37-5, U4). */
      squadBoard: (spaceId: string) => Promise<import('../shared/familiar/squad').SquadCardView[]>
      /** Hand cards straight to a Familiar: a drop on its avatar (R9). */
      squadAssign: (input: {
        spaceId: string
        cardIds: string[]
        familiar: string
      }) => Promise<void>
      /** Your pick on a route ask (R10). */
      squadAnswerRoute: (input: { askId: string; familiar: string }) => Promise<void>
      /** Routes or squad jobs changed: refetch `squadBoard`. */
      onSquadChanged: (callback: () => void) => () => void
      /** The squad's Familiars, for their Hub threads (WS37-8). Empty while the squad is off. */
      squadRoster: () => Promise<import('../shared/familiar/squadThread').SquadRosterEntry[]>
      /** Each Familiar's strip tile and peek (WS37-9, R24, U1). Empty while the squad is off. */
      squadStatus: () => Promise<import('../shared/familiar/squadThread').SquadFamiliarStatus[]>
      /** The squad's open asks, as Needs you lists them (WS37-11, R23, U2). Empty while the squad is off. */
      squadAsks: () => Promise<import('../shared/familiar/squadThread').SquadAskView[]>
      /**
       * A click on an ask: `do` runs it (Send, Delete, Allow once, file the card), `dismiss`
       * drops it. `draft` is a post's edited text. Throws with why; the ask keeps the error.
       */
      squadActAsk: (input: {
        id: string
        action: 'do' | 'dismiss'
        draft?: string
      }) => Promise<unknown>
      /** Give a hint and retry a stuck job (U17). */
      squadRetryJob: (input: { jobId: string; hint: string }) => Promise<void>
      /** Move a stuck job's card to To Do (U17). */
      squadStuckToTodo: (input: { jobId: string }) => Promise<void>
      /** One squad job, for its chat's header (WS37-13); null when it's gone. */
      squadJob: (jobId: string) => Promise<import('../shared/familiar/squad').Job | null>
      /** Stop a job: its turn stops and it ends stuck, with the ways out (WS37-13). */
      squadStopJob: (input: { jobId: string }) => Promise<import('../shared/familiar/squad').Job>
      /** Take a job over (U14): the Familiar stops and the chat, card and worktree are yours. */
      squadTakeOver: (input: { jobId: string }) => Promise<import('../shared/familiar/squad').Job>
      /** The Hub's Squad box: pause, allowance, busiest window, next schedule (U3); null while off. */
      squadSummary: () => Promise<import('../shared/familiar/squadThread').SquadSummary | null>
      /**
       * Pause or resume one Familiar, or the squad with no `familiar`: running
       * jobs park, nothing new starts (U18).
       */
      squadPause: (input: { familiar?: string; paused: boolean }) => Promise<void>
      /** The squad list and first-run card (U7, U10). Read from the folder even while the squad is off. */
      squadList: () => Promise<import('../shared/familiar/squad').SquadList>
      squadAvatarRenders: (renders: { familiar: string; png: string }[]) => Promise<void>
      /** Switch a Familiar's domain on or off (R11). A switch-on past the domain cap is refused (R7). */
      squadSetOn: (input: {
        familiar: string
        on: boolean
      }) => Promise<import('../shared/familiar/squad').SquadList>
      /** Change a Familiar's look in its domain file. */
      squadSetLook: (input: {
        familiar: string
        avatar: import('../shared/familiar/squad').SquadAvatar
      }) => Promise<import('../shared/familiar/squad').SquadList>
      /** Put a built-in's shipped file back over your edits, keeping its switch (U9). */
      squadResetBuiltIn: (input: {
        familiar: string
      }) => Promise<import('../shared/familiar/squad').SquadList>
      /** Remove a domain by deleting its file. Refused while it has a job open. */
      squadRemove: (input: {
        familiar: string
      }) => Promise<import('../shared/familiar/squad').SquadList>
      /** Bring every removed built-in back (U9): on while there's room under the cap, else off. */
      squadRestoreBuiltIns: () => Promise<import('../shared/familiar/squad').SquadList>
      /** Draft a new Familiar's domain file from a sentence (R11, U19). Throws when no model can. */
      squadDraftFamiliar: (
        sentence: string
      ) => Promise<import('../shared/familiar/squad').FamiliarDraftCheck>
      /** Check an edited draft the way the roster will load it. */
      squadCheckFamiliar: (
        file: string
      ) => Promise<import('../shared/familiar/squad').FamiliarDraftCheck>
      /** Add a new Familiar from its file: on while there's room under the cap, else off. */
      squadAddFamiliar: (file: string) => Promise<import('../shared/familiar/squad').SquadList>
      /** A Familiar's domain file, for the editor (it lives outside every repo, R21). */
      squadDomainFile: (familiar: string) => Promise<string>
      /** Every squad memory entry with its file (U27): Settings → Squad lists them. */
      squadMemory: () => Promise<import('../shared/familiar/squad').SquadMemoryItem[]>
      /** Delete one memory entry's file; you confirm first (R14). */
      squadForgetMemory: (input: {
        id: string
        scope: import('../shared/familiar/squad').SquadMemoryScope
      }) => Promise<void>
      /** A Familiar's jobs, newest first: its recent work, and the one a thread message steers. */
      squadJobs: (familiar: string) => Promise<import('../shared/familiar/squad').Job[]>
      /** Who an unaddressed message to the squad goes to (R12). */
      squadRouteMessage: (
        text: string
      ) => Promise<import('../shared/familiar/squadThread').SquadMessageRoute>
      /** A cheap-model summary of a thread's older messages; null when no model could. */
      squadSummarizeThread: (input: { name: string; transcript: string }) => Promise<string | null>
      /** Fold a thread's older messages into its summary (R25). */
      squadCompactThread: (input: {
        conversationId: string
        foldIds: string[]
        summary: Omit<import('../shared/chatDb').CreateMessageInput, 'sortOrder'>
      }) => Promise<void>
      /** A job line for a Familiar's thread. */
      onSquadThreadLine: (
        callback: (line: import('../shared/familiar/squadThread').SquadJobLine) => void
      ) => () => void
      /** `kleron_squad_message`: deliver a message to the squad, then answer with `squadDeliverReply`. */
      onSquadDeliver: (
        callback: (request: import('../shared/familiar/squadThread').SquadDeliverRequest) => void
      ) => () => void
      squadDeliverReply: (reply: import('../shared/familiar/squadThread').SquadDeliverReply) => void
      /** A Familiar's reply to a chat-app message, to post back there as it (U33). */
      squadMirrorReply: (reply: import('../shared/familiar/squadThread').SquadMirrorReply) => void
      onSpacesChanged: (callback: () => void) => () => void
      /** The spaces live in main (WS35-9). */
      spaceList: () => Promise<LiveSpace[]>
      /** Claim and load a space without showing it; an already-live space comes back as is. */
      spaceOpen: (input: SpaceOpenInput) => Promise<SpaceOpenResult>
      /** Make a live space the visible one. Tears nothing down (H2). */
      spaceShow: (id: SpaceId) => Promise<SpaceLifecycleResult>
      /** The spaces the launch couldn't bring back (H26), once: a second call gets none. */
      spaceTakeRestoreFailures: () => Promise<SpaceRestoreFailure[]>
      /** Leave the visible space (or only `id`, when visible) for the Hub. Keeps its claim. */
      spaceHide: (id?: SpaceId) => Promise<SpaceLifecycleResult>
      /** End a live space: release its claims, close its chat DBs, stop its dev servers. */
      spaceSuspend: (id: SpaceId) => Promise<SpaceLifecycleResult>
      spaceClose: (id: SpaceId) => Promise<SpaceLifecycleResult>
      onSpaceLiveChanged: (callback: (spaces: LiveSpace[]) => void) => () => void
      /** Whether a workspace folder is inside a git working tree (WS24-12). */
      projectGitState: (dir: string) => Promise<{ isRepo: boolean | null }>
      /** `git init` a workspace folder with a .gitignore and an initial commit. */
      projectInitGit: (dir: string) => Promise<void>
      /** The other live instance holding this project, or null (H28). */
      projectClaimHolder: (
        projectPath: string
      ) => Promise<import('../shared/spaces').ClaimHolder | null>
      onProjectClaimsChanged: (callback: () => void) => () => void
      onProjectReopen: (callback: (path: string) => void) => () => void
      workspaceGet: () => Promise<Workspace | null>
      workspaceAddFolder: (folderPath: string) => Promise<AddFolderResult>
      workspaceRemoveFolder: (folderId: string) => Promise<RemoveFolderResult>
      workspaceRename: (folderId: string, name: string) => Promise<{ ok: boolean }>
      workspaceRenameWorkspace: (name: string) => Promise<{ ok: boolean }>
      workspaceSetActiveRepo: (activeRepo: ActiveRepo) => Promise<void>
      workspaceSetPmRoot: (folderId: string) => Promise<{ ok: boolean }>
      workspaceSaveAs: (filePath: string) => Promise<{ ok: boolean }>
      workspaceSaveAsDialog: () => Promise<string | null>
      workspaceOpenDialog: () => Promise<string | null>
      onWorkspaceChanged: (callback: () => void) => () => void
      /** Main asks before the window closes or the app quits (WS24-13 leave-chat gate). */
      onRequestClose: (callback: () => void) => () => void
      /** Tell main the renderer is handling the close (stops its no-answer timeout). */
      ackClose: () => void
      /** Answer a close request: true closes or quits, false cancels. */
      respondClose: (proceed: boolean) => void
      onCloseTab: (callback: () => void) => () => void
      onMenuAction: (callback: (action: string) => void) => () => void
      /** macOS: rebuild the native Spaces menu from this model (picks return via onMenuAction). */
      setSpacesMenu: (model: SpacesMenuModel) => void
      // Settings IPC (WS-A-2)
      settingsGet: (key: string) => Promise<unknown>
      settingsGetAll: () => Promise<Record<string, unknown>>
      settingsSet: (key: string, value: unknown) => Promise<void>
      settingsReset: (key: string) => Promise<void>
      settingsGetOverrideKeys: () => Promise<string[]>
      settingsSwitchMode: (mode: string, resetCustomizations: boolean) => Promise<void>
      settingsOpenFile: () => Promise<void>
      settingsGetFilePath: () => Promise<string>
      settingsWriteFile: (content: string) => Promise<void>
      onSettingsChanged: (
        callback: (settings: Record<string, unknown>, overrideKeys: string[]) => void
      ) => () => void
      onSettingsOpenFile: (callback: (filePath: string, content: string) => void) => () => void
      // Provider API keys (WS2-8) — plaintext never rides settings:get / getAll.
      secretsStatus: () => Promise<import('../shared/settings/secrets').SecretsStatus>
      secretsSet: (
        key: import('../shared/settings/secrets').SecretSettingKey,
        value: string
      ) => Promise<void>
      secretsClear: (key: import('../shared/settings/secrets').SecretSettingKey) => Promise<void>
      onSecretsChanged: (
        callback: (status: import('../shared/settings/secrets').SecretsStatus) => void
      ) => () => void
      // Delegator router settings (WS23-11)
      delegatorLadderStatus: (
        ladder: import('../shared/delegate/route').TierLadder
      ) => Promise<import('../shared/delegate/route').LadderStatus>
      delegatorSuggestLadder: () => Promise<import('../shared/delegate/route').TierLadder>
      /** Gemini models an API key or Vertex `agy acp` session lists (WS40-3); [] without one. */
      delegatorGeminiModels: () => Promise<Array<{ id: string; label?: string }>>
      // Jev decisions (WS23-3)
      decisionTest: (
        transport?: import('../shared/decision/types').DecisionTransportId
      ) => Promise<import('../shared/decision/types').DecisionTestOutcome>
      // MCP library (configured servers available to agents)
      mcpLibraryList: () => Promise<import('../shared/mcpRegistry').McpLibraryResult>
      // Appearance IPC (WS-B-1)
      setTitleBarOverlay: (color: string, symbolColor?: string) => Promise<void>
      noctaliaStatus: () => Promise<NoctaliaStatus>
      noctaliaRetry: () => Promise<NoctaliaStatus>
      noctaliaSetup: (version: NoctaliaVersion) => Promise<NoctaliaSetupResult>
      onNoctaliaChanged: (callback: (status: NoctaliaStatus) => void) => () => void
      setNativeColorMode: (mode: 'system' | 'light' | 'dark') => Promise<void>
      // File listing for command palette (CMND-02)
      fsListAllFiles: (rootDir: string) => Promise<string[]>
      // Recently-modified project files, newest first (WS15 — editor empty state)
      fsRecentFiles: (
        rootDir: string,
        limit?: number
      ) => Promise<{ path: string; modified: number }[]>
      // Slash command discovery for chat typeahead
      listSlashCommands: (projectPath?: string) => Promise<
        Array<{
          name: string
          description: string
          argumentHint?: string
          displayText?: string
          source: string
        }>
      >
      // Stream parser IPC (WS-A — Phase 3)
      onParserEvent: (
        callback: (event: import('../shared/streamEvents').StreamEvent) => void
      ) => () => void
      onParserCost: (
        callback: (cost: import('../shared/streamEvents').AgentCostData) => void
      ) => () => void
      onParserHandoff: (
        callback: (handoff: import('../shared/streamEvents').HandoffData) => void
      ) => () => void
      // Ollama IPC (OLLA-01)
      ollamaGenerate: (
        prompt: string,
        model: string,
        format?: 'json'
      ) => Promise<
        | { ok: true; result: string }
        | { ok: false; error: { type: string; message: string; model?: string } }
      >
      ollamaChat: (
        messages: Array<{ role: string; content: string }>,
        model: string,
        format?: 'json'
      ) => Promise<
        | { ok: true; result: string }
        | { ok: false; error: { type: string; message: string; model?: string } }
      >
      ollamaChatStream: (
        sessionId: string,
        messages: Array<{ role: string; content: string }>,
        model: string,
        numCtx?: number
      ) => Promise<
        | { ok: true; aborted?: boolean }
        | { ok: false; error: { type: string; message: string; model?: string } }
      >
      ollamaChatAbort: (sessionId: string) => void
      onOllamaChatToken: (
        callback: (payload: { sessionId: string; token: string; done?: boolean }) => void
      ) => () => void
      ollamaListModels: () => Promise<
        | { ok: true; result: Array<{ name: string; size: number; modified_at: string }> }
        | { ok: false; error: { type: string; message: string } }
      >
      ollamaModelCapabilities: (model: string) => Promise<{ tools: boolean }>
      // Ollama models (install / update / delete / detect)
      ollamaPull: (model: string) => Promise<import('@shared/ollamaRegistry').OllamaPullResult>
      ollamaPullAbort: (model: string) => void
      onOllamaPullProgress: (
        callback: (payload: import('@shared/ollamaRegistry').OllamaPullProgress) => void
      ) => () => void
      ollamaDelete: (model: string) => Promise<import('@shared/ollamaRegistry').OllamaDeleteResult>
      ollamaDetect: () => Promise<import('@shared/ollamaRegistry').OllamaStatus>
      usageGet: (
        brand: import('@shared/adapters/types').AgentBrand
      ) => Promise<import('@shared/providerUsage').ProviderUsageSnapshot | null>
      usageGetAll: () => Promise<import('@shared/providerUsage').ProviderUsageSnapshot[]>
      usageRefresh: (
        brand: import('@shared/adapters/types').AgentBrand
      ) => Promise<import('@shared/providerUsage').ProviderUsageSnapshot>
      usageActivity: (brand: import('@shared/adapters/types').AgentBrand) => Promise<void>
      usageProbeSignIn: () => Promise<void>
      usageSetBackground: (brands: import('@shared/adapters/types').AgentBrand[]) => Promise<void>
      onUsageUpdate: (
        callback: (snapshot: import('@shared/providerUsage').ProviderUsageSnapshot) => void
      ) => () => void
      familiarStatus: () => Promise<import('@shared/familiar/types').FamiliarStatus>
      familiarSaveAvatar: (
        avatar: import('@shared/familiar/types').FamiliarAvatar | null
      ) => Promise<import('@shared/familiar/types').FamiliarAvatar | null>
      familiarRuns: (
        query?: import('@shared/familiar/types').FamiliarRunQuery
      ) => Promise<import('@shared/familiar/types').Run[]>
      familiarInbox: () => Promise<import('@shared/familiar/types').InboxItem[]>
      familiarCards: (
        limit?: number
      ) => Promise<import('@shared/familiar/types').FamiliarFeedCard[]>
      familiarMarkCardRead: (
        cardId: string
      ) => Promise<import('@shared/familiar/types').FamiliarCard | null>
      familiarDecideProposal: (
        cardId: string,
        decision: 'approve' | 'reject'
      ) => Promise<import('@shared/familiar/types').FamiliarCard>
      familiarCancelScheduled: (
        requestId: string
      ) => Promise<import('@shared/familiar/types').FamiliarCard>
      familiarTrustMcp: (
        approvalId: string,
        level: import('@shared/familiar/types').McpTrustLevel
      ) => Promise<import('@shared/familiar/types').FamiliarCard>
      familiarMcpServers: (projectRoot: string | null, accessId?: string) => Promise<string[]>
      familiarApprove: (approvalId: string) => Promise<import('@shared/familiar/types').Approval>
      familiarDeny: (approvalId: string) => Promise<import('@shared/familiar/types').Approval>
      familiarAssign: (taskId: string) => Promise<import('@shared/familiar/types').Run>
      familiarUnassign: (taskId: string) => Promise<void>
      familiarLoginItem: () => Promise<import('@shared/familiar/types').FamiliarLoginItem>
      familiarConnectorStatus: () => Promise<
        import('@shared/familiar/types').FamiliarConnectorStatus
      >
      familiarConnectorPair: () => Promise<import('@shared/familiar/types').ConnectorPairCode>
      familiarConnectorUnpair: () => Promise<void>
      familiarConnectorTest: () => Promise<void>
      familiarRunEvents: (
        runId: string,
        query?: import('@shared/familiar/types').RunEventQuery
      ) => Promise<import('@shared/familiar/types').RunEvent[]>
      familiarResume: (runId: string) => Promise<import('@shared/familiar/types').Run>
      familiarDiscard: (runId: string) => Promise<void>
      familiarSteer: (
        runId: string,
        text: string,
        opts?: { interrupt?: boolean; cardId?: string }
      ) => Promise<import('@shared/familiar/types').RunSteerResult>
      familiarSupervise: (
        input: import('@shared/familiar/types').SuperviseInput
      ) => Promise<import('@shared/familiar/types').Run>
      familiarReplyToRequest: (
        cardId: string,
        text: string
      ) => Promise<import('@shared/familiar/types').Run>
      familiarRefileRequest: (
        cardId: string,
        directiveId: string
      ) => Promise<import('@shared/familiar/types').RequestFiling>
      /** A card image's data URI, read from Familiar's media folder (SK9). */
      familiarMedia: (path: string) => Promise<string>
      /** A link's title and thumbnail, or null while link previews are off (SK9). */
      familiarLinkPreview: (
        url: string
      ) => Promise<import('@shared/familiar/types').LinkPreview | null>
      familiarCatchUpRun: (sourceId: string) => Promise<void>
      familiarCatchUpSkip: (sourceId: string) => Promise<void>
      familiarSchedules: () => Promise<import('@shared/familiar/types').FamiliarSchedule[]>
      familiarSchedulePause: (sourceId: string) => Promise<void>
      familiarScheduleResume: (sourceId: string) => Promise<void>
      familiarScheduleRunNow: (sourceId: string) => Promise<void>
      familiarScheduleDelete: (sourceId: string) => Promise<void>
      familiarScheduleMove: (requestId: string, at: number) => Promise<void>
      familiarBriefs: (limit?: number) => Promise<import('@shared/familiar/types').FamiliarBrief[]>
      familiarGenerateBrief: () => Promise<import('@shared/familiar/types').FamiliarBrief>
      familiarRefreshCatalog: () => Promise<import('@shared/familiar/types').CatalogRefreshSummary>
      familiarUpkeepTemplates: () => Promise<import('@shared/familiar/types').UpkeepTemplateInfo[]>
      familiarOwnerships: (
        query?: import('@shared/familiar/types').FamiliarOwnershipQuery
      ) => Promise<import('@shared/familiar/types').WorkstreamOwnership[]>
      familiarOwnWorkstream: (
        input: import('@shared/familiar/types').WorkstreamOwnershipInput
      ) => Promise<import('@shared/familiar/types').WorkstreamOwnership>
      familiarReleaseWorkstream: (
        ownershipId: string
      ) => Promise<import('@shared/familiar/types').WorkstreamOwnership>
      familiarChains: (
        query?: import('@shared/familiar/types').FamiliarChainQuery
      ) => Promise<import('@shared/familiar/types').Chain[]>
      familiarPauseChain: (chainId: string) => Promise<import('@shared/familiar/types').Chain>
      familiarResumeChain: (chainId: string) => Promise<import('@shared/familiar/types').Chain>
      familiarStopChain: (chainId: string) => Promise<import('@shared/familiar/types').Chain>
      familiarRetryChainStep: (
        chainId: string,
        note?: string,
        discardChanges?: boolean
      ) => Promise<import('@shared/familiar/types').Run>
      familiarSkipChainStep: (chainId: string) => Promise<import('@shared/familiar/types').Chain>
      familiarRetryLanding: (chainId: string) => Promise<import('@shared/familiar/types').Chain>
      familiarPlanChain: (
        query: import('@shared/familiar/types').ChainPlanQuery
      ) => Promise<import('@shared/familiar/types').ChainPlan>
      familiarExportBrief: (
        day: string,
        projectRoot: string
      ) => Promise<import('@shared/familiar/types').BriefExportResult>
      familiarAccesses: () => Promise<import('@shared/familiar/types').ProjectAccess[]>
      familiarSaveAccess: (
        input: import('@shared/familiar/types').ProjectAccessInput
      ) => Promise<import('@shared/familiar/types').ProjectAccess>
      familiarDirectives: () => Promise<import('@shared/familiar/types').Directive[]>
      familiarSaveDirective: (
        input: import('@shared/familiar/types').DirectiveInput
      ) => Promise<import('@shared/familiar/types').Directive>
      familiarApproveDirective: (
        directiveId: string
      ) => Promise<import('@shared/familiar/types').Directive>
      familiarSetDefaultDirective: (
        directiveId: string
      ) => Promise<import('@shared/familiar/types').Directive>
      familiarDeleteDirective: (
        directiveId: string
      ) => Promise<import('@shared/familiar/types').Directive>
      familiarApproveAccess: (
        accessId: string
      ) => Promise<import('@shared/familiar/types').ProjectAccess>
      familiarPauseAccesses: (
        accessIds?: string[]
      ) => Promise<import('@shared/familiar/types').ProjectAccess[]>
      familiarResumeAccesses: (
        accessIds?: string[]
      ) => Promise<import('@shared/familiar/types').ProjectAccess[]>
      familiarRunWorkspace: (
        runId: string
      ) => Promise<import('@shared/familiar/types').RunWorkspace>
      familiarRunDiff: (runId: string) => Promise<import('@shared/familiar/types').RunFileDiff[]>
      familiarCheckoutRunBranch: (runId: string) => Promise<void>
      familiarContinueInChat: (
        runId: string,
        conversationId: string
      ) => Promise<import('@shared/familiar/types').ContinueInChatPlan>
      onFamiliarNotice: (
        callback: (notice: import('@shared/familiar/types').FamiliarNotice) => void
      ) => () => void
      /** Raise a background event; main applies the focus gate and per-type switches. */
      notify: (req: import('@shared/notifications').NotifyRequest) => void
      /** One OS notification past the gate and switches (Send Test Notification). */
      notificationTest: () => Promise<void>
      /** One ntfy push with the saved server and topic, even while ntfy is off. */
      notificationNtfyTest: () => Promise<void>
      /** A notification was clicked: open what it points at. */
      onNotificationActivate: (
        callback: (target: import('@shared/notifications').NotificationTarget) => void
      ) => () => void
      /** The OS refused a notification; show it as a toast instead. */
      onNotificationToast: (
        callback: (toast: import('@shared/notifications').NotificationToast) => void
      ) => () => void
      onFamiliarChanged: (
        callback: (change: import('@shared/familiar/types').FamiliarChange) => void
      ) => () => void
      ollamaInstallCommand: () => Promise<import('@shared/ollamaRegistry').OllamaInstallCommand>
      ollamaOpenExternal: (url: string) => Promise<void>
      httpAgenticListModels: (
        brand: import('../shared/adapters/types').AgentBrand,
        force?: boolean
      ) => Promise<import('../shared/httpAgentic').CatalogListResult>
      httpAgenticRunPricing: (
        reqs: import('../shared/agents/runCost').RunPricingRequest[]
      ) => Promise<Record<string, import('../shared/agents/runCost').RunPricing | null>>
      antigravityListModels: (
        force?: boolean
      ) => Promise<import('../shared/antigravityCatalog').AntigravityModelList>
      antigravityIsInstalled: () => Promise<boolean>
      kiroListModels: (
        force?: boolean
      ) => Promise<import('../shared/kiroCatalog').KiroCatalogResult>
      onKiroCatalogChanged: (
        callback: (result: import('../shared/kiroCatalog').KiroCatalogResult) => void
      ) => () => void
      // Capability detection
      capabilitiesDetect: () => Promise<import('@shared/capabilities').CapabilityMap>
      capabilitiesRefresh: () => Promise<import('@shared/capabilities').CapabilityMap>
      // Storage (WS20-13)
      storageUsage: () => Promise<import('@shared/storage').StorageUsage>
      storageChatDetail: (hash: string) => Promise<import('@shared/storage').ChatDbDetail>
      storageRun: (
        action: import('@shared/storage').StorageAction
      ) => Promise<import('@shared/storage').StorageActionResult>
      storageCompact: (hash: string) => Promise<import('@shared/storage').StorageActionResult>
      // Speech IPC (SPEECH-P1)
      speechSynthesize: (
        id: string,
        provider: 'system' | 'piper',
        opts: { text: string; voice?: string; rate?: number }
      ) => Promise<
        | { ok: true; result: { audio: Uint8Array; mime: 'audio/wav' } }
        | { ok: false; error: { type: string; message: string } }
      >
      speechSynthesizeAbort: (id: string, provider: 'system' | 'piper') => void
      speechListVoices: (
        provider: 'system' | 'piper'
      ) => Promise<
        | { ok: true; result: Array<{ id: string; label: string; lang: string }> }
        | { ok: false; error: { type: string; message: string } }
      >
      speechTranscribe: (
        id: string,
        provider: 'system' | 'whisper',
        opts: {
          wav: Uint8Array
          language?: string
          model?: string
          binaryPath?: string
          modelPath?: string
        }
      ) => Promise<
        | { ok: true; result: { text: string } }
        | { ok: false; error: { type: string; message: string } }
      >
      speechTranscribeAbort: (id: string, provider: 'system' | 'whisper') => void
      speechEnsureWhisper: (opts: {
        model: string
        modelPath?: string
        binaryPath?: string
      }) => Promise<{ ok: true } | { ok: false; error: { type: string; message: string } }>
      onWhisperInstallProgress: (
        callback: (payload: {
          model: string
          received: number
          total: number
          fraction: number
        }) => void
      ) => () => void
      // Formatter config IPC
      formatterResolveConfig: () => Promise<{
        biome: Record<string, unknown> | null
      }>
      /** Format as the file's own project Prettier would; `fallback` when it has none. */
      formatterPrettierFormat: (
        source: string,
        filePath: string
      ) => Promise<
        | { ok: true; code: string }
        | { ok: false; error: string }
        | { fallback: true; config: Record<string, unknown> | null }
      >
      formatterBiomeFormat: (
        source: string,
        languageId: string,
        filePath?: string
      ) => Promise<{ ok: true; code: string } | { ok: false; error: string }>
      rustFormat: (
        source: string,
        filePath: string
      ) => Promise<{ ok: true; code: string } | { ok: false; error: string }>
      // Language servers (WS15-6)
      lspRequest: <K extends LspRequestKind>(
        kind: K,
        params: LspRequestParams<K>
      ) => Promise<LspResult<LspRequestResult<K>>>
      lspNotify: (notification: LspNotification) => void
      lspStatuses: () => Promise<LspServerStatus[]>
      lspLanguages: () => Promise<string[]>
      lspRegistry: () => Promise<LspRegistrySnapshot>
      lspAddUserServer: (
        input: LspUserServerInput,
        at?: { scope?: LspUserServerScope; index?: number }
      ) => Promise<LspAddServerResult>
      lspUpdateUserServer: (
        scope: LspUserServerScope,
        id: string,
        input: LspUserServerInput
      ) => Promise<LspAddServerResult>
      lspRemoveUserServer: (scope: LspUserServerScope, id: string) => Promise<LspRemoveServerResult>
      onLspRegistryChanged: (callback: () => void) => () => void
      onLspDiagnostics: (callback: (payload: LspDiagnosticsPayload) => void) => () => void
      onLspServerStatus: (callback: (status: LspServerStatus) => void) => () => void
      onLspReleased: (callback: (payload: LspReleasedPayload) => void) => () => void
      // External editor IPC (M1 — WS-E)
      editorOpenExternal: (
        filePath: string,
        line?: number
      ) => Promise<{ ok: boolean; error?: string }>
      // Preview Mode (Phase X — WS-A)
      previewDetectSupport: (
        projectRoot: string
      ) => Promise<import('../shared/preview/preview').ProjectSupport>
      previewCreate: (
        opts: import('../shared/preview/preview').CreatePreviewSessionOptions
      ) => Promise<import('../shared/preview/preview').PreviewSession>
      previewStart: (
        sessionId: string
      ) => Promise<import('../shared/preview/preview').PreviewSession>
      previewStop: (sessionId: string) => Promise<void>
      previewSleep: (sessionId: string) => Promise<void>
      previewWake: (
        sessionId: string
      ) => Promise<import('../shared/preview/preview').PreviewSession>
      previewRestart: (
        sessionId: string
      ) => Promise<import('../shared/preview/preview').PreviewSession>
      previewList: () => Promise<Array<import('../shared/preview/preview').PreviewSession>>
      previewSetBounds: (
        sessionId: string,
        bounds: { x: number; y: number; width: number; height: number }
      ) => void
      previewSetVisible: (sessionId: string, visible: boolean) => void
      previewSetZoom: (sessionId: string, factor: number) => void
      previewSendCommand: <T = unknown>(
        sessionId: string,
        method: string,
        params?: object
      ) => Promise<T>
      previewCapturePage: (sessionId: string) => Promise<string | null>
      onPreviewEvent: (callback: (event: { type: string; payload: unknown }) => void) => () => void
      onPreviewAgentControl: (
        callback: (payload: { conversationId: string; active: boolean; tiers: string[] }) => void
      ) => () => void
      onKleronOpenPreview: (callback: (payload: { sessionId: string }) => void) => () => void
      previewRevokeAgentControl: (conversationId: string) => Promise<void>
      // Preview build config IPC (per-folder — pass the active repo path)
      previewConfigGet: (
        projectPath?: string
      ) => Promise<import('../shared/previewConfig').ResolvedPreviewConfig>
      previewConfigSetConfigs: (
        configs: import('../shared/previewConfig').PreviewBuildConfig[],
        projectPath?: string
      ) => Promise<void>
      previewConfigSetActive: (id: string, projectPath?: string) => Promise<void>
      onPreviewConfigChanged: (
        callback: (payload: {
          projectPath: string
          config: import('../shared/previewConfig').ProjectPreviewConfig
        }) => void
      ) => () => void
      // Widget plugin IPC
      widgetsDiscover: () => Promise<import('../shared/widgets').WidgetDiscoveryResult[]>
      widgetsReload: () => Promise<import('../shared/widgets').WidgetDiscoveryResult[]>
      widgetsOpenExternal: (url: string) => Promise<void>
      /** Open `~/.kleron/widgets/`, or reveal one widget's folder in it. */
      widgetsOpenFolder: (id?: string) => Promise<void>
      widgetsCall: (req: {
        widgetId: string
        name: string
        args?: Record<string, unknown>
      }) => Promise<{ ok: true; data?: unknown } | { ok: false; error: string }>
      // Chat persistence IPC (M3 — P1)
      chatCreateConversation: (
        input: import('../shared/chatDb').CreateConversationInput,
        /** Omitted: the open project's db (scratch when none is open). A space id: that live space's. */
        scope?: import('../shared/chatDb').ChatCreateTarget
      ) => Promise<import('../shared/chatDb').Conversation>
      chatGetConversation: (id: string) => Promise<import('../shared/chatDb').Conversation | null>
      chatListConversations: (
        scope?: import('../shared/chatDb').ChatScope
      ) => Promise<import('../shared/chatDb').Conversation[]>
      chatListConversationSummaries: (
        scope?: import('../shared/chatDb').ChatScope
      ) => Promise<import('../shared/chatDb').ConversationSummary[]>
      chatUpdateConversation: (
        id: string,
        input: import('../shared/chatDb').UpdateConversationInput
      ) => Promise<void | null>
      chatDeleteConversation: (id: string) => Promise<void | null>
      chatAddMessage: (
        conversationId: string,
        input: import('../shared/chatDb').CreateMessageInput
      ) => Promise<import('../shared/chatDb').PersistedChatMessage | null>
      chatGetMessages: {
        (conversationId: string): Promise<import('../shared/chatDb').PersistedChatMessage[]>
        (
          conversationId: string,
          options: import('../shared/chatDb').ChatMessagesPageOptions
        ): Promise<import('../shared/chatDb').ChatMessagesPage>
      }
      chatDeleteMessage: (conversationId: string, messageId: string) => Promise<void | null>
      chatSearchMessages: (
        query: string,
        scope?: import('../shared/chatDb').ChatScope
      ) => Promise<import('../shared/chatDb').ChatSearchResult[]>
      chatPruneConversations: (
        maxCount: number,
        scope?: import('../shared/chatDb').ChatScope
      ) => Promise<number>
      chatUpsertAgentRun: (
        input: import('../shared/chatDb').UpsertAgentRunInput
      ) => Promise<void | null>
      chatListAgentRuns: () => Promise<import('../shared/chatDb').PersistedAgentRun[]>
      chatDeleteAgentRun: (conversationId: string, model: string) => Promise<void | null>
      chatUpsertSubagentRun: (
        input: import('../shared/chatDb').UpsertSubagentRunInput
      ) => Promise<void | null>
      chatListSubagentRuns: (
        conversationId: string
      ) => Promise<import('../shared/chatDb').PersistedSubagentRun[]>
      chatCountSubagentRuns: () => Promise<
        Record<string, import('../shared/chatDb').SubagentRunCounts>
      >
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
      }) => Promise<string>
      claudeStreamSendUser: (
        conversationId: string,
        text: string,
        images?: AgentImageBlock[]
      ) => Promise<boolean>
      claudeStreamInterrupt: (
        conversationId: string,
        opts?: { endCommands?: boolean }
      ) => Promise<void>
      claudeStreamSetPermissionMode: (
        conversationId: string,
        mode: 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'
      ) => Promise<boolean>
      /**
       * `needsResume` means the decision could not be handed to a live tool
       * call — the agent's MCP client had already timed out the request. The
       * caller must replay it as a user turn or the answer is lost.
       */
      claudeStreamRespondToPermission: (
        conversationId: string,
        decision: {
          requestId: string
          behavior: 'allow' | 'deny'
          updatedInput?: Record<string, unknown>
          message?: string
          interrupt?: boolean
        }
      ) => Promise<{ delivered: boolean; needsResume: boolean }>
      claudeStreamEnd: (conversationId: string) => Promise<void>
      claudeStreamIsAlive: (conversationId: string) => Promise<boolean>
      /** The brand and model a conversation's live session runs; null when it has none. */
      claudeStreamGetAgent: (
        conversationId: string
      ) => Promise<{ brand: import('../shared/adapters/types').AgentBrand; model?: string } | null>
      /** True when the session was started to resume one its agent no longer has. */
      claudeStreamLostResume: (conversationId: string) => Promise<boolean>
      claudeStreamGetActiveTurn: (
        conversationId: string
      ) => Promise<import('../shared/streamEvents').ActiveTurnSnapshot | null>
      onStreamIdleEnd: (
        callback: (payload: { conversationId: string; terminalId: string }) => void
      ) => () => void
      // Kleron MCP bridge (0.9 — runtime adapter)
      kleronMcpIssueSession: (opts: {
        conversationId: string
        brand: import('../shared/adapters/types').AgentBrand
        agentLabel?: string
        transport?: 'one-shot' | 'stream-session'
        terminalId?: string
        wantsConfigFile?: boolean
      }) => Promise<{
        url: string
        port: number
        sessionToken: string
        bearerToken: string
        headerAuthUrl: string
        configFilePath?: string
      }>
      kleronMcpBindTerminal: (sessionToken: string, terminalId: string) => Promise<void>
      kleronMcpRevokeByConversation: (conversationId: string) => Promise<void>
      /** True when the card is live but its tool call was already released (60s MCP client timeout). */
      kleronMcpIsInteractionDetached: (requestId: string) => Promise<boolean>
      kleronMcpStatus: () => Promise<{
        running: boolean
        port?: number
        sessions: { conversationId: string; brand: string; bound: boolean }[]
      }>
      kleronMcpRestart: () => Promise<void>
      onKleronMcpInteractionCancelled: (
        callback: (payload: { conversationId: string; requestId: string }) => void
      ) => () => void
      // Kanban store (0.9 — .kleron/ project data layer)
      kanbanIsInitialized: () => Promise<boolean>
      kanbanInit: () => Promise<import('../shared/kanban').KanbanBoard>
      kanbanGetBoard: (
        root?: string
      ) => Promise<import('../shared/kanban').KanbanBoardSnapshot | null>
      kanbanListCards: (filter?: {
        status?: string
      }) => Promise<import('../shared/kanban').KanbanCard[]>
      kanbanGetCard: (taskId: string) => Promise<import('../shared/kanban').KanbanCard | null>
      kanbanCreateCard: (
        input: import('../shared/kanban').KanbanCardCreate
      ) => Promise<import('../shared/kanban').KanbanCard>
      kanbanUpdateCard: (
        taskId: string,
        patch: import('../shared/kanban').KanbanCardUpdate
      ) => Promise<import('../shared/kanban').KanbanCard>
      kanbanMoveCard: (
        taskId: string,
        status: string,
        order?: number
      ) => Promise<import('../shared/kanban').KanbanCard>
      kanbanDeleteCard: (taskId: string) => Promise<boolean>
      kanbanGetCardPath: (taskId: string) => Promise<string | null>
      onKanbanChanged: (callback: (tag?: SpaceTag) => void) => () => void
      // Workstreams (Phase W — .kleron/workstreams.json registry)
      workstreamGetSnapshot: () => Promise<import('../shared/kanban').WorkstreamSnapshot>
      workstreamList: () => Promise<import('../shared/kanban').Workstream[]>
      workstreamGet: (tag: string) => Promise<import('../shared/kanban').Workstream | null>
      workstreamResolveConfig: () => Promise<import('../shared/kanban').WorkstreamConfig>
      workstreamCreate: (
        input: import('../shared/kanban').WorkstreamCreate
      ) => Promise<import('../shared/kanban').Workstream>
      workstreamUpdate: (
        tag: string,
        patch: import('../shared/kanban').WorkstreamUpdate
      ) => Promise<import('../shared/kanban').Workstream>
      workstreamDelete: (tag: string) => Promise<boolean>
      workstreamSetProjectConfig: (
        config: Partial<import('../shared/kanban').WorkstreamConfig> | null
      ) => Promise<void>
      onWorkstreamsChanged: (callback: (tag?: SpaceTag) => void) => () => void
      // Task ↔ worktree bindings (0.9 — D1)
      taskBindWorktree: (
        input: import('../shared/kanban').TaskWorktreeBindInput
      ) => Promise<import('../shared/kanban').TaskWorktreeBinding>
      taskUnbindWorktree: (taskId: string) => Promise<void>
      taskListBindings: () => Promise<import('../shared/kanban').TaskWorktreeBinding[]>
      onTaskBindingsChanged: (
        callback: (payload: import('../shared/kanban').TaskBindingsChangedPayload) => void
      ) => () => void
      // Wiki store (0.9 — .kleron/wiki project knowledge base)
      wikiList: () => Promise<import('../shared/wiki').WikiDoc[]>
      wikiRead: (name: string) => Promise<import('../shared/wiki').WikiDoc | null>
      wikiCreate: (
        input: import('../shared/wiki').WikiDocCreate
      ) => Promise<import('../shared/wiki').WikiDoc>
      wikiUpdate: (
        name: string,
        patch: import('../shared/wiki').WikiDocUpdate
      ) => Promise<import('../shared/wiki').WikiDoc>
      wikiDelete: (name: string) => Promise<boolean>
      wikiSearch: (query: string) => Promise<import('../shared/wiki').WikiSearchResult[]>
      wikiResolveLink: (target: string) => Promise<import('../shared/wiki').WikiResolveResult>
      wikiGetBacklinks: (target: string) => Promise<import('../shared/wiki').WikiBacklink[]>
      wikiGetIndex: () => Promise<import('../shared/wiki').WikiIndexEntry[]>
      onWikiChanged: (callback: (tag?: SpaceTag) => void) => () => void
      // Prose navigator state (WS27-2 — .kleron/prose.json + local Recent)
      proseGetConfig: () => Promise<import('../shared/prose').ProseState>
      prosePin: (
        ref: import('../shared/prose').ProseRef,
        label?: string
      ) => Promise<import('../shared/prose').ProseState>
      proseUnpin: (pinId: string) => Promise<import('../shared/prose').ProseState>
      proseSetPinLabel: (
        pinId: string,
        label: string | null
      ) => Promise<import('../shared/prose').ProseState>
      proseSetFavorite: (
        ref: import('../shared/prose').ProseRef,
        favorite: boolean
      ) => Promise<import('../shared/prose').ProseState>
      proseSetOrder: (
        folder: import('../shared/prose').ProseRef,
        names: string[]
      ) => Promise<import('../shared/prose').ProseState>
      proseCreateDoc: (
        folder: import('../shared/prose').ProseRef,
        input: string
      ) => Promise<import('../shared/prose').ProseEntryResult>
      proseCreateFolder: (
        folder: import('../shared/prose').ProseRef,
        name: string
      ) => Promise<import('../shared/prose').ProseEntryResult>
      proseMove: (
        from: import('../shared/prose').ProseRef,
        toFolder: import('../shared/prose').ProseRef,
        name: string,
        order?: string[]
      ) => Promise<import('../shared/prose').ProseMoveResult>
      proseTrash: (
        ref: import('../shared/prose').ProseRef
      ) => Promise<import('../shared/prose').ProseEntryResult>
      proseTouchRecent: (
        ref: import('../shared/prose').ProseRef
      ) => Promise<import('../shared/prose').ProseState>
      /** Null when a newer search from this window superseded it. */
      proseSearch: (query: string) => Promise<import('../shared/prose').ProseSearchResult[] | null>
      /** Markdown docs under a folder, capped, for a chat context card. */
      proseListDocs: (
        folder: import('../shared/prose').ProseRef
      ) => Promise<import('../shared/prose').ProseDocListing>
      /** Store an image in the `assets/` folder beside a doc; returns its relative link. */
      proseSaveImage: (
        doc: import('../shared/prose').ProseRef,
        source: import('../shared/prose').ProseImageSource
      ) => Promise<import('../shared/prose').ProseImageResult>
      /** What promoting a doc to the wiki will do, for the confirm dialog (WS27-15). */
      prosePromotePlan: (
        ref: import('../shared/prose').ProseRef
      ) => Promise<import('../shared/prose').ProsePromotePlan>
      /** Move a doc into the wiki as `name`; returns the new wiki doc's path. */
      prosePromote: (
        ref: import('../shared/prose').ProseRef,
        name: string
      ) => Promise<import('../shared/prose').ProsePromoteResult>
      /** Start an inline AI action on the delegate service, routed as writing work (WS27-14). */
      proseAiStart: (prompt: string) => Promise<import('../shared/prose').ProseAiStart>
      /** Block until a Prose AI job finishes. */
      proseAiAwait: (jobId: string) => Promise<import('../shared/prose').ProseAiResult>
      proseAiCancel: (jobId: string) => Promise<boolean>
      onProseConfigChanged: (
        callback: (state: import('../shared/prose').ProseState, tag?: SpaceTag) => void
      ) => () => void
      // Artifact store (WS14 — .kleron/artifacts versioned agent output)
      artifactsList: () => Promise<import('../shared/artifacts').ArtifactMeta[]>
      artifactsGet: (id: string) => Promise<import('../shared/artifacts').ArtifactMeta | null>
      artifactsReadVersion: (
        id: string,
        version?: import('../shared/artifacts').ArtifactVersionRef
      ) => Promise<import('../shared/artifacts').ArtifactVersionContent | null>
      /** Absolute path of a version file on disk, or null if it can't be resolved. */
      artifactsVersionPath: (
        id: string,
        version?: import('../shared/artifacts').ArtifactVersionRef
      ) => Promise<string | null>
      // Artifact view (WS14-5 — `html` on a partition-isolated WebContentsView)
      artifactsOpenView: (
        id: string,
        version?: import('../shared/artifacts').ArtifactVersionRef
      ) => Promise<import('../shared/preview/preview').PreviewSession>
      artifactsCloseView: (id: string) => Promise<void>
      artifactsOpenExternal: (
        id: string,
        version?: import('../shared/artifacts').ArtifactVersionRef
      ) => Promise<import('../shared/artifacts').ArtifactExportResult>
      artifactsSaveAs: (
        id: string,
        version?: import('../shared/artifacts').ArtifactVersionRef
      ) => Promise<import('../shared/artifacts').ArtifactExportResult>
      artifactsSaveScreenshot: (
        id: string,
        dataUri: string
      ) => Promise<import('../shared/artifacts').ArtifactExportResult>
      // Refine with… (WS14-11 — cross-model artifact regeneration)
      artifactsRefine: (
        request: import('../shared/artifacts').ArtifactRefineRequest
      ) => Promise<import('../shared/artifacts').ArtifactRefineRun>
      artifactsRefineCancel: (runId: string) => Promise<boolean>
      artifactsRefineActive: (
        artifactId: string
      ) => Promise<import('../shared/artifacts').ArtifactRefineRun | null>
      onArtifactRefineState: (
        callback: (run: import('../shared/artifacts').ArtifactRefineRun) => void
      ) => () => void
      onArtifactBlockedRequest: (
        callback: (blocked: import('../shared/artifacts').ArtifactBlockedRequest) => void
      ) => () => void
      // Agent-driven navigation (0.9 — B3)
      onKleronOpenDoc: (callback: (payload: { path: string }) => void) => () => void
      onKleronOpenCard: (callback: (payload: { taskId: string }) => void) => () => void
      onKleronOpenArtifact: (
        callback: (payload: import('../shared/artifacts').ArtifactOpenPayload) => void
      ) => () => void
      onKleronOpenProject: (
        callback: (payload: { path: string; name: string }) => void
      ) => () => void
      // Popout window IPC (Phase 3)
      popoutCreate: (
        panelId: string,
        bounds?: Partial<{ x: number; y: number; width: number; height: number }>,
        params?: Record<string, unknown>
      ) => Promise<{ panelId: string } | null>
      popoutClose: (panelId: string) => Promise<void>
      popoutDockBack: (panelId: string) => Promise<void>
      popoutGetParams: (panelId: string) => Promise<Record<string, unknown> | null>
      popoutList: () => Promise<string[]>
      popoutCloseAll: () => Promise<void>
      onPopoutClosed: (callback: (panelId: string) => void) => () => void
      onPopoutDockBack: (
        callback: (panelId: string, params?: Record<string, unknown>) => void
      ) => () => void
      popoutDispatch: (payload: import('../shared/popout').PopoutDispatch) => Promise<void>
      onPopoutDispatch: (
        callback: (payload: import('../shared/popout').PopoutDispatch) => void
      ) => () => void
    }
  }
}

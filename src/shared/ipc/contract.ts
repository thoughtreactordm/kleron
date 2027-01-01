/**
 * IPC contract between main and preload. Each entry's args are what crosses the wire, not the
 * `window.api` method's own params. Preview has its own contract in src/shared/preview/. No
 * electron imports, so both processes and tests can load it.
 */
import type { AgentBrand } from '../adapters/types'
import type { ReasoningEffort } from '../modelCapabilities'
import type { AgentImageBlock } from '../agentImages'
import type { RunPricing, RunPricingRequest } from '../agents/runCost'
import type { AntigravityModelList } from '../antigravityCatalog'
import type { MuseModelList } from '../museCatalog'
import type { MuseTrustReply } from '../museTrust'
import type {
  ArtifactBlockedRequest,
  ArtifactExportResult,
  ArtifactMeta,
  ArtifactOpenPayload,
  ArtifactRefineRequest,
  ArtifactRefineRun,
  ArtifactVersionContent,
  ArtifactVersionRef
} from '../artifacts'
import type { BlueprintDefinition, SaveSpaceAsBlueprintInput } from '../blueprints'
import type {
  HubSpaceSources,
  HubVaultFileContent,
  HubVaultFileEntry,
  HubVaultSnapshot,
  HubVaultSubdir
} from '../hubVault'
import type {
  ProjectCreateInput,
  ProjectCreateResult,
  ProjectOpenConfirmedPayload,
  ProjectOpenRequestPayload
} from '../projectCreate'
import type {
  BugReportBundle,
  BugReportCaptureInput,
  DiagnosisDiffSummary,
  DiagnosisDraftPrInput,
  DiagnosisDraftPrResult,
  DiagnosisEnvInspectInput,
  DiagnosisRepoDetection,
  DiagnosisWorkspaceHandle,
  DiagnosisWorkspacePrepareInput,
  DiagnosisWorkspaceRemoveInput
} from '../bugReport'
import type { CapabilityMap } from '../capabilities'
import type {
  AddMilestoneInput,
  CreateMissionInput,
  MissionAutoResumeEvent,
  MissionChildEvent,
  MissionMilestoneRecord,
  MissionSettlementRequest,
  MissionSettlementResult,
  MissionWithMilestones,
  UpdateMilestoneInput
} from '../missions'
import type { ChatCompactResult } from '../chat'
import type { ChatDistillDraft, ChatDistillInput } from '../chatDistill'
import type { BuildHandoffRequest, BuildHandoffResult } from '../chatHandoff'
import type {
  ChatCreateTarget,
  ChatGroup,
  ChatScope,
  ChatSearchResult,
  Conversation,
  ConversationSummary,
  CreateChatGroupInput,
  CreateConversationInput,
  CreateMessageInput,
  UpdateChatGroupInput,
  KeptAnswer,
  PersistedAgentRun,
  PersistedChatMessage,
  PersistedSubagentRun,
  ShownAnswer,
  SubagentRunCounts,
  UpsertAgentRunInput,
  UpsertSubagentRunInput,
  UpdateConversationInput,
  ChatMessagesPage,
  ChatMessagesPageOptions
} from '../chatDb'
import type {
  TicketSnapshotView,
  TrackerBindWorkstreamInput,
  TrackerBindWorkstreamResult,
  TrackerConnectionTestResult,
  TrackerParsedUrl,
  TrackerProvider,
  TrackerRefreshOptions,
  TrackerRefreshResult,
  TrackerSearchResult
} from '../trackers'
import type { EditCommand, EditContextMenuParams } from '../contextMenu'
import type { DiagDump, DiagReport } from '../diagnostics'
import type { DecisionTestOutcome, DecisionTransportId } from '../decision/types'
import type { LadderStatus, TierLadder } from '../delegate/route'
import type { DiffPatchResult } from '../diffCard'
import type { ConnectorPairCode, FamiliarConnectorStatus } from '../familiar/connectors'
import type {
  FamiliarLibraryItem,
  FamiliarLibraryListFilter,
  FamiliarLibraryPinInput,
  FamiliarLibraryPromoteInput,
  FamiliarLibraryReadResult,
  FamiliarLibraryRemoveInput,
  FamiliarLibraryRemoveResult
} from '../familiar/library'
import type {
  FamiliarChange,
  FamiliarDraftCheck,
  FamiliarLoginItem,
  Job,
  JobParkedBy,
  SquadAskBulkResult,
  SquadAvatar,
  SquadCardView,
  SquadEventTrigger,
  SquadList
} from '../familiar/squad'
import type {
  SquadAskView,
  SquadDeliverReply,
  SquadDeliverRequest,
  SquadFamiliarStatus,
  SquadJobLine,
  SquadMessageRoute,
  SquadMirrorReply,
  SquadRosterEntry,
  SquadSummary
} from '../familiar/squadThread'
import type {
  FileTransferOptions,
  FileTransferResult,
  CappedRead,
  FsExistsResult,
  StagedDelete
} from '../fileOps'
import type { GitBranchList, GraphScope, RawGraphCommit } from '../gitGraph'
import type { GitStatusResult } from '../gitHealth'
import type { CatalogListResult } from '../httpAgentic'
import type {
  CheckCancelOptions,
  CheckLogChunk,
  CheckLogSnapshot,
  CheckRunDeletedEvent,
  CheckRunDetail,
  CheckRunListOptions,
  CheckRunStart,
  CheckRunSummary,
  CheckRunsSnapshot,
  ChecksSuggestion,
  VerifyChatEvent,
  VerifyStuckInput
} from '../checks'
import type {
  KanbanBoard,
  KanbanBoardSnapshot,
  KanbanCard,
  KanbanCardCreate,
  KanbanCardUpdate,
  KanbanInitOptions,
  KanbanLocalBoardStatus,
  KanbanMigrateToLocalInput,
  KanbanMigrateToLocalResult,
  TaskBindingsChangedPayload,
  TaskClaimPinnedInput,
  TaskReleaseChatAssignmentInput,
  TaskWorktreeBindInput,
  TaskWorktreeBinding,
  Workstream,
  WorkstreamConfig,
  WorkstreamCreate,
  WorkstreamDeleteOptions,
  WorkstreamRetireOptions,
  WorkstreamRetireResult,
  WorkstreamSnapshot,
  WorkstreamUpdate
} from '../kanban'
import type { KiroCatalogResult } from '../kiroCatalog'
import type {
  LspAddServerResult,
  LspDiagnosticsPayload,
  LspNotification,
  LspRegistrySnapshot,
  LspReleasedPayload,
  LspRemoveServerResult,
  LspRequestResult,
  LspResult,
  LspServerStatus,
  LspUserServerInput,
  LspUserServerScope,
  LspRequestEnvelope,
  LspRequestKind
} from '../lsp'
import type { McpLibraryResult } from '../mcpRegistry'
import type { NotificationTarget, NotificationToast, NotifyRequest } from '../notifications'
import type {
  OllamaDeleteResult,
  OllamaError,
  OllamaInstallCommand,
  OllamaPullProgress,
  OllamaPullResult,
  OllamaStatus
} from '../ollamaRegistry'
import type {
  AbCellSpec,
  AbRunRecord,
  AbRunSummary,
  AbTaskSpec,
  HwfitRecommendation
} from '../ollamaHwfit'
import type {
  CatalogList,
  EvalChoices,
  EvalPlan,
  EvalProgress,
  EvalResult,
  LedgerEntry,
  LedgerTrust,
  PullPreview
} from '../catalog/types'
import type { PermissionDecision } from '../permissions'
import type { PopoutDispatch } from '../popout'
import type {
  BrowserTab,
  CreateBrowserTabOptions,
  CreatePreviewSessionOptions,
  PreviewSession,
  ProjectSupport,
  ViewportSpec
} from '../preview/preview'
import type {
  PreviewBuildConfig,
  ProjectPreviewConfig,
  ResolvedPreviewConfig
} from '../previewConfig'
import type {
  ProseAiResult,
  ProseAiStart,
  ProseDocListing,
  ProseEntryResult,
  ProseImageResult,
  ProseImageSource,
  ProseMoveResult,
  ProsePromotePlan,
  ProsePromoteResult,
  ProseRef,
  ProseSearchResult,
  ProseState
} from '../prose'
import type { ProviderUsageSnapshot } from '../providerUsage'
import type { SearchDoneEvent, SearchResultsEvent, SearchStartOptions } from '../search'
import type { SettingsSchema } from '../settings'
import type { SecretSettingKey, SecretsStatus } from '../settings/secrets'
import type {
  ClaimHolder,
  DispatchStatusSnapshot,
  FamiliarsSkip,
  HubDispatchReply,
  HubDispatchRequest,
  HubJobDispatchRequest,
  LiveSpace,
  SpaceEntry,
  SpaceLifecycleResult,
  SpaceOpenInput,
  SpaceOpenResult,
  SpaceRestoreFailure,
  SpaceStatusReport,
  SpaceTag,
  SpaceUpsert
} from '../spaces'
import type { SpacesMenuModel } from '../spacesMenu'
import type {
  EnsureSttOptions,
  SttProviderId as SpeechSttProvider,
  TranscribeOptions,
  TtsProviderId as SpeechTtsProvider,
  WhisperInstallProgress
} from '../speech/types'
import type { ChatDbDetail, StorageAction, StorageActionResult, StorageUsage } from '../storage'
import type {
  ActiveTurnSnapshot,
  AgentCostData,
  BackgroundTask,
  DelegateRerun,
  HandoffData,
  StreamEvent,
  RewindPoint,
  RewindTarget
} from '../streamEvents'
import type { TerminalShellInfo } from '../terminalShell'
import type {
  KleronThemeFile,
  ThemeCssUpdatedEvent,
  ThemeDeleteRequest,
  ThemeDeleteResult,
  ThemeExportRequest,
  ThemeExportResult,
  ThemeImportResult,
  ThemeOpenCssRequest,
  ThemeOpenCssResult,
  ThemeSaveRequest,
  ThemeSaveResult
} from '../theme'
import type { NoctaliaSetupResult, NoctaliaStatus, NoctaliaVersion } from '../theme/noctalia'
import type {
  WidgetBackendEvent,
  WidgetBackendStatus,
  WidgetBackendStatusEvent,
  WidgetCallRequest,
  WidgetCallResult,
  WidgetDevLink,
  WidgetDevLinkRequest,
  WidgetDiscoveryResult,
  WidgetInstallRequest,
  WidgetInstallResult,
  WidgetMcpStatus,
  WidgetMcpStatusEvent
} from '../widgets'
import type {
  WidgetScaffoldDraft,
  WidgetScaffoldRequest,
  WidgetScaffoldResult
} from '../widgetScaffold'
import type { ModelChangedEvent } from '../projectModel'
import type { ChatPlacementReason } from '../chatPlacement'
import type { SessionStopReason } from '../sessionStop'
import type {
  WikiBacklink,
  WikiDoc,
  WikiDocCreate,
  WikiDocUpdate,
  WikiIndexEntry,
  WikiResolveResult,
  WikiSearchResult
} from '../wiki'
import type { ActiveRepo, AddFolderResult, RemoveFolderResult, Workspace } from '../workspace'
import type {
  WorktreeApplyResult,
  WorktreeChurn,
  WorktreeFileChange,
  WorktreeMergeResult
} from '../worktree'

export interface IpcInvokeMap {
  'platform:userDirs': () => UserDirs
  'dialog:openFolder': (opts?: { title?: string; defaultPath?: string }) => string | null
  'shell:openExternal': (url: string) => void
  'clipboard:writeText': (text: string) => boolean
  'clipboard:readText': () => string
  'contextMenu:edit': (command: EditCommand) => void
  'contextMenu:replaceMisspelling': (word: string) => void
  'contextMenu:addToDictionary': (word: string) => void
  'window:setTitle': (title: string) => void
  'screenshot:saveTempFile': (dataUri: string) => string
  'attachments:writeImage': (dataUri: string) => string
  'dialog:saveWorkspace': () => string | null
  'dialog:openWorkspace': () => string | null
  'window:setTitleBarOverlay': (color: string, symbolColor?: string) => void
  'window:setNativeColorMode': (mode: 'system' | 'light' | 'dark') => void
  'notifications:test': () => void
  'notifications:ntfyTest': () => void
  'capabilities:detect': () => CapabilityMap

  'capabilities:refresh': () => CapabilityMap

  'editor:openExternal': (
    filePath: string,
    line?: number
  ) => {
    ok: boolean
    error?: string
  }
  'diag:dump': (limit?: number) => DiagDump
  'diag:logPath': () => string
  'diag:captureBugReport': (input?: BugReportCaptureInput) => BugReportBundle
  'bugReport:inspectEnv': (input?: DiagnosisEnvInspectInput) => DiagnosisRepoDetection
  'bugReport:prepareWorkspace': (input: DiagnosisWorkspacePrepareInput) => DiagnosisWorkspaceHandle
  'bugReport:getDiff': (workspacePath: string) => DiagnosisDiffSummary
  'bugReport:createDraftPr': (input: DiagnosisDraftPrInput) => DiagnosisDraftPrResult
  'bugReport:removeWorkspace': (input: DiagnosisWorkspaceRemoveInput) => void
  'fs:readDirectory': (dirPath: string) => Array<{
    name: string
    path: string
    type: 'file' | 'directory'
    ext?: string
    children?: unknown
  }>

  'fs:readFile': (filePath: string) => string | null
  'fs:readFileCapped': (filePath: string) => CappedRead
  'fs:readFileBytes': (filePath: string) => Uint8Array | null
  'fs:writeFile': (filePath: string, content: string) => void
  'fs:exists': (filePath: string) => FsExistsResult
  'fs:createFile': (payload: { dirPath: string; name: string }) => string
  'fs:createDir': (payload: { dirPath: string; name: string }) => string
  'fs:rename': (payload: { oldPath: string; newPath: string }) => void
  'fs:duplicate': (payload: { filepath: string }) => string
  'fs:move': (payload: {
    sources: string[]
    targetDir: string
    options: FileTransferOptions | undefined
  }) => FileTransferResult
  'fs:copy': (payload: {
    sources: string[]
    targetDir: string
    options: FileTransferOptions | undefined
  }) => FileTransferResult
  'fs:stageDelete': (paths: string[]) => StagedDelete
  'fs:restoreStaged': (stageId: string) => string[]
  'fs:flushStaged': (stageId: string) => void
  'fs:reveal': (filepath: string) => void
  'search:start': (opts: SearchStartOptions) => string
  'search:cancel': (searchId: string) => void
  'fs:listAllFiles': (rootDir: string) => string[]
  'fs:recentFiles': (rootDir: string, limit?: number) => { path: string; modified: number }[]

  'terminal:spawn': (opts: {
    id: string
    shell?: string
    command?: string
    stdinData?: string
    cwd?: string
    env?: Record<string, string>
    agentId?: string
    agentBrand?: string
    headless?: boolean
  }) => string
  'terminal:listShells': () => TerminalShellInfo[]
  'terminal:interrupt': (payload: { id: string }) => void
  'terminal:kill': (payload: { id: string }) => void
  'git:status': () => GitStatusResult
  'git:getFileAtRef': (payload: { ref: string; filepath: string }) => string
  'git:getFileAtRefCapped': (payload: { ref: string; filepath: string }) => CappedRead
  'git:headSha': () => string | null
  'git:diffNames': (payload: { ref: string }) => string[]
  'git:stage': (payload: { filepath: string }) => void
  'git:stageOwnedFile': (payload: { filepath: string }) => boolean
  'git:unstage': (payload: { filepath: string }) => void
  'git:commit': (payload: { message: string }) => void
  'git:amendCommit': (payload: { message: string | undefined }) => void
  'git:push': () => void
  'git:pull': () => void
  'git:fetch': () => void
  'git:merge': (payload: { branch: string }) => void
  'git:rebase': (payload: { branch: string }) => void
  'git:log': (payload: {
    maxCount: number | undefined
  }) => { hash: string; fullHash: string; message: string; date: string; refs: string }[]

  'git:graphLog': (payload: { maxCount?: number; scope?: GraphScope }) => RawGraphCommit[]

  'git:remoteUrl': () => string | null
  'git:branches': () => GitBranchList
  'git:createBranch': (payload: { name: string; checkout?: boolean; folderPath?: string }) => void
  'git:checkoutBranch': (payload: { name: string }) => void
  'git:statusesForRoots': (
    roots: string[]
  ) => Record<string, { filepath: string; status: string }[]>

  'git:branchesForRoots': (
    roots: string[]
  ) => Record<string, { branch: string | null; dirty: boolean }>

  'git:panelStatus': () => {
    staged: Array<{ path: string; status: string }>
    unstaged: Array<{ path: string; status: string }>
    untracked: string[]
    unpushed: number
    hasUpstream: boolean
    ahead: number
    behind: number
  }
  'git:stagedDiff': () => string
  'git:diffPatch': (payload: {
    ref: string
    cwd: string | undefined
    exclude: string[] | undefined
  }) => DiffPatchResult
  'git:stash': () => void
  'git:stashPop': () => void
  'git:discardAll': () => void
  'git:discardFile': (payload: { filepath: string }) => void
  'worktree:create': (opts: {
    projectPath: string
    agentLabel: string
    terminalId: string
    branchName?: string
    folderPath?: string
  }) => {
    id: string
    branch: string
    path: string
    status: string
    agentLabel: string
    terminalId: string
    createdAt: string
  }
  'worktree:list': (
    folderPath?: string,
    keepPaths?: string[]
  ) => Array<{
    id: string
    branch: string
    path: string
    status: string
    agentLabel: string
    terminalId: string
    createdAt: string
  }> | null
  'worktree:merge': (payload: {
    branchName: string
    worktreePath: string | undefined
  }) => WorktreeMergeResult
  'worktree:discard': (payload: { wtPath: string; branchName: string }) => void
  'worktree:applyToIndex': (payload: {
    worktreeId: string
    folderPath: string | undefined
  }) => WorktreeApplyResult
  'worktree:changes': (payload: { worktreeId: string; folderPath: string | undefined }) => {
    files: WorktreeFileChange[]
    /** True when the worktree no longer exists in git so the renderer can prune it. */
    missing?: boolean
    /** The branch the worktree is on now; empty when detached. */
    branch?: string
  }
  'worktree:churn': (payload: {
    worktreeId: string
    folderPath: string | undefined
  }) => WorktreeChurn
  'worktree:discardChanges': (payload: {
    worktreeId: string
    folderPath: string | undefined
  }) => void
  'worktree:getDiff': (payload: { branchName: string; worktreePath: string | undefined }) => {
    files: string[]
  }
  'task:bindWorktree': (input: TaskWorktreeBindInput) => TaskWorktreeBinding

  'task:unbindWorktree': (taskId: string) => void
  'task:listBindings': () => TaskWorktreeBinding[]
  'task:claimPinnedCard': (input: TaskClaimPinnedInput) => TaskWorktreeBinding | null
  'task:releaseChatAssignment': (input: TaskReleaseChatAssignmentInput) => boolean

  'store:get': (payload: { key: string }) => unknown
  'store:set': (payload: { key: string; value: unknown }) => void
  'settings:get': (key: keyof SettingsSchema) => unknown
  'settings:getAll': () => Record<string, unknown>
  'settings:set': (key: keyof SettingsSchema, value: SettingsSchema[keyof SettingsSchema]) => void
  'settings:reset': (key: keyof SettingsSchema) => void
  'settings:getOverrideKeys': () => string[]
  'settings:openFile': () => void
  'settings:getFilePath': () => string
  'settings:writeFile': (content: string) => void
  'secrets:status': () => SecretsStatus

  'secrets:set': (key: SecretSettingKey, value: string) => void
  'secrets:clear': (key: SecretSettingKey) => void
  'theme:noctaliaStatus': () => NoctaliaStatus
  'theme:noctaliaRetry': () => NoctaliaStatus
  'theme:noctaliaSetup': (version: NoctaliaVersion) => NoctaliaSetupResult
  'theme:matugenSetup': () => { message: string }
  'theme:systemAccent': () => string | null
  'storage:usage': () => StorageUsage
  'storage:chatDetail': (hash: string) => ChatDbDetail

  'storage:run': (action: StorageAction) => StorageActionResult

  'storage:compact': (hash: string) => StorageActionResult

  'project:getStartupProject': () => string | null
  'project:spaceIcon': (dir: string) => string | null
  'spaces:list': () => SpaceEntry[]
  'spaces:upsert': (input: SpaceUpsert) => SpaceEntry
  'spaces:setPinned': (id: string, pinned: boolean) => SpaceEntry

  'spaces:setFamiliarsOff': (id: string, off: boolean) => SpaceEntry

  'spaces:familiarsSkip': (id: string) => FamiliarsSkip | null

  'spaces:reorderPins': (ids: string[]) => SpaceEntry[]

  'spaces:rename': (id: string, name: string) => SpaceEntry
  'spaces:remove': (id: string) => void
  'spaces:reveal': (id: string) => void
  'hub:dispatch-status': (chatId: string) => DispatchStatusSnapshot | null

  'space:list': () => LiveSpace[]
  'space:open': (input: SpaceOpenInput) => SpaceOpenResult
  'space:show': (id: string) => SpaceLifecycleResult

  'space:takeRestoreFailures': () => SpaceRestoreFailure[]

  'space:hide': (id?: string) => SpaceLifecycleResult

  'space:suspend': (id: string) => SpaceLifecycleResult

  'space:close': (id: string) => SpaceLifecycleResult

  'project:gitState': (dir: string) => { isRepo: boolean | null }
  'project:initGit': (dir: string) => void
  'project:claimHolder': (projectPath: string) => ClaimHolder | null
  'project:create': (input: ProjectCreateInput) => ProjectCreateResult

  'workspace:get': () => Workspace | null
  'workspace:addFolder': (folderPath: string) => AddFolderResult

  'workspace:removeFolder': (folderId: string) => RemoveFolderResult

  'workspace:rename': (folderId: string, name: string) => { ok: boolean }
  'workspace:renameWorkspace': (name: string) => { ok: boolean }
  'workspace:setActiveRepo': (activeRepo: ActiveRepo) => void
  'workspace:setPmRoot': (folderId: string) => { ok: boolean }
  'workspace:saveAs': (filePath: string) => { ok: boolean }
  'squad:dev-start-job': (input: {
    familiar: string
    space: string
    cardId?: string
    message?: string
  }) => Job

  'squad:board': (spaceId: string) => SquadCardView[]

  'squad:assign': (input: { spaceId: string; cardIds: string[]; familiar: string }) => void
  'squad:answer-route': (input: { askId: string; familiar: string }) => void
  'squad:roster': () => SquadRosterEntry[]

  'squad:status': () => SquadFamiliarStatus[]

  'squad:asks': () => SquadAskView[]

  'squad:act-ask': (input: { id: string; action: 'do' | 'dismiss'; draft?: string }) => unknown
  'squad:act-asks': (input: { ids: string[]; action: 'do' | 'dismiss' }) => SquadAskBulkResult
  'squad:retry-job': (input: { jobId: string; hint: string }) => void
  'squad:stuck-to-todo': (input: { jobId: string }) => void
  'squad:job': (jobId: string) => Job | null

  'squad:stop-job': (input: { jobId: string }) => Job
  'squad:take-over': (input: { jobId: string }) => Job
  'squad:list-parked': (familiar?: string) => Job[]
  'squad:cancel-job': (input: { jobId: string }) => boolean
  'squad:clear-parked': (input?: { familiar?: string; reasons?: JobParkedBy[] }) => number
  'squad:summary': () => SquadSummary | null

  'squad:pause': (input: { familiar?: string; paused: boolean }) => void
  'squad:list': () => SquadList
  'squad:avatar-renders': (renders: { familiar: string; png: string }[]) => void
  'squad:set-on': (input: { familiar: string; on: boolean }) => SquadList

  'squad:set-trigger': (input: {
    familiar: string
    trigger: SquadEventTrigger
    held: boolean
  }) => SquadList

  'squad:set-look': (input: { familiar: string; avatar: SquadAvatar }) => SquadList
  'squad:set-agent': (input: { familiar: string; agent: string | null }) => SquadList
  'squad:set-effort': (input: { familiar: string; effort: ReasoningEffort | null }) => SquadList

  'squad:reset-built-in': (input: { familiar: string }) => SquadList

  'squad:remove': (input: { familiar: string }) => SquadList

  'squad:restore-built-ins': () => SquadList

  'squad:draft-familiar': (sentence: string) => FamiliarDraftCheck

  'squad:check-familiar': (file: string) => FamiliarDraftCheck

  'squad:add-familiar': (file: string) => SquadList

  'squad:domain-file': (familiar: string) => string
  'squad:about-you-file': () => string
  'squad:library-list': (filter: FamiliarLibraryListFilter) => FamiliarLibraryItem[]
  'squad:library-read': (id: string) => FamiliarLibraryReadResult | null
  'squad:library-pin': (input: FamiliarLibraryPinInput) => FamiliarLibraryItem
  'squad:library-promote': (input: FamiliarLibraryPromoteInput) => FamiliarLibraryItem
  'squad:library-remove': (input: FamiliarLibraryRemoveInput) => FamiliarLibraryRemoveResult
  'squad:jobs': (familiar: string) => Job[]
  'squad:route-message': (text: string) => SquadMessageRoute

  'squad:summarize-thread': (input: { name: string; transcript: string }) => string | null
  'squad:compact-thread': (input: {
    conversationId: string
    foldIds: string[]
    summary: Omit<CreateMessageInput, 'before'>
  }) => void
  'familiar:loginItem': () => FamiliarLoginItem

  'familiar:connectorStatus': () => FamiliarConnectorStatus

  'familiar:connectorPair': () => ConnectorPairCode

  'familiar:connectorUnpair': () => void
  'familiar:connectorTest': () => void
  'familiar:connectorRetry': () => void
  'delegator:ladderStatus': (ladder: TierLadder) => LadderStatus

  'delegator:suggestLadder': () => TierLadder

  'delegator:geminiModels': () => Array<{ id: string; label?: string }>
  'chat:titleFromModel': (input: { brand: string; text: string }) => string | null
  'mcpLibrary:list': () => McpLibraryResult

  'ollama:generate': (payload: {
    prompt: string
    model: string
    format: 'json' | undefined
    images?: string[]
  }) =>
    | { ok: true; result: string }
    | { ok: false; error: { type: string; message: string; model?: string } }

  'ollama:listModels': () =>
    | {
        ok: true
        result: Array<{ name: string; size: number; modified_at: string; quarantined?: boolean }>
      }
    | { ok: false; error: { type: string; message: string } }

  'ollama:modelCapabilities': (payload: { model: string }) => {
    tools: boolean
    thinking?: boolean
    thinkLevels?: boolean
    contextLength?: number
    layerCount?: number
  }
  'ollama:pull': (payload: { model: string; overrideToken?: string }) => OllamaPullResult

  'ollama:delete': (payload: { model: string }) => OllamaDeleteResult

  'ollama:detect': () => OllamaStatus
  'usage:get': (brand: AgentBrand) => ProviderUsageSnapshot | null

  'usage:getAll': () => ProviderUsageSnapshot[]

  'usage:refresh': (brand: AgentBrand) => ProviderUsageSnapshot

  'usage:activity': (brand: AgentBrand) => void
  'usage:probeSignIn': () => void
  'usage:background': (brands: AgentBrand[]) => void
  'ollama:installCommand': () => OllamaInstallCommand

  'ollama:openExternal': (url: string) => void

  // Model catalog: listing and previewing never start a download.
  'ollama:catalogList': (
    force?: boolean
  ) => { ok: true; result: CatalogList } | { ok: false; error: OllamaError }

  'ollama:catalogPullPreview': (payload: {
    model: string
  }) => { ok: true; result: PullPreview } | { ok: false; error: OllamaError }

  'ollama:ledgerTrust': (payload: {
    model: string
    trust: LedgerTrust
    digest?: string
  }) => { ok: true; result: LedgerEntry } | { ok: false; error: OllamaError }

  'ollama:evalCyclePlan': (
    payload: EvalChoices
  ) => { ok: true; result: EvalPlan } | { ok: false; error: OllamaError }

  'ollama:evalCycleStart': (
    payload: EvalChoices & { runId: string }
  ) => { ok: true; result: EvalResult } | { ok: false; error: OllamaError }

  'ollama:evalCycleActive': () =>
    | { ok: true; result: { runId: string; progress: EvalProgress | null } | null }
    | { ok: false; error: OllamaError }

  // Hardware-fit recommendation: advisory only, never writes settings.
  'ollama:hwfit': () => HwfitRecommendation

  'ollama:abRun': (payload: {
    runId: string
    cells: AbCellSpec[]
    tasks: AbTaskSpec[]
    blind?: boolean
  }) =>
    | { ok: true; result: AbRunRecord; saved: boolean }
    | { ok: false; error: { type: string; message: string } }

  'ollama:abActive': () =>
    | {
        ok: true
        result: {
          runId: string
          progress: { cellIndex: number; taskId: string; done: boolean } | null
        } | null
      }
    | { ok: false; error: { type: string; message: string } }

  'ollama:abList': () => AbRunSummary[]

  'ollama:abRead': (payload: { runId: string }) => AbRunRecord | null

  'ollama:abExport': (payload: {
    runId: string
    overwrite?: boolean
  }) =>
    { ok: true; result: { path: string } } | { ok: false; error: { type: string; message: string } }
  'httpAgentic:listModels': (
    brand: AgentBrand,
    arg1: { force: boolean } | undefined
  ) => CatalogListResult
  'httpAgentic:runPricing': (reqs: RunPricingRequest[]) => Record<string, RunPricing | null>

  'antigravity:listModels': (payload: boolean) => AntigravityModelList

  'antigravity:isInstalled': () => boolean
  'muse:listModels': (payload: boolean) => MuseModelList
  /** The folder `muse:trustFolder` would trust: a worktree chat's is its project's. */
  'muse:folderToTrust': (payload: { conversationId: string }) => MuseTrustReply
  /** Main works out the chat's folder itself. `shownFolder` is only compared, so nothing else is trusted. */
  'muse:trustFolder': (payload: { conversationId: string; shownFolder: string }) => MuseTrustReply
  'muse:untrustFolder': (payload: { folder: string }) => MuseTrustReply
  'kiro:listModels': (payload: boolean) => KiroCatalogResult

  'kleronMcp:issueSession': (opts: {
    conversationId: string
    brand: AgentBrand
    agentLabel?: string
    transport?: 'one-shot' | 'stream-session'
    terminalId?: string
    wantsConfigFile?: boolean
  }) => {
    url: string
    port: number
    sessionToken: string
    bearerToken: string
    headerAuthUrl: string
    configFilePath?: string
  }
  'kleronMcp:bindTerminal': (sessionToken: string, terminalId: string) => void
  'kleronMcp:revokeByConversation': (conversationId: string) => void
  'kleronMcp:status': () => {
    running: boolean
    port?: number
    sessions: { conversationId: string; brand: string; bound: boolean }[]
  }
  'kleronMcp:restart': () => void
  'decision:test': (transport?: DecisionTransportId) => DecisionTestOutcome

  'kanban:isInitialized': () => boolean
  'kanban:init': (options?: KanbanInitOptions) => KanbanBoard
  'kanban:getBoard': (root?: string) => KanbanBoardSnapshot | null

  'kanban:createCard': (input: KanbanCardCreate) => KanbanCard

  'kanban:updateCard': (taskId: string, patch: KanbanCardUpdate) => KanbanCard

  'kanban:moveCard': (taskId: string, status: string, order?: number) => KanbanCard

  'kanban:deleteCard': (taskId: string) => boolean
  'kanban:getCardPath': (taskId: string) => string | null
  /** The `checks.json` the board banner offers; null when there is nothing to offer. */
  'kanban:getChecksSuggestion': (opts?: { ignoreDismissed?: boolean }) => ChecksSuggestion | null
  'kanban:setUpChecks': () => KanbanBoardSnapshot | null
  /** Stop offering checks for the visible project. */
  'kanban:dismissChecksSuggestion': () => void
  /** Git tracking and exclude status for the visible project's board. */
  'kanban:getStorageStatus': () => KanbanLocalBoardStatus
  /** Opt-in migration: `git rm --cached` tracked board files + add exclude rule. */
  'kanban:migrateToLocal': (input: KanbanMigrateToLocalInput) => KanbanMigrateToLocalResult
  /** Stop offering the "Keep this board local?" migration banner for the visible project. */
  'kanban:dismissLocalBoardBanner': () => void
  /** A stuck Verify chat card's way out. */
  'checks:verify-stuck': (input: VerifyStuckInput) => void
  /** Run the checks now (the palette); resolves when the run settles. */
  'checks:run': (start: CheckRunStart) => CheckRunSummary
  /** The run chips' start state: the newest run per card and in `dir`. */
  'checks:latest': (pmRoot: string, dir: string | null) => CheckRunsSnapshot
  'checks:cancel': (pmRoot: string, runId: string, opts?: CheckCancelOptions) => boolean
  /** Moves the card of a cancelled or running verify run back to In Progress. */
  'checks:kick-back': (pmRoot: string, runId: string) => boolean
  /** In-flight and queued runs together with the saved history. */
  'checks:list': (pmRoot: string, opts?: CheckRunListOptions) => CheckRunSummary[]
  'checks:get': (pmRoot: string, runId: string) => CheckRunDetail | null
  /** Cancels the run first if it is still active or queued. */
  'checks:delete': (pmRoot: string, runId: string) => boolean
  /** Returns the output so far; later chunks are pushed to this window. */
  'checks:subscribe-log': (pmRoot: string, runId: string, checkName?: string) => CheckLogSnapshot
  'workstream:getSnapshot': () => WorkstreamSnapshot

  'workstream:create': (input: WorkstreamCreate) => Workstream

  'workstream:update': (tag: string, patch: WorkstreamUpdate) => Workstream

  'workstream:delete': (tag: string, options?: WorkstreamDeleteOptions) => boolean
  'workstream:retire': (tag: string, options?: WorkstreamRetireOptions) => WorkstreamRetireResult
  'workstream:setProjectConfig': (config: Partial<WorkstreamConfig> | null) => void
  // External trackers (pull-only Jira / GitHub / Linear / Link-only).
  'tracker:parseUrl': (url: string) => TrackerParsedUrl | null
  'tracker:search': (provider: TrackerProvider, query: string) => TrackerSearchResult
  'tracker:testConnection': (provider: TrackerProvider) => TrackerConnectionTestResult
  'tracker:bindWorkstream': (
    input: TrackerBindWorkstreamInput
  ) => TrackerBindWorkstreamResult<Workstream>
  'tracker:unbindWorkstream': (tag: string) => boolean
  'tracker:getSnapshot': (tag: string) => TicketSnapshotView | null
  'tracker:listSnapshots': () => TicketSnapshotView[]
  'tracker:refreshWorkstream': (tag: string, opts?: TrackerRefreshOptions) => TrackerRefreshResult
  'tracker:markDriftReviewed': (tag: string) => TicketSnapshotView | null
  'slashCommands:list': (projectPath?: string) => Array<{
    name: string
    description: string
    argumentHint?: string
    displayText?: string
    source: string
    brand?: string
  }>

  'chat:createConversation': (
    input: CreateConversationInput,
    scope?: ChatCreateTarget
  ) => Conversation

  'chat:getConversation': (id: string) => Conversation | null

  'chat:listConversations': (scope?: ChatScope) => Conversation[]

  'chat:listConversationSummaries': (scope?: ChatScope) => ConversationSummary[]

  'chat:updateConversation': (payload: {
    id: string
    input: UpdateConversationInput
  }) => void | null
  'chat:deleteConversation': (id: string) => void | null
  'chat:addMessage': (payload: {
    conversationId: string
    input: CreateMessageInput
  }) => PersistedChatMessage | null
  'chat:saveUnfinished': (payload: {
    conversationId: string
    input: CreateMessageInput
    fromPart: number
  }) => boolean | null
  'chat:updateMessage': (payload: {
    conversationId: string
    id: string
    content: string
    parts?: CreateMessageInput['parts']
  }) => boolean | null

  'chat:getMessages': (
    conversationId: string,
    options?: ChatMessagesPageOptions
  ) => PersistedChatMessage[] | ChatMessagesPage
  'chat:deleteMessage': (payload: { conversationId: string; messageId: string }) => void | null
  'chat:setRewindPoint': (payload: {
    conversationId: string
    messageId: string
    point: RewindPoint
  }) => void | null
  'chat:deleteMessages': (payload: {
    conversationId: string
    messageIds: string[]
    sessionIds?: Record<string, string>
    keep?: KeptAnswer
  }) => void | null
  'chat:showAnswer': (payload: {
    conversationId: string
    questionId: string
    version: number
    messageIds: string[]
    keep?: KeptAnswer
  }) => ShownAnswer | null
  'chat:searchMessages': (query: string, scope?: ChatScope) => ChatSearchResult[]

  'chat:pruneConversations': (maxCount: number, scope?: ChatScope) => number
  'chat:upsertAgentRun': (input: UpsertAgentRunInput) => void | null
  'chat:listAgentRuns': () => PersistedAgentRun[]

  'chat:deleteAgentRun': (conversationId: string, model: string) => void | null
  'chat:upsertSubagentRun': (input: UpsertSubagentRunInput) => void | null
  'chat:listSubagentRuns': (conversationId: string) => PersistedSubagentRun[]

  'chat:countSubagentRuns': () => Record<string, SubagentRunCounts>

  'chat:listGroups': (scope?: ChatScope) => ChatGroup[]
  'chat:createGroup': (input: CreateChatGroupInput, scope?: ChatScope) => ChatGroup
  'chat:updateGroup': (payload: {
    id: string
    input: UpdateChatGroupInput
    scope?: ChatScope
  }) => ChatGroup
  'chat:reorderGroups': (orderedIds: string[], scope?: ChatScope) => void
  'chat:deleteGroup': (id: string, scope?: ChatScope) => void
  'chat:setConversationGroup': (payload: {
    conversationId: string
    groupId: string | null
  }) => void | null
  /** Count one compaction on the chat; returns the new total, null when its space is gone. */
  'chat:recordCompaction': (conversationId: string) => number | null
  /** Build a structured mid-chat agent handoff prefix from persisted messages and parts. */
  'chat:buildHandoffContext': (req: BuildHandoffRequest) => BuildHandoffResult

  'claudeStream:start': (opts: {
    conversationId: string
    cwd: string
    model?: string
    effort?: string
    resumeSessionId?: string
    /** With `resumeSessionId`: fork that session rather than continue it (Claude, Kiro). */
    forkSession?: boolean
    rewind?: RewindTarget
    brand?: AgentBrand
    agentLabel?: string
    /** Whether the session was started in FAFO mode (live branch, no worktree). */
    fafo?: boolean
    /** Why it runs in `cwd`, for the session's log line. */
    placement?: ChatPlacementReason
    /** The folder the chat ran in before, when this start moves it. For the same line. */
    movedFrom?: string
    /**
     * The question being retried. Claude confirms that it is up, and a brand that reads the chat from
     * the database stops before this message.
     */
    retryOfMessageId?: string
  }) => string
  'claudeStream:sendUser': (
    conversationId: string,
    text: string,
    images?: AgentImageBlock[],
    messageId?: string
  ) => boolean
  'claudeStream:interrupt': (conversationId: string, opts?: { endCommands?: boolean }) => void
  'claudeStream:setPermissionMode': (
    conversationId: string,
    mode: 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'
  ) => boolean
  'claudeStream:setEffort': (conversationId: string, effort: ReasoningEffort | null) => boolean
  'claudeStream:respondToPermission': (
    conversationId: string,
    decision: PermissionDecision
  ) => {
    delivered: boolean
    needsResume: boolean
  }
  'claudeStream:end': (conversationId: string, reason: SessionStopReason) => void
  /** Do to the chat's delegates what a stop for `reason` does, and leave its session alone. */
  'claudeStream:settleDelegates': (conversationId: string, reason: SessionStopReason) => void
  'claudeStream:stopDelegates': (conversationId: string) => number
  'claudeStream:stopDelegate': (conversationId: string, jobId: string) => boolean
  'claudeStream:stopTask': (conversationId: string, taskId: string) => void
  'claudeStream:delegateTasks': (conversationId: string) => BackgroundTask[]
  'claudeStream:rerunDelegates': (conversationId: string, jobIds: string[]) => DelegateRerun[]
  'claudeStream:isAlive': (conversationId: string) => boolean
  'claudeStream:getAgent': (conversationId: string) => {
    brand: AgentBrand
    model?: string
    fafo?: boolean
  } | null
  'claudeStream:lostResume': (conversationId: string) => boolean
  'claudeStream:getActiveTurn': (conversationId: string) => ActiveTurnSnapshot | null
  /**
   * Compact a chat's live agent session now, with an optional focus for the summary. Sessions are
   * keyed by conversation, so it takes no project path.
   */
  'chat:compact': (payload: { conversationId: string; focus?: string }) => ChatCompactResult
  /**
   * Edit an HTTP/Ollama checkpoint's summary: stored, and swapped into the chat's live session
   * when it stands on it.
   */
  'chat:updateCompactionCheckpoint': (payload: {
    conversationId: string
    checkpointId: string
    summary: string
  }) => { ok: boolean; error?: string }
  'chat:distillToWiki': (input: ChatDistillInput) => ChatDistillDraft
  'speech:synthesize': (payload: {
    id: string
    provider: SpeechTtsProvider
    opts: { text: string; voice?: string; rate?: number }
  }) =>
    | { ok: true; result: { audio: Uint8Array; mime: 'audio/wav' } }
    | { ok: false; error: { type: string; message: string } }

  'speech:listVoices': (payload: {
    provider: SpeechTtsProvider
  }) =>
    | { ok: true; result: Array<{ id: string; label: string; lang: string }> }
    | { ok: false; error: { type: string; message: string } }

  'speech:transcribe': (payload: {
    id: string
    provider: SpeechSttProvider
    opts: TranscribeOptions
  }) =>
    { ok: true; result: { text: string } } | { ok: false; error: { type: string; message: string } }

  'speech:ensureWhisper': (payload: {
    opts: EnsureSttOptions
  }) => { ok: true } | { ok: false; error: { type: string; message: string } }

  'formatter:prettier-format': (payload: {
    source: string
    filePath: string
  }) =>
    | { ok: true; code: string }
    | { ok: false; error: string }
    | { fallback: true; config: Record<string, unknown> | null }

  'formatter:biome-format': (payload: {
    source: string
    languageId: string
    filePath: string | undefined
  }) => { ok: true; code: string } | { ok: false; error: string }

  'rust:format': (payload: {
    source: string
    filePath: string
  }) => { ok: true; code: string } | { ok: false; error: string }

  // The result's shape follows `payload.kind`; lspRequest narrows it per call.
  'lsp:request': (payload: LspRequestEnvelope) => LspResult<LspRequestResult<LspRequestKind>>
  'lsp:status': () => LspServerStatus[]
  'lsp:languages': () => string[]
  'lsp:registry': () => LspRegistrySnapshot
  'lsp:addUserServer': (
    input: LspUserServerInput,
    at?: { scope?: LspUserServerScope; index?: number }
  ) => LspAddServerResult
  'lsp:updateUserServer': (
    scope: LspUserServerScope,
    id: string,
    input: LspUserServerInput
  ) => LspAddServerResult
  'lsp:removeUserServer': (scope: LspUserServerScope, id: string) => LspRemoveServerResult
  'preview:detectSupport': (projectRoot: string) => ProjectSupport

  'preview:create': (opts: CreatePreviewSessionOptions) => PreviewSession

  'preview:start': (sessionId: string) => PreviewSession

  'preview:stop': (sessionId: string) => void
  'preview:wake': (sessionId: string) => PreviewSession

  'preview:restart': (sessionId: string) => PreviewSession

  'preview:list': () => Array<PreviewSession>

  'preview:sendCommand': (payload: {
    sessionId: string
    method: string
    params: object | undefined
  }) => unknown
  'preview:go-back': (sessionId: string) => void
  'preview:go-forward': (sessionId: string) => void
  'preview:capturePage': (sessionId: string) => string | null
  'preview:tab:create': (payload: {
    sessionId: string
    opts?: CreateBrowserTabOptions
  }) => BrowserTab
  'preview:tab:switch': (payload: { sessionId: string; tabId: string }) => BrowserTab
  'preview:tab:close': (payload: { sessionId: string; tabId: string }) => void
  'preview:tab:reorder': (payload: {
    sessionId: string
    tabId: string
    toIndex: number
  }) => BrowserTab[]
  'preview:setViewport': (payload: {
    sessionId: string
    viewport: ViewportSpec | null
    fitScale?: number
  }) => ViewportSpec | null
  'preview:revokeAgentControl': (conversationId: string) => void
  'preview-config:get': (projectPath?: string) => ResolvedPreviewConfig

  'preview-config:setConfigs': (configs: PreviewBuildConfig[], projectPath?: string) => void
  'preview-config:setActive': (id: string, projectPath?: string) => void
  'widgets:discover': () => WidgetDiscoveryResult[]
  'widgets:reload': () => WidgetDiscoveryResult[]
  'widgets:openExternal': (url: string) => void
  'widgets:openFolder': (id?: string) => void
  // `hash`: a project widget's folder hash the trust prompt showed.
  'widgets:approve': (id: string, permissions: string[], hash?: string) => WidgetDiscoveryResult[]
  'widgets:call': (req: WidgetCallRequest) => WidgetCallResult
  // What a new widget would write and ask for, then write it.
  'widgets:draft': (req: WidgetScaffoldRequest) => WidgetScaffoldDraft
  // `permissions`: the grants the consent step showed.
  'widgets:create': (req: WidgetScaffoldRequest, permissions: string[]) => WidgetScaffoldResult
  // Dev-mode-only live widget links (watched dist/ folder or Vite HMR).
  'widgets:linkDev': (req: WidgetDevLinkRequest) => WidgetDevLink
  'widgets:unlinkDev': (id: string) => boolean
  // One-click staged widget install (local folder, .zip, or git URL).
  'widgets:install': (req: WidgetInstallRequest) => WidgetInstallResult
  'widgets:pickZip': () => string | null
  // Companion backend lifecycle control and status query.
  'widgets:restartBackend': (widgetId: string) => WidgetBackendStatus
  'widgets:backendStatus': (widgetId: string) => WidgetBackendStatus
  // Companion MCP server lifecycle status query.
  'widgets:mcpStatus': (widgetId: string) => WidgetMcpStatus

  'wiki:list': () => WikiDoc[]
  'wiki:read': (name: string) => WikiDoc | null
  'wiki:create': (input: WikiDocCreate) => WikiDoc
  'wiki:update': (name: string, patch: WikiDocUpdate) => WikiDoc
  'wiki:search': (query: string) => WikiSearchResult[]

  'wiki:resolveLink': (target: string) => WikiResolveResult

  'wiki:getBacklinks': (target: string) => WikiBacklink[]

  'wiki:getIndex': () => WikiIndexEntry[]
  'prose:get-config': () => ProseState
  'prose:pin': (ref: ProseRef, label?: string) => ProseState
  'prose:unpin': (pinId: string) => ProseState
  'prose:set-pin-label': (pinId: string, label: string | null) => ProseState

  'prose:set-favorite': (ref: ProseRef, favorite: boolean) => ProseState

  'prose:set-order': (folder: ProseRef, names: string[]) => ProseState

  'prose:create-doc': (folder: ProseRef, input: string) => ProseEntryResult

  'prose:create-folder': (folder: ProseRef, name: string) => ProseEntryResult

  'prose:move': (
    from: ProseRef,
    toFolder: ProseRef,
    name: string,
    order?: string[]
  ) => ProseMoveResult

  'prose:trash': (ref: ProseRef) => ProseEntryResult
  'prose:touch-recent': (ref: ProseRef) => ProseState
  'prose:search': (query: string) => ProseSearchResult[] | null

  'prose:list-docs': (folder: ProseRef) => ProseDocListing

  'prose:save-image': (doc: ProseRef, source: ProseImageSource) => ProseImageResult

  'prose:promote-plan': (ref: ProseRef) => ProsePromotePlan

  'prose:promote': (ref: ProseRef, name: string) => ProsePromoteResult

  'prose:ai-start': (prompt: string) => ProseAiStart
  'prose:ai-await': (jobId: string) => ProseAiResult
  'prose:ai-cancel': (jobId: string) => boolean
  'artifacts:list': () => ArtifactMeta[]
  'artifacts:get': (id: string) => ArtifactMeta | null

  'artifacts:readVersion': (
    id: string,
    version?: ArtifactVersionRef
  ) => ArtifactVersionContent | null

  'artifacts:versionPath': (id: string, version?: ArtifactVersionRef) => string | null
  'artifacts:openView': (id: string, version?: ArtifactVersionRef) => PreviewSession

  'artifacts:closeView': (id: string) => void
  'artifacts:openExternal': (id: string, version?: ArtifactVersionRef) => ArtifactExportResult

  'artifacts:saveAs': (id: string, version?: ArtifactVersionRef) => ArtifactExportResult

  'artifacts:saveScreenshot': (id: string, dataUri: string) => ArtifactExportResult

  'artifacts:refine': (request: ArtifactRefineRequest) => ArtifactRefineRun

  'artifacts:refineCancel': (runId: string) => boolean
  'artifacts:refineActive': (artifactId: string) => ArtifactRefineRun | null

  'popout:create': (
    panelId: string,
    bounds?: Partial<{ x: number; y: number; width: number; height: number }>,
    params?: Record<string, unknown>
  ) => {
    panelId: string
  } | null
  'popout:close': (panelId: string) => void
  'popout:dockBack': (panelId: string) => void
  'popout:getParams': (panelId: string) => Record<string, unknown> | null
  'popout:list': () => string[]
  'popout:closeAll': () => void
  'popout:dispatch': (payload: PopoutDispatch) => void

  'themes:list': () => KleronThemeFile[]
  'themes:save': (req: ThemeSaveRequest) => ThemeSaveResult
  'themes:delete': (req: ThemeDeleteRequest) => ThemeDeleteResult
  'themes:import': () => ThemeImportResult
  'themes:export': (req: ThemeExportRequest) => ThemeExportResult
  'themes:open-css-in-editor': (req?: ThemeOpenCssRequest) => ThemeOpenCssResult

  'blueprint:list': () => BlueprintDefinition[]
  'blueprint:get': (id: string) => BlueprintDefinition | null
  'blueprint:saveFromSpace': (
    input: SaveSpaceAsBlueprintInput
  ) => { ok: true; blueprint: BlueprintDefinition } | { ok: false; error: string }
  'blueprint:delete': (id: string) => { ok: boolean; error?: string }

  'mission:list': () => MissionWithMilestones[]
  'mission:get': (id: string) => MissionWithMilestones | null
  'mission:getByConversation': (conversationId: string) => MissionWithMilestones | null
  'mission:create': (input: CreateMissionInput) => MissionWithMilestones
  'mission:setAutoResume': (missionId: string, autoResume: boolean) => MissionWithMilestones | null
  'mission:resume': (missionId: string) => MissionWithMilestones | null
  'mission:addMilestone': (input: AddMilestoneInput) => MissionMilestoneRecord
  'mission:updateMilestone': (
    id: string,
    patch: UpdateMilestoneInput
  ) => MissionMilestoneRecord | null
  'mission:settle': (input: MissionSettlementRequest) => MissionSettlementResult

  'hubVault:snapshot': () => HubVaultSnapshot
  'hubVault:readFile': (relPath: string) => HubVaultFileContent | null
  'hubVault:writeFile': (relPath: string, content: string) => HubVaultFileEntry
  'hubVault:importFiles': (sourcePaths?: string[]) => HubVaultFileEntry[]
  'hubVault:deleteFile': (relPath: string) => boolean
  'hubVault:readWiki': (name: string) => WikiDoc | null
  'hubVault:createWiki': (input: WikiDocCreate) => WikiDoc
  'hubVault:updateWiki': (name: string, patch: WikiDocUpdate) => WikiDoc
  'hubVault:deleteWiki': (name: string) => boolean
  'hubVault:readArtifact': (id: string, ref?: ArtifactVersionRef) => ArtifactVersionContent | null
  'hubVault:artifactVersionPath': (id: string, ref?: ArtifactVersionRef) => string | null
  'hubVault:deleteArtifact': (id: string) => boolean
  'hubVault:openFolder': (subdir?: HubVaultSubdir) => void
  'hubVault:openFile': (relPath: string) => void
  'hubVault:listSpaceSources': (spacePath: string) => HubSpaceSources
  'hubVault:spaceArtifactVersionPath': (
    spacePath: string,
    id: string,
    ref?: ArtifactVersionRef
  ) => string | null
}

export interface IpcSendMap {
  'terminal:input': (payload: { id: string; data: string }) => void
  'terminal:resize': (payload: { id: string; cols: number; rows: number }) => void
  'spaces:set-status': (reports: SpaceStatusReport[]) => void
  'project:open-confirmed': (payload: ProjectOpenConfirmedPayload) => void
  'hub:dispatch-reply': (reply: HubDispatchReply) => void
  'squad:deliver-reply': (reply: SquadDeliverReply) => void
  'squad:mirror-reply': (reply: SquadMirrorReply) => void
  'checks:unsubscribe-log': (runId: string) => void
  'app:close-ack': () => void
  'app:close-response': (proceed: boolean) => void
  'menu:set-spaces': (model: SpacesMenuModel) => void
  'notifications:notify': (req: NotifyRequest) => void
  'diag:report': (report: DiagReport) => void
  'ollama:pullAbort': (payload: { model: string }) => void
  'ollama:abAbort': (payload: { runId: string }) => void
  'ollama:evalCycleAbort': (payload: { runId: string }) => void
  'speech:synthesizeAbort': (payload: { id: string; provider: SpeechTtsProvider }) => void
  'speech:transcribeAbort': (payload: { id: string; provider: SpeechSttProvider }) => void
  'lsp:notify': (notification: LspNotification) => void
  'preview:setBounds': (payload: {
    sessionId: string
    bounds: { x: number; y: number; width: number; height: number }
  }) => void
  'preview:setVisible': (payload: { sessionId: string; visible: boolean }) => void
  'preview:setZoom': (payload: { sessionId: string; factor: number }) => void
  'preview:setViewportScale': (payload: { sessionId: string; scale: number }) => void
}

export interface IpcEventMap {
  'contextMenu:show': (params: EditContextMenuParams) => void
  'app:request-close': () => void
  'shortcut:close-tab': () => void
  'menu:execute': (action: string) => void
  'notifications:activate': (target: NotificationTarget) => void
  'notifications:toast': (toast: NotificationToast) => void
  'kleron:open-preview': (payload: { sessionId: string }) => void
  'kleron:open-doc': (payload: { path: string }) => void
  'kleron:open-card': (payload: { taskId: string }) => void
  'kleron:open-artifact': (payload: ArtifactOpenPayload) => void
  'kleron:open-project': (payload: ProjectOpenRequestPayload) => void
  'terminal:data': (payload: { id: string; data: string }) => void
  'terminal:exit': (payload: { id: string; exitCode: number }) => void
  'terminal:remote-control-url': (payload: { id: string; url: string }) => void
  'fs:changed': (payload: { dirs: string[]; root?: string } & Partial<SpaceTag>) => void
  'search:results': (event: SearchResultsEvent) => void
  'search:done': (event: SearchDoneEvent) => void
  'git:changed': (
    payload?: { refs: boolean; status: boolean; root?: string } & Partial<SpaceTag>
  ) => void
  'task:bindings-changed': (payload: TaskBindingsChangedPayload) => void
  'hub:dispatch': (request: HubDispatchRequest) => void
  'hub:dispatch-hub': (request: HubJobDispatchRequest) => void
  'mission:changed': () => void
  'hubVault:changed': () => void
  'mission:event': (event: MissionChildEvent) => void
  'mission:auto-resume': (event: MissionAutoResumeEvent) => void
  'spaces:changed': () => void
  'blueprints:changed': () => void
  'space:live-changed': (spaces: LiveSpace[]) => void
  'workspace:changed': () => void
  'squad:changed': () => void
  'squad:thread-line': (line: SquadJobLine) => void
  /** A chat-run card failed Verify: send the digest, or post the stuck choices. */
  'checks:verify-chat': (event: VerifyChatEvent) => void
  /** A run started, or one of its checks changed state (the run chips). */
  'checks:run-changed': (run: CheckRunSummary) => void
  'checks:run-deleted': (payload: CheckRunDeletedEvent) => void
  /** Only sent to windows subscribed to the run. */
  'checks:log-chunk': (payload: CheckLogChunk) => void
  'squad:deliver': (request: SquadDeliverRequest) => void
  'familiar:changed': (change: FamiliarChange) => void
  'settings:changed': (settings: Record<string, unknown>, overrideKeys: string[]) => void
  'settings:openFile': (filePath: string, content: string) => void
  'secrets:changed': (status: SecretsStatus) => void
  'theme:noctaliaChanged': (status: NoctaliaStatus) => void
  'theme:systemAccentChanged': (accent: string | null) => void
  'themes:changed': () => void
  'themes:css-updated': (payload: ThemeCssUpdatedEvent) => void
  /** One event, or a batch flushed together. */
  'parser:event': (data: StreamEvent | StreamEvent[]) => void
  'parser:cost': (data: AgentCostData) => void
  'parser:handoff': (data: HandoffData) => void
  'stream:idle-end': (payload: { conversationId: string; terminalId: string }) => void
  'chat:groups-changed': () => void
  'ollama:pullProgress': (payload: OllamaPullProgress) => void
  'ollama:evalCycleProgress': (payload: EvalProgress) => void
  'ollama:evalCycleDone': (payload: {
    runId: string
    result: EvalResult | null
    error?: string
  }) => void
  'ollama:abProgress': (payload: {
    runId: string
    cellIndex: number
    taskId: string
    done: boolean
  }) => void
  'ollama:abDone': (payload: {
    runId: string
    record: AbRunRecord | null
    saved: boolean
    error?: string
  }) => void
  'usage:update': (snapshot: ProviderUsageSnapshot) => void
  'kiro:catalogChanged': (result: KiroCatalogResult) => void
  'kleronMcp:interaction-cancelled': (payload: {
    conversationId: string
    requestId: string
  }) => void
  'speech:whisperInstallProgress': (payload: WhisperInstallProgress) => void
  'lsp:registryChanged': () => void
  'lsp:diagnostics': (payload: LspDiagnosticsPayload) => void
  'lsp:serverStatus': (status: LspServerStatus) => void
  'lsp:released': (payload: LspReleasedPayload) => void
  'preview:event': (event: { type: string; payload: unknown }) => void
  'preview:agent-control': (payload: {
    conversationId: string
    active: boolean
    tiers: string[]
  }) => void
  'preview-config:changed': (payload: { projectPath: string; config: ProjectPreviewConfig }) => void
  'kanban:changed': (tag?: SpaceTag) => void
  'workstreams:changed': (tag?: SpaceTag) => void
  // widgets: a live space's `.kleron/widgets/` changed, or a project widget was revoked
  'widgets:changed': () => void
  'model:changed': (event: ModelChangedEvent) => void
  // widgets: kleron_widget_reload saw a changed manifest, so re-register custom widgets
  'widgets:rediscover': () => void
  /** A watched dev-linked widget build folder changed on disk. */
  'widgets:devReload': (widgetId: string) => void
  /** A companion backend emitted a JSON-RPC notification. */
  'widgets:backendEvent': (payload: WidgetBackendEvent) => void
  /** A companion backend changed lifecycle state. */
  'widgets:backendStatus': (payload: WidgetBackendStatusEvent) => void
  /** A companion MCP server changed lifecycle state. */
  'widgets:mcpStatus': (payload: WidgetMcpStatusEvent) => void
  'wiki:changed': (tag?: SpaceTag) => void
  'prose:config-changed': (state: ProseState, tag?: SpaceTag) => void
  'artifacts:refine-state': (run: ArtifactRefineRun) => void
  'artifacts:blocked-request': (blocked: ArtifactBlockedRequest) => void
  'popout:closed': (panelId: string) => void
  'popout:dockBack': (panelId: string, params?: Record<string, unknown>) => void
  'popout:dispatch': (payload: PopoutDispatch) => void
}

/** The user's own directories, for expanding home-relative paths. */
export interface UserDirs {
  home: string
  appData: string
  localAppData: string
}

export type GlassBackingSupport = 'vibrancy' | 'acrylic' | 'compositor' | 'unsupported'

export interface WindowGlassBackingState {
  seeThrough: boolean
  support: GlassBackingSupport
}

export interface IpcSendSyncMap {
  'platform:windowsBuild': () => number
  'diagnostics:enabled': () => boolean
  'window:glassBacking': () => WindowGlassBackingState
  'diag:reportSync': (report: DiagReport) => boolean
  'store:setSync': (payload: { key: string; value: unknown }) => { ok: boolean; error?: string }
  'preview:setVisibleSync': (payload: { sessionId: string; visible: boolean }) => boolean
}

export type IpcInvokeChannel = keyof IpcInvokeMap
export type IpcSendChannel = keyof IpcSendMap
export type IpcEventChannel = keyof IpcEventMap
export type IpcSendSyncChannel = keyof IpcSendSyncMap

type ArgsOf<F> = F extends (...args: infer A) => unknown ? A : never
type ResultOf<F> = F extends (...args: never[]) => infer R ? R : never

export type IpcInvokeArgs<C extends IpcInvokeChannel> = ArgsOf<IpcInvokeMap[C]>
export type IpcInvokeResult<C extends IpcInvokeChannel> = ResultOf<IpcInvokeMap[C]>
export type IpcSendArgs<C extends IpcSendChannel> = ArgsOf<IpcSendMap[C]>
export type IpcEventArgs<C extends IpcEventChannel> = ArgsOf<IpcEventMap[C]>
export type IpcSendSyncArgs<C extends IpcSendSyncChannel> = ArgsOf<IpcSendSyncMap[C]>
export type IpcSendSyncResult<C extends IpcSendSyncChannel> = ResultOf<IpcSendSyncMap[C]>

/* eslint-disable @typescript-eslint/no-explicit-any -- structural stand-ins for Electron's own any-typed signatures */
/** The slice of Electron's `ipcRenderer` the client needs. */
export interface IpcRendererLike {
  invoke(channel: string, ...args: any[]): Promise<any>
  send(channel: string, ...args: any[]): void
  sendSync(channel: string, ...args: any[]): any
  on(channel: string, listener: (event: any, ...args: any[]) => void): unknown
  removeListener(channel: string, listener: (...args: any[]) => void): unknown
}

/** The slice of Electron's `ipcMain` the host needs. */
export interface IpcMainLike<InvokeEvent, MessageEvent> {
  handle(channel: string, listener: (event: InvokeEvent, ...args: any[]) => unknown): void
  on(channel: string, listener: (event: MessageEvent, ...args: any[]) => void): unknown
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function createIpcClient(ipc: IpcRendererLike): {
  invokeIpc<C extends IpcInvokeChannel>(
    channel: C,
    ...args: IpcInvokeArgs<C>
  ): Promise<IpcInvokeResult<C>>
  sendIpc<C extends IpcSendChannel>(channel: C, ...args: IpcSendArgs<C>): void
  sendSyncIpc<C extends IpcSendSyncChannel>(
    channel: C,
    ...args: IpcSendSyncArgs<C>
  ): IpcSendSyncResult<C>
  onIpc<C extends IpcEventChannel>(
    channel: C,
    callback: (...args: IpcEventArgs<C>) => void
  ): () => void
} {
  return {
    invokeIpc: (channel, ...args) => ipc.invoke(channel, ...args),
    sendIpc: (channel, ...args) => ipc.send(channel, ...args),
    sendSyncIpc: (channel, ...args) => ipc.sendSync(channel, ...args),
    onIpc: (channel, callback) => {
      const handler = (_event: unknown, ...args: unknown[]): void =>
        (callback as (...a: unknown[]) => void)(...args)
      ipc.on(channel, handler)
      return () => {
        ipc.removeListener(channel, handler)
      }
    }
  }
}

/**
 * Typed main-side wrappers over an `ipcMain`. The handler types are wrapped in
 * `NoInfer` so the channel alone picks the contract entry, and a handler's
 * object literals are checked against it (`ok: true` stays a literal).
 */
export function createIpcHost<InvokeEvent, MessageEvent>(
  ipc: IpcMainLike<InvokeEvent, MessageEvent>
): {
  handleIpc<C extends IpcInvokeChannel>(
    channel: C,
    handler: NoInfer<
      (
        event: InvokeEvent,
        ...args: IpcInvokeArgs<C>
      ) => IpcInvokeResult<C> | Promise<IpcInvokeResult<C>>
    >
  ): void
  onIpc<C extends IpcSendChannel>(
    channel: C,
    listener: NoInfer<(event: MessageEvent, ...args: IpcSendArgs<C>) => void>
  ): void
  /** An `IpcSendSyncMap` channel: the handler's return becomes `event.returnValue`. */
  handleSyncIpc<C extends IpcSendSyncChannel>(
    channel: C,
    handler: NoInfer<(event: MessageEvent, ...args: IpcSendSyncArgs<C>) => IpcSendSyncResult<C>>
  ): void
} {
  return {
    handleIpc: (channel, handler) =>
      ipc.handle(channel, handler as (event: InvokeEvent, ...args: unknown[]) => unknown),
    onIpc: (channel, listener) => {
      ipc.on(channel, listener as (event: MessageEvent, ...args: unknown[]) => void)
    },
    handleSyncIpc: (channel, handler) => {
      ipc.on(channel, (event, ...args) => {
        ;(event as { returnValue: unknown }).returnValue = (
          handler as (event: MessageEvent, ...args: unknown[]) => unknown
        )(event, ...args)
      })
    }
  }
}

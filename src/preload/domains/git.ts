import { invokeIpc, onIpc } from '../ipc'
import type { GraphScope } from '@shared/gitGraph'
import type {
  TaskBindingsChangedPayload,
  TaskClaimPinnedInput,
  TaskReleaseChatAssignmentInput,
  TaskWorktreeBindInput
} from '@shared/kanban'
import type { SpaceTag } from '@shared/spaces'

export const gitApi = {
  // Git watcher push: the payload flags what changed, `refs` (commit graph / ref pointers) and/or
  // `status` (working tree / index). `root` is the owning workspace root the change belongs to.
  onGitChanged: (
    callback: (
      payload: { refs: boolean; status: boolean; root?: string } & Partial<SpaceTag>
    ) => void
  ): (() => void) =>
    onIpc('git:changed', (payload) => callback(payload ?? { refs: true, status: true })),

  gitStatus: () => invokeIpc('git:status'),
  gitGetFileAtRef: (ref: string, filepath: string) =>
    invokeIpc('git:getFileAtRef', { ref, filepath }),
  gitGetFileAtRefCapped: (ref: string, filepath: string) =>
    invokeIpc('git:getFileAtRefCapped', { ref, filepath }),
  gitHeadSha: () => invokeIpc('git:headSha'),
  gitDiffNames: (ref: string) => invokeIpc('git:diffNames', { ref }),
  gitStage: (filepath: string) => invokeIpc('git:stage', { filepath }),
  gitStageOwnedFile: (filepath: string) => invokeIpc('git:stageOwnedFile', { filepath }),
  gitUnstage: (filepath: string) => invokeIpc('git:unstage', { filepath }),
  gitCommit: (message: string) => invokeIpc('git:commit', { message }),
  gitAmendCommit: (message?: string) => invokeIpc('git:amendCommit', { message }),
  gitPush: () => invokeIpc('git:push'),
  gitPull: () => invokeIpc('git:pull'),
  gitFetch: () => invokeIpc('git:fetch'),
  gitMerge: (branch: string) => invokeIpc('git:merge', { branch }),
  gitRebase: (branch: string) => invokeIpc('git:rebase', { branch }),
  gitLog: (maxCount?: number) => invokeIpc('git:log', { maxCount }),
  gitGraphLog: (opts?: { maxCount?: number; scope?: GraphScope }) =>
    invokeIpc('git:graphLog', opts ?? {}),
  gitRemoteUrl: () => invokeIpc('git:remoteUrl'),
  gitBranches: () => invokeIpc('git:branches'),
  gitCreateBranch: (name: string, checkout?: boolean, folderPath?: string) =>
    invokeIpc('git:createBranch', { name, checkout, folderPath }),
  gitCheckoutBranch: (name: string) => invokeIpc('git:checkoutBranch', { name }),
  gitFileStatuses: () => invokeIpc('git:fileStatuses'),
  gitStatusesForRoots: (roots: string[]) => invokeIpc('git:statusesForRoots', roots),
  gitBranchesForRoots: (roots: string[]) => invokeIpc('git:branchesForRoots', roots),
  gitPanelStatus: () => invokeIpc('git:panelStatus'),
  gitStagedDiff: () => invokeIpc('git:stagedDiff'),
  gitDiffPatch: (ref: string, cwd?: string, exclude?: string[]) =>
    invokeIpc('git:diffPatch', { ref, cwd, exclude }),
  gitStash: () => invokeIpc('git:stash'),
  gitStashPop: () => invokeIpc('git:stashPop'),
  gitDiscardAll: () => invokeIpc('git:discardAll'),
  gitDiscardFile: (filepath: string) => invokeIpc('git:discardFile', { filepath }),

  worktreeCreate: (opts: {
    projectPath: string
    agentLabel: string
    terminalId: string
    branchName?: string
    folderPath?: string
  }) => invokeIpc('worktree:create', opts),
  worktreeList: (folderPath?: string, keepPaths?: string[]) =>
    invokeIpc('worktree:list', folderPath, keepPaths),
  worktreeMerge: (branchName: string, worktreePath?: string) =>
    invokeIpc('worktree:merge', { branchName, worktreePath }),
  worktreeDiscard: (wtPath: string, branchName: string) =>
    invokeIpc('worktree:discard', { wtPath, branchName }),
  worktreeApplyToIndex: (worktreeId: string, folderPath?: string) =>
    invokeIpc('worktree:applyToIndex', {
      worktreeId,
      folderPath
    }),
  worktreeChanges: (worktreeId: string, folderPath?: string) =>
    invokeIpc('worktree:changes', { worktreeId, folderPath }),
  worktreeChurn: (worktreeId: string, folderPath?: string) =>
    invokeIpc('worktree:churn', { worktreeId, folderPath }),
  worktreeDiscardChanges: (worktreeId: string, folderPath?: string) =>
    invokeIpc('worktree:discardChanges', { worktreeId, folderPath }),
  worktreeGetDiff: (branchName: string, worktreePath?: string) =>
    invokeIpc('worktree:getDiff', { branchName, worktreePath }),

  taskBindWorktree: (input: TaskWorktreeBindInput) => invokeIpc('task:bindWorktree', input),
  taskUnbindWorktree: (taskId: string) => invokeIpc('task:unbindWorktree', taskId),
  taskListBindings: () => invokeIpc('task:listBindings'),
  taskClaimPinnedCard: (input: TaskClaimPinnedInput) => invokeIpc('task:claimPinnedCard', input),
  taskReleaseChatAssignment: (input: TaskReleaseChatAssignmentInput) =>
    invokeIpc('task:releaseChatAssignment', input),
  onTaskBindingsChanged: (callback: (payload: TaskBindingsChangedPayload) => void): (() => void) =>
    onIpc('task:bindings-changed', callback)
}

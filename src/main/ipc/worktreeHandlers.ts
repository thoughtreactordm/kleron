import path from 'path'
import * as WorktreeService from '../git/WorktreeService'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import {
  handleWorktreeMerged,
  handleWorktreeDiscarded,
  mergeCommitMessageFor
} from '../services/TaskWorktreeService'
import { getActiveRepoPath, getCurrentProjectPath } from '../services/projectState'
import { noteGitFailure } from '../git/repoHealth'
import { handleIpc } from './typedIpc'

export function registerWorktreeHandlers(): void {
  handleIpc(
    'worktree:create',
    async (
      _e,
      opts: {
        projectPath: string
        agentLabel: string
        terminalId: string
        branchName?: string
        folderPath?: string
      }
    ) => WorktreeService.createWorktree(opts)
  )

  // `null` when git can't read the repo (reported once through repo health,
  // like the git:status poll) rather than an IPC error on every project open.
  handleIpc('worktree:list', async (_e, folderPath?: string, keepPaths?: string[]) => {
    try {
      return await WorktreeService.listWorktrees(folderPath, keepPaths)
    } catch (err) {
      const repo = folderPath ?? getActiveRepoPath()
      if (!repo) throw err
      noteGitFailure(repo, err)
      return null
    }
  })

  handleIpc(
    'worktree:merge',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) => {
      // Stop any preview session running against this worktree BEFORE the
      // merge. The dev-server PTY and WebContentsView must be torn down
      // before the worktree directory might be removed post-merge.
      if (worktreePath) {
        await getPreviewSessionManager().stopByProjectRoot(worktreePath)
      }
      const { tip, ...result } = await WorktreeService.mergeWorktree(
        branchName,
        worktreePath,
        await mergeCommitMessageFor(getCurrentProjectPath(), branchName)
      )
      // Merge→done automation: only on a real merge (post the auto-commit
      // fallback path). The bound card moves to `done` + the binding is removed;
      // the kanban watcher reconciles the UI, so we push nothing optimistic.
      if (result.success && result.merged) {
        await handleWorktreeMerged(
          getCurrentProjectPath(),
          worktreePath ? path.basename(worktreePath) : branchName
        )
      }
      if (!result.success || !tip || !worktreePath) return result

      const kept = await WorktreeService.removeLandedWorktree(worktreePath, branchName, tip)
      if (kept) return { ...result, kept }
      // Unbind only; a merge has already unbound its card.
      handleWorktreeDiscarded(getCurrentProjectPath(), path.basename(worktreePath))
      return result
    }
  )

  handleIpc(
    'worktree:discard',
    async (_e, { wtPath, branchName }: { wtPath: string; branchName: string }) => {
      // Stop any preview session running against this worktree BEFORE
      // removing it. Without this, the dev-server PTY is orphaned and the
      // WebContentsView points at a deleted project root.
      await getPreviewSessionManager().stopByProjectRoot(wtPath)
      // Discard: unbind only (leave card status untouched) + toast. A no-op when
      // nothing is bound.
      handleWorktreeDiscarded(getCurrentProjectPath(), path.basename(wtPath))
      return WorktreeService.removeWorktree(wtPath, branchName)
    }
  )

  // Chat worktrees (WS24-11): Apply stages the changes in the checkout without
  // committing; Discard drops them. Previews stop only once the worktree is
  // actually going away, so a refused Apply leaves a running preview alone.
  const stopPreview = async (wt: WorktreeService.WorktreeInfo): Promise<void> => {
    await getPreviewSessionManager().stopByProjectRoot(wt.path)
  }

  handleIpc(
    'worktree:applyToIndex',
    async (_e, { worktreeId, folderPath }: { worktreeId: string; folderPath?: string }) => {
      const result = await WorktreeService.applyWorktreeToIndex(worktreeId, {
        folderPath,
        beforeRemove: stopPreview
      })
      if (result.ok && !result.kept) {
        handleWorktreeDiscarded(
          getCurrentProjectPath(),
          worktreeId,
          'The worktree was applied as staged changes — its linked card was left unchanged.'
        )
      }
      return result
    }
  )

  handleIpc(
    'worktree:discardChanges',
    async (_e, { worktreeId, folderPath }: { worktreeId: string; folderPath?: string }) =>
      WorktreeService.discardWorktreeChanges(worktreeId, {
        folderPath,
        beforeRemove: async (wt) => {
          await stopPreview(wt)
          handleWorktreeDiscarded(getCurrentProjectPath(), wt.id)
        }
      })
  )

  handleIpc(
    'worktree:changes',
    async (_e, { worktreeId, folderPath }: { worktreeId: string; folderPath?: string }) =>
      WorktreeService.getWorktreeChanges(worktreeId, folderPath)
  )

  handleIpc(
    'worktree:churn',
    async (_e, { worktreeId, folderPath }: { worktreeId: string; folderPath?: string }) =>
      WorktreeService.getWorktreeChurn(worktreeId, folderPath)
  )

  handleIpc(
    'worktree:getDiff',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) =>
      WorktreeService.getWorktreeDiff(branchName, worktreePath)
  )
}

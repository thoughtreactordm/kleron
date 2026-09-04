import { ipcMain } from 'electron'
import * as WorktreeService from '../git/WorktreeService'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { handleWorktreeMerged, handleWorktreeDiscarded } from '../services/TaskWorktreeService'

export function registerWorktreeHandlers(): void {
  ipcMain.handle(
    'worktree:create',
    async (_e, opts: { projectPath: string; agentLabel: string; terminalId: string }) =>
      WorktreeService.createWorktree(opts)
  )

  ipcMain.handle('worktree:list', async (_e, folderPath?: string) =>
    WorktreeService.listWorktrees(folderPath)
  )

  ipcMain.handle(
    'worktree:merge',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) => {
      // Stop any preview session running against this worktree BEFORE the
      // merge. The dev-server PTY and WebContentsView must be torn down
      // before the worktree directory might be removed post-merge.
      if (worktreePath) {
        await getPreviewSessionManager().stopByProjectRoot(worktreePath)
      }
      const result = await WorktreeService.mergeWorktree(branchName, worktreePath)
      // Merge→done automation: only on a real merge (post the auto-commit
      // fallback path). The bound card moves to `done` + the binding is removed;
      // the kanban watcher reconciles the UI, so we push nothing optimistic.
      if (result.success && result.merged) {
        handleWorktreeMerged(branchName)
      }
      return result
    }
  )

  ipcMain.handle(
    'worktree:discard',
    async (_e, { wtPath, branchName }: { wtPath: string; branchName: string }) => {
      // Stop any preview session running against this worktree BEFORE
      // removing it. Without this, the dev-server PTY is orphaned and the
      // WebContentsView points at a deleted project root.
      await getPreviewSessionManager().stopByProjectRoot(wtPath)
      // Discard: unbind only (leave card status untouched) + toast. A no-op when
      // nothing is bound — including the merge-then-clean-up path, where the
      // merge already unbound the card.
      handleWorktreeDiscarded(branchName)
      return WorktreeService.removeWorktree(wtPath, branchName)
    }
  )

  ipcMain.handle(
    'worktree:getDiff',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) =>
      WorktreeService.getWorktreeDiff(branchName, worktreePath)
  )
}

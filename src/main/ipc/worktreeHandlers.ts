import { ipcMain } from 'electron'
import * as WorktreeService from '../git/WorktreeService'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'

export function registerWorktreeHandlers(): void {
  ipcMain.handle(
    'worktree:create',
    async (_e, opts: { projectPath: string; agentLabel: string; terminalId: string }) =>
      WorktreeService.createWorktree(opts)
  )

  ipcMain.handle('worktree:list', async () => WorktreeService.listWorktrees())

  ipcMain.handle(
    'worktree:merge',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) => {
      // Stop any preview session running against this worktree BEFORE the
      // merge. The dev-server PTY and WebContentsView must be torn down
      // before the worktree directory might be removed post-merge.
      if (worktreePath) {
        await getPreviewSessionManager().stopByProjectRoot(worktreePath)
      }
      return WorktreeService.mergeWorktree(branchName, worktreePath)
    }
  )

  ipcMain.handle(
    'worktree:discard',
    async (_e, { wtPath, branchName }: { wtPath: string; branchName: string }) => {
      // Stop any preview session running against this worktree BEFORE
      // removing it. Without this, the dev-server PTY is orphaned and the
      // WebContentsView points at a deleted project root.
      await getPreviewSessionManager().stopByProjectRoot(wtPath)
      return WorktreeService.removeWorktree(wtPath, branchName)
    }
  )

  ipcMain.handle(
    'worktree:getDiff',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) =>
      WorktreeService.getWorktreeDiff(branchName, worktreePath)
  )
}

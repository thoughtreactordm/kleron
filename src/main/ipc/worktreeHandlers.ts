import { ipcMain } from 'electron'
import * as WorktreeService from '../git/WorktreeService'

export function registerWorktreeHandlers(): void {
  ipcMain.handle(
    'worktree:create',
    async (_e, opts: { projectPath: string; agentLabel: string; terminalId: string }) =>
      WorktreeService.createWorktree(opts)
  )

  ipcMain.handle('worktree:list', async () => WorktreeService.listWorktrees())

  ipcMain.handle(
    'worktree:merge',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) =>
      WorktreeService.mergeWorktree(branchName, worktreePath)
  )

  ipcMain.handle(
    'worktree:discard',
    async (_e, { wtPath, branchName }: { wtPath: string; branchName: string }) =>
      WorktreeService.removeWorktree(wtPath, branchName)
  )

  ipcMain.handle(
    'worktree:getDiff',
    async (_e, { branchName, worktreePath }: { branchName: string; worktreePath?: string }) =>
      WorktreeService.getWorktreeDiff(branchName, worktreePath)
  )
}

import { ipcMain } from 'electron'
import {
  bindTaskWorktree,
  unbindTaskWorktree,
  listTaskBindings
} from '../services/TaskWorktreeService'
import type { TaskWorktreeBindInput } from '../../shared/kanban'

/**
 * Task↔worktree binding IPC (D1) — thin pass-through to TaskWorktreeService.
 * Bindings live in the per-project `chat.db`, so a project must be open; unlike
 * chat (which has a welcome-scratch fallback) there is no meaningful binding
 * without a project + board.
 */
export function registerTaskBindingHandlers(getProjectPath: () => string | null): void {
  function requireProject(): string {
    const projectPath = getProjectPath()
    if (!projectPath) throw new Error('No project is open — cannot manage task bindings.')
    return projectPath
  }

  ipcMain.handle('task:bindWorktree', (_event, input: TaskWorktreeBindInput) =>
    bindTaskWorktree(requireProject(), input)
  )

  ipcMain.handle('task:unbindWorktree', (_event, taskId: string) => {
    unbindTaskWorktree(requireProject(), taskId)
  })

  ipcMain.handle('task:listBindings', () => listTaskBindings(requireProject()))
}

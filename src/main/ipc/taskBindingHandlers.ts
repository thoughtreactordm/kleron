import {
  bindTaskWorktree,
  unbindTaskWorktree,
  listTaskBindings
} from '../services/TaskWorktreeService'
import { invalidateBoundTaskCache } from '../kleron-tools/conversation'
import type { TaskWorktreeBindInput } from '../../shared/kanban'
import { handleIpc } from './typedIpc'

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

  handleIpc('task:bindWorktree', (_event, input: TaskWorktreeBindInput) => {
    const binding = bindTaskWorktree(requireProject(), input)
    invalidateBoundTaskCache(input.taskId)
    return binding
  })

  handleIpc('task:unbindWorktree', (_event, taskId: string) => {
    unbindTaskWorktree(requireProject(), taskId)
    invalidateBoundTaskCache(taskId)
  })

  // A read with no project has a well-defined answer (no bindings), like
  // `wiki:list` / `kanban:listCards`: boot calls it on /welcome. Writes throw.
  handleIpc('task:listBindings', () => {
    const projectPath = getProjectPath()
    return projectPath ? listTaskBindings(projectPath) : []
  })
}

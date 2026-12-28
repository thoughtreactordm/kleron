import {
  bindTaskWorktree,
  unbindTaskWorktree,
  listTaskBindings,
  claimPinnedCardForConversation,
  releaseChatAssignment
} from '../services/TaskWorktreeService'
import { SCRATCH_PROJECT_KEY, chatDbRouter, type ChatDbRouter } from '../services/chatDbRouting'
import { invalidateBoundTaskCache } from '../kleron-tools/conversation'
import type {
  TaskClaimPinnedInput,
  TaskReleaseChatAssignmentInput,
  TaskWorktreeBindInput
} from '../../shared/kanban'
import { handleIpc } from './typedIpc'

/**
 * Thin pass-through to TaskWorktreeService. Bindings live in the per-project `chat.db`, so a
 * project must be open; unlike chat, which has a welcome-scratch fallback, there is no binding
 * without a project and board.
 */
export function registerTaskBindingHandlers(
  getProjectPath: () => string | null,
  router: Pick<ChatDbRouter, 'projectFor' | 'spaceRootOf'> = chatDbRouter
): void {
  function requireProject(): string {
    const projectPath = getProjectPath()
    if (!projectPath) throw new Error('No project is open — cannot manage task bindings.')
    return projectPath
  }

  function spaceForConversation(conversationId: string): string | null {
    const projectKey = router.projectFor(conversationId)
    if (!projectKey || projectKey === SCRATCH_PROJECT_KEY) return null
    return router.spaceRootOf(conversationId) ?? null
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

  handleIpc('task:claimPinnedCard', async (_event, input: TaskClaimPinnedInput) => {
    const spaceRoot = spaceForConversation(input.conversationId)
    if (!spaceRoot) return null
    const binding = await claimPinnedCardForConversation(spaceRoot, input)
    if (binding) invalidateBoundTaskCache(binding.taskId, binding.conversationId)
    return binding
  })

  handleIpc('task:releaseChatAssignment', (_event, input: TaskReleaseChatAssignmentInput) => {
    const spaceRoot = spaceForConversation(input.conversationId)
    if (!spaceRoot) return false
    const released = releaseChatAssignment(spaceRoot, input.taskId, input.conversationId)
    if (released) invalidateBoundTaskCache(input.taskId, input.conversationId)
    return released
  })
}

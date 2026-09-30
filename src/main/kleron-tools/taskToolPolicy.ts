// taskToolPolicy.ts — whether a brand gets Kleron's kleron_task_* checklist
// tools. Electron-free (the tool handler files are not), so the rule is unit-tested
// against every adapter descriptor.

import type { AdapterCapabilities } from '../../shared/adapters/types'

/**
 * Only brands with no task list of their own: Claude's native Task tools and
 * Codex's `todo_list` stream items (mapped by its parser) already feed the same
 * checklist, and a second tool set would split it in two.
 */
export function exposesKleronTaskTools(
  caps: Pick<AdapterCapabilities, 'nativeInteractionTools' | 'taskSource'>
): boolean {
  return (
    !caps.nativeInteractionTools &&
    caps.taskSource !== 'todo-list' &&
    caps.taskSource !== 'native-task-tools'
  )
}

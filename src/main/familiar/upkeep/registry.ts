// familiar/upkeep/registry.ts — the built-in upkeep templates (WS31-20, WS31-21).
// The host builds them once with the seams they need. Electron-free.

import type { TaskWorktreeBinding } from '../../../shared/kanban'
import type { FamiliarBindings } from '../RunEngine'
import { dependenciesTemplate } from './templates/dependencies'
import { docDriftTemplate } from './templates/docDrift'
import { staleBranchesTemplate } from './templates/staleBranches'
import type { UpkeepTemplate } from './types'

export interface BuiltinTemplateDeps {
  bindings: Pick<FamiliarBindings, 'list'>
}

/**
 * Local `wt/*` branches a run or chat holds: a binding with a conversation and
 * a worktree, whose id is the branch with its first `/` as `-`.
 */
export function heldWorktreeBranches(bindings: TaskWorktreeBinding[]): Set<string> {
  return new Set(
    bindings
      .filter((b) => b.conversationId && b.worktreeId?.startsWith('wt-'))
      .map((b) => b.worktreeId!.replace(/^wt-/, 'wt/'))
  )
}

export function builtinUpkeepTemplates(deps: BuiltinTemplateDeps): UpkeepTemplate[] {
  return [
    staleBranchesTemplate({
      heldBranches: (root) => heldWorktreeBranches(deps.bindings.list(root))
    }),
    dependenciesTemplate(),
    docDriftTemplate()
  ]
}

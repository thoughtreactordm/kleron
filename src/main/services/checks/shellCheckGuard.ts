// shellCheckGuard.ts — app-wired call-time guard for configured shell checks (WS70-2, C7).
// Reads `kanban.blockShellChecks`, live card binding (never cached), and `.kleron/checks.json`
// from `pmRoot` on every shell command evaluation.

import { chatDbRouter } from '../chatDbRouting'
import { getPmRoot, pmRootOfLiveRoot } from '../projectState'
import { settingsService } from '../SettingsService'
import { getBindingForConversation } from '../TaskWorktreeService'
import { readChecks } from './checksFile'
import { evaluateShellCheckGuard } from './shellCheckMatcher'

export interface LiveShellCheckInput {
  command: string
  conversationId?: string
  /** Explicit PM root when the session is bound to one (e.g. Familiar runs or bound sessions). */
  projectRoot?: string | null
  /** Fallback directory used to look up the owning space's PM root when no explicit root is set. */
  cwd?: string
}

/** Resolve the PM root whose bindings and `.kleron/checks.json` govern this conversation. */
export function resolveShellCheckPmRoot(opts: {
  conversationId?: string
  projectRoot?: string | null
  cwd?: string
}): string | null {
  if (opts.projectRoot) return opts.projectRoot
  if (opts.conversationId) {
    if (chatDbRouter.isHubChat(opts.conversationId)) return null
    const spaceRoot = chatDbRouter.spaceRootOf(opts.conversationId)
    if (spaceRoot) return spaceRoot
  }
  if (opts.cwd) {
    const live = pmRootOfLiveRoot(opts.cwd)
    if (live) return live
  }
  return getPmRoot()
}

/**
 * Return a refusal message if `command` matches a configured check for the conversation's
 * currently bound card, or `null` to allow. Always checks live binding and setting state.
 */
export function checkBlockedShellCommand(opts: LiveShellCheckInput): string | null {
  const pmRoot = resolveShellCheckPmRoot(opts)
  return evaluateShellCheckGuard(
    { command: opts.command, conversationId: opts.conversationId, pmRoot },
    {
      isEnabled: () => {
        try {
          return settingsService.get('kanban.blockShellChecks') !== false
        } catch {
          // settings unreadable: fail open because shell check blocking is a cost guard, not security
          return false
        }
      },
      hasBoundCard: (root, conversationId) =>
        getBindingForConversation(root, conversationId) !== null,
      readChecks
    }
  )
}

// =============================================================================
// Chat DB routing — which chat.db a conversation's calls land in (WS35-9).
// =============================================================================
// Every live space keeps its chat.db open (spec-hub H2), so a conversation in a
// hidden space keeps writing to its own db while another space is on screen.
// Electron-free so vitest can drive it; `ipc/chatDbHandlers.ts` wires it to IPC.
// =============================================================================

import { hasLocalPath, sameLocalPath } from '@shared/platform'
import { getCurrentProjectPath, getLiveRoots, pmRootOfLiveRoot } from './projectState'
import type { ChatScope } from '../../shared/chatDb'

/**
 * The Hub's own chat db (spec-hub), also used when no project is visible.
 * Hashed by `dbPathForProject` into its own isolated `chat.db`, so Hub
 * conversations never collide with a real project, even if the user opens their
 * home directory as one. The key predates the Hub and stays as is so existing
 * threads are kept.
 */
export const SCRATCH_PROJECT_KEY = '<welcome-scratch>'

export interface ChatDbRouterDeps {
  /** The visible space's PM root, or null while none is visible. */
  visibleProject(): string | null
  /** Every root a live space owns in this window. */
  liveRoots(): string[]
  /** The PM root of the live space owning `root`, or null. */
  pmRootOf(root: string): string | null
}

export interface ChatDbRouter {
  /** The visible space's db, or the Hub's when none is visible. */
  visibleKey(): string
  /** The db a list or create call means: the Hub's, or the visible space's. */
  scopeKey(scope: ChatScope | undefined): string
  pin(projectKey: string, ids: Iterable<string>): void
  forget(conversationId: string): void
  /** The project key a conversation was last seen under, if any. */
  homeOf(conversationId: string): string | undefined
  projectFor(conversationId: string): string | null
  spaceRootOf(conversationId: string): string | undefined
  /** Whether a conversation lives in the Hub's db: a Hub-scope chat (spec-hub H30). */
  isHubChat(conversationId: string): boolean
}

export function createChatDbRouter(deps: ChatDbRouterDeps): ChatDbRouter {
  /**
   * The project key each conversation's row lives under, learned when it is
   * created or read. A conversation keeps writing to its own chat.db: picking
   * the db from the visible PM root at call time sent writes for a conversation
   * created elsewhere (the Hub, another space, an earlier PM root) into a db
   * without its row, where the FK check silently skipped them.
   */
  const homeOf = new Map<string, string>()

  function visibleKey(): string {
    return deps.visibleProject() ?? SCRATCH_PROJECT_KEY
  }

  return {
    visibleKey,

    scopeKey(scope: ChatScope | undefined): string {
      return scope === 'hub' ? SCRATCH_PROJECT_KEY : visibleKey()
    },

    pin(projectKey: string, ids: Iterable<string>): void {
      for (const id of ids) homeOf.set(id, projectKey)
    },

    forget(conversationId: string): void {
      homeOf.delete(conversationId)
    },

    homeOf(conversationId: string): string | undefined {
      return homeOf.get(conversationId)
    },

    /**
     * The db a per-conversation call should use, or null to drop it. Its own
     * db while any live space of this window still owns that project (visible
     * or hidden, or another folder of a workspace after a PM-root change), or
     * the Hub's. Otherwise its space was closed mid-flight, and the call must
     * not land in whatever is visible now.
     */
    projectFor(conversationId: string): string | null {
      const home = homeOf.get(conversationId)
      if (home === undefined) return visibleKey()
      if (home === SCRATCH_PROJECT_KEY) return home
      const visible = deps.visibleProject()
      if (visible && sameLocalPath(home, visible)) return home
      return hasLocalPath(deps.liveRoots(), home) ? home : null
    },

    /**
     * The PM root a chat session's Kleron tools pin to (WS35-9): its own
     * space's, found from where its conversation lives. Undefined for a Hub
     * chat, which follows the visible space. A conversation not seen yet pins
     * the visible space, the one its session was started from.
     */
    spaceRootOf(conversationId: string): string | undefined {
      const home = homeOf.get(conversationId)
      if (home === SCRATCH_PROJECT_KEY) return undefined
      if (home === undefined) return deps.visibleProject() ?? undefined
      return deps.pmRootOf(home) ?? home
    },

    /**
     * A conversation not seen yet lives where a create call would put it: the
     * visible space's db, or the Hub's while none is visible. Exactly the
     * conversations `spaceRootOf` leaves unpinned.
     */
    isHubChat(conversationId: string): boolean {
      return (homeOf.get(conversationId) ?? visibleKey()) === SCRATCH_PROJECT_KEY
    }
  }
}

/** The window's router, over the live spaces in projectState. */
export const chatDbRouter = createChatDbRouter({
  visibleProject: getCurrentProjectPath,
  liveRoots: getLiveRoots,
  pmRootOf: pmRootOfLiveRoot
})

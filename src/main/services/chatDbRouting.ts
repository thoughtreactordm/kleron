// Which chat.db a conversation's calls land in. Each live space keeps its chat.db open, so a
// conversation in a hidden space keeps writing to its own db. Electron-free so vitest can drive
// it.

import { hasLocalPath, sameLocalPath } from '@shared/platform'
import { getCurrentProjectPath, getLiveRoots, pmRootOfLiveRoot } from './projectState'
import type { ChatScope } from '../../shared/chatDb'

/**
 * The Hub's own chat db, also used when no project is visible. dbPathForProject hashes it into an
 * isolated chat.db, so Hub conversations never collide with a real project. The key predates the
 * Hub and is kept so existing threads are not lost.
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
  /** Whether a conversation lives in the Hub's db: a Hub-scope chat. */
  isHubChat(conversationId: string): boolean
}

export function createChatDbRouter(deps: ChatDbRouterDeps): ChatDbRouter {
  /**
   * The project key a conversation's row lives under, learned on create or read. Choosing the db
   * from the visible PM root at call time sent writes for conversations created elsewhere into a
   * db without their row, and the FK check silently skipped them.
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
     * The db for a per-conversation call, or null to drop it. Its own db while any live space of
     * this window owns the project (hidden, or another workspace folder), or the Hub's. Otherwise
     * its space closed mid-flight, and the call must not land in the visible one.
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
     * The PM root a chat's Kleron tools pin to: its own space's, found from where its conversation
     * lives. Undefined for a Hub chat, which follows the visible space. An unseen conversation
     * pins the visible space its session started from.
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

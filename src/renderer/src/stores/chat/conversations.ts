// Conversation create, load, rename, pin, delete and switch.

import type {
  ChatScope,
  ChatSpinOffSource,
  ConversationOrigin,
  ConversationSummary
} from '@shared/chatDb'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import { atHub } from '../../composables/hubState'
import { toRef } from 'vue'
import { shownSpaceId } from '../../composables/spaceScope'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { SpaceId } from '@shared/spaces'
import { useAppStore } from '@renderer/stores/app'
import { useUsageStore } from '@renderer/stores/usage'
import { emitAppEvent } from '@renderer/utils/appEvents'
import { clampTitle, DEFAULT_CHAT_TITLE, DRAFT_KEY } from './shared'
import type { ConversationsContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createConversations(c: ConversationsContext) {
  const {
    _currentConvId,
    _hubConvId,
    _spaceConvId,
    agentActivity,
    agentCommands,
    clearPermissions,
    closedSpaceConvIds,
    convSpace,
    convStates,
    conversationTasks,
    conversationsLoading,
    droppedConvIds,
    ensureConvState,
    handleDroppedWrite,
    hubConvIds,
    hubConversations,
    hydrateConversation,
    newConversationState,
    notifyScroll,
    permissionModes,
    persistLastConversationId,
    persistentStreamConvIds,
    rememberFocus,
    reportPersistFailure,
    resetViewState,
    resolveAgent,
    resolveDefaultCwd,
    runConvWrite,
    sessionEndStates,
    settingsStore,
    sidebarOpen,
    spaceEpochNow,
    spaceSlotsByChat,
    stickyComposerSelection,
    summaryOf,
    terminalOwner,
    unfocus
  } = c

  async function ensureConversation(firstMessageText: string): Promise<string> {
    if (_currentConvId.value) return _currentConvId.value

    const id = crypto.randomUUID()
    const title = clampTitle(firstMessageText) || DEFAULT_CHAT_TITLE
    const draft = convStates.get(DRAFT_KEY) ?? newConversationState()
    const agentIcon = resolveAgent(draft.agentId)?.icon ?? ''
    // Taken now: the create below is async, and Hub ↔ space can flip meanwhile.
    const scope: ChatScope = atHub.value ? 'hub' : 'space'
    // The space's own focus, so a switch during the create can't misfile it.
    const focus =
      scope === 'hub' ? _hubConvId : toRef(spaceSlotsByChat.for(shownSpaceId.value), 'focus')

    // Pin the working directory at creation: a composer override on the draft wins, else the live
    // default (active repo per chat.defaultCwd; none in the Hub). Persisted so a later Picker
    // switch never redirects this conversation.
    const pinnedCwd = draft.cwd ?? (scope === 'hub' ? null : resolveDefaultCwd())
    draft.cwd = pinnedCwd

    await window.api.chatCreateConversation(
      {
        id,
        title,
        agentIcon,
        composerSelection: {
          agentId: draft.agentId,
          effort: draft.effort,
          ...(draft.autoContinue !== null && { autoContinue: draft.autoContinue })
        },
        cwd: pinnedCwd
      },
      scope
    )
    if (scope === 'hub') hubConvIds.add(id)

    // Adopt the draft thread, including messages already sent, by re-keying its state, then start
    // a fresh draft. Memory is authoritative here (it may hold unsaved messages), so mark it
    // hydrated or a later hydrate would overwrite it with the DB.
    draft.hydrated = true
    convStates.set(id, draft)
    convStates.set(DRAFT_KEY, newConversationState())
    useContextCardsStore().moveTray(null, id)
    for (const [term, key] of terminalOwner) {
      if (key === DRAFT_KEY) terminalOwner.set(term, id)
    }
    // Carry the permission mode chosen on the draft (e.g. Plan) onto the real
    // conversation, otherwise it strands on DRAFT_KEY and the session launches
    // in 'default' — the toggle would visibly snap back on send.
    const draftMode = permissionModes.get(DRAFT_KEY)
    if (draftMode && draftMode !== 'default') permissionModes.set(id, draftMode)
    permissionModes.delete(DRAFT_KEY)
    focus.value = id

    if (scope === 'space') persistLastConversationId(id)
    await loadConversations()
    return id
  }

  /**
   * Mint a durable conversation without touching focus. Launchers ("+ New Chat
   * Panel", sidebar open-in-new, preset seed) use this so every panel is born
   * with a real id — there are no anonymous `chat-2` drafts.
   */
  async function createConversation(
    title?: string,
    opts: {
      /** Use this id instead of minting one (it was handed out before the row existed). */
      id?: string
      cwd?: string
      agentId?: string
      /** Explicit reasoning effort (`null` = provider default; `undefined` = inherit sticky). */
      effort?: ReasoningEffort | null
      /** Seed the brand-keyed resume slots, e.g. a session to fork (see `resumeSessionFor`). */
      sessionIds?: Record<string, string>
      /**
       * Create it in this live space, shown or not, instead of the shown one: a Hub dispatch. Pass
       * its `cwd` too, since the default is the shown space's.
       */
      spaceId?: SpaceId
      /** Create it in the Hub's db, with no pinned cwd: a Familiar's thread. */
      hub?: boolean
      origin?: ConversationOrigin
      /** Keep `title` as given: auto-titling leaves it alone. */
      fixedTitle?: boolean
      groupId?: string | null
      /** Parent conversation id for handoffs and spin-offs. */
      handoffFromId?: string | null
      spinOffSource?: ChatSpinOffSource | null
    } = {}
  ): Promise<string> {
    const id = opts.id ?? crypto.randomUUID()
    const sticky =
      opts.agentId === undefined || opts.effort === undefined ? stickyComposerSelection() : null
    const agentId = opts.agentId ?? sticky?.agentId ?? null
    const effort = opts.effort !== undefined ? opts.effort : (sticky?.effort ?? null)
    const resolvedTitle = clampTitle(title ?? '') || DEFAULT_CHAT_TITLE
    const agentIcon = resolveAgent(agentId)?.icon ?? ''
    const pinnedCwd = opts.hub ? (opts.cwd ?? null) : (opts.cwd ?? resolveDefaultCwd())
    const elsewhere =
      !opts.hub && opts.spaceId && opts.spaceId !== shownSpaceId.value ? opts.spaceId : null

    await window.api.chatCreateConversation(
      {
        id,
        title: resolvedTitle,
        agentIcon,
        composerSelection: { agentId, effort },
        cwd: pinnedCwd,
        ...(opts.sessionIds && { sessionIds: opts.sessionIds }),
        ...(opts.origin && { origin: opts.origin }),
        ...(opts.fixedTitle && { titleManuallySet: true }),
        ...(opts.groupId !== undefined && { groupId: opts.groupId }),
        ...(opts.handoffFromId !== undefined && { handoffFromId: opts.handoffFromId }),
        ...(opts.spinOffSource !== undefined && { spinOffSource: opts.spinOffSource })
      },
      opts.hub ? 'hub' : opts.spaceId ? { spaceId: opts.spaceId } : undefined
    )
    if (opts.hub) hubConvIds.add(id)
    // Freshly minted and empty — memory is authoritative, so a later hydrate
    // should no-op rather than re-fetch.
    const state = ensureConvState(id)
    state.hydrated = true
    state.cwd = pinnedCwd
    if (opts.agentId) state.agentId = opts.agentId
    if (opts.effort !== undefined) state.effort = opts.effort
    if (opts.sessionIds) state.chatSession.sessionIds = { ...opts.sessionIds }
    if (elsewhere) {
      // The list reload reads the shown space's db, so file it under its own
      // space by hand. That space's next open or show reloads its list.
      convSpace.set(id, elsewhere)
      const slot = spaceSlotsByChat.for(elsewhere)
      slot.conversations = [
        {
          id,
          title: resolvedTitle,
          pinned: false,
          agentIcon,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messageCount: 0,
          lastMessagePreview: null,
          titleManuallySet: !!opts.fixedTitle,
          origin: opts.origin ?? null
        },
        ...slot.conversations
      ]
    } else {
      await loadConversations()
    }
    return id
  }

  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value
  }

  function setSidebarOpen(open: boolean): void {
    sidebarOpen.value = open
  }

  /**
   * Threads open across a PM-root change keep their rows in the old root's chat.db, and main
   * routes their writes there. While open, their summaries stay in the list, since the tab title,
   * rename and pin look them up there. The next reload after they close drops them.
   */
  const carriedOverIds = new Set<string>()

  function withCarriedOver(
    fetched: ConversationSummary[],
    current: ConversationSummary[]
  ): ConversationSummary[] {
    if (carriedOverIds.size === 0) return fetched
    const fetchedIds = new Set(fetched.map((c) => c.id))
    for (const id of carriedOverIds) {
      if (fetchedIds.has(id) || !convStates.has(id)) carriedOverIds.delete(id)
    }
    return [...fetched, ...current.filter((c) => carriedOverIds.has(c.id))]
  }

  async function fetchSummaries(scope: ChatScope): Promise<ConversationSummary[]> {
    const fetched = await window.api.chatListConversationSummaries(scope)
    const maxConversations = settingsStore.get('chat.maxConversations') as number
    if (maxConversations > 0 && fetched.length > maxConversations) {
      const pruned = await window.api.chatPruneConversations(maxConversations, scope)
      if (pruned > 0) return window.api.chatListConversationSummaries(scope)
    }
    return fetched
  }

  /**
   * Reload both lists: the shown space's (only while a project is open, since
   * with none main's default db is the Hub's) and the Hub's. Main answers for
   * the visible space, so the list lands in the space shown when it was asked.
   */
  async function loadConversations(): Promise<void> {
    const spaceId = shownSpaceId.value
    const slot = spaceSlotsByChat.for(spaceId)
    const isInitialLoad = slot.conversations.length === 0 && hubConversations.value.length === 0
    if (isInitialLoad) conversationsLoading.value = true
    try {
      const [space, hub] = await Promise.all([
        useAppStore().currentProject ? fetchSummaries('space') : [],
        fetchSummaries('hub')
      ])
      slot.conversations = withCarriedOver(space, slot.conversations)
      if (spaceId) for (const c of space) convSpace.set(c.id, spaceId)
      hubConversations.value = hub
      for (const c of hub) hubConvIds.add(c.id)
      // Once the active DB returns summaries for these conversations, they are
      // writable again (e.g. a project was reopened or recovered).
      for (const c of space) {
        droppedConvIds.delete(c.id)
        closedSpaceConvIds.delete(c.id)
      }
      for (const c of hub) {
        droppedConvIds.delete(c.id)
        closedSpaceConvIds.delete(c.id)
      }
    } catch (err) {
      console.error('[chat-sidebar] failed to load conversations:', err)
      if (isInitialLoad) {
        slot.conversations = []
        hubConversations.value = []
      }
    } finally {
      if (isInitialLoad) conversationsLoading.value = false
    }
  }

  async function renameConversation(conversationId: string, title: string): Promise<void> {
    const conv = summaryOf(conversationId)
    if (!conv) return
    const oldTitle = conv.title
    const wasManuallSet = conv.titleManuallySet
    conv.title = title
    conv.titleManuallySet = true
    try {
      const res = await runConvWrite(conversationId, 'Renaming chat', () =>
        window.api.chatUpdateConversation(conversationId, {
          title,
          titleManuallySet: true
        })
      )
      if (res === null) {
        conv.title = oldTitle
        conv.titleManuallySet = wasManuallSet
      }
    } catch (err) {
      conv.title = oldTitle
      conv.titleManuallySet = wasManuallSet
      reportPersistFailure('rename chat')(err)
    }
  }

  async function togglePin(conversationId: string): Promise<void> {
    const conv = summaryOf(conversationId)
    if (!conv) return
    const newPinned = !conv.pinned
    conv.pinned = newPinned
    try {
      const res = await runConvWrite(conversationId, 'Pinning chat', () =>
        window.api.chatUpdateConversation(conversationId, { pinned: newPinned })
      )
      if (res === null) {
        conv.pinned = !newPinned
      }
    } catch (err) {
      conv.pinned = !newPinned
      reportPersistFailure('pin chat')(err)
    }
  }

  async function deleteConversation(conversationId: string): Promise<void> {
    const callEpoch = spaceEpochNow()
    const hadLocalConv = convStates.has(conversationId) || summaryOf(conversationId) !== undefined
    const state = convStates.get(conversationId)
    if (state) {
      if (state.activeTerminalId) {
        window.api.terminalKill({ id: state.activeTerminalId })
      }
    }
    // Even with no live session: its delegates can outlive one.
    window.api.claudeStreamEnd(conversationId, 'deleted')
    persistentStreamConvIds.delete(conversationId)
    for (const [term, key] of terminalOwner) {
      if (key === conversationId) terminalOwner.delete(term)
    }
    convStates.delete(conversationId)
    useContextCardsStore().dropTray(conversationId)
    sessionEndStates.delete(conversationId)
    agentActivity.delete(conversationId)
    agentCommands.delete(conversationId)
    conversationTasks.delete(conversationId)
    clearPermissions(conversationId)
    // Otherwise the deleted session's `sessionStartedAt` lingers in the usage
    // store and the HUD timer keeps ticking from it under a fresh chat.
    useUsageStore().clearForConversation(conversationId)

    // Deleting the chat zone's own conversation closes its panel, which can hand the zone role to
    // another group (see chatZoneTrace.ts). Record the delete before anything moves; the layout
    // store's listener runs synchronously here.
    emitAppEvent('chat:conversation-deleting', {
      convId: conversationId,
      wasFocused: conversationId === _currentConvId.value
    }).catch((err: unknown) =>
      console.warn('[chat:delete] chat-zone trace failed', err, { convId: conversationId })
    )

    if (conversationId === _currentConvId.value) resetViewState(null)
    if (conversationId === _spaceConvId.value) {
      persistLastConversationId(null)
    }
    unfocus(conversationId)
    hubConvIds.delete(conversationId)

    const deleted = await window.api.chatDeleteConversation(conversationId)
    if (deleted === null) {
      handleDroppedWrite(conversationId, 'Deleting chat', callEpoch, hadLocalConv)
    } else {
      await loadConversations()
    }

    // The layout store keeps the chat zone filled and closes the deleted chat's views.
    await emitAppEvent('chat:conversation-deleted', { convId: conversationId })
  }

  async function switchConversation(conversationId: string): Promise<void> {
    if (conversationId === _currentConvId.value) return

    // If the target already has live state (it was open / streaming in the
    // background) just refocus it — its messages and stream pointers are intact.
    await hydrateConversation(conversationId)

    _currentConvId.value = conversationId
    notifyScroll()
    rememberFocus(conversationId)
    // A focus flip during the await can let `evictStaleConversations` drop a thread only a popover
    // had loaded. Once focused it is safe from the sweep, so load it again if it went.
    if (!convStates.get(conversationId)?.hydrated) await hydrateConversation(conversationId)
  }

  function startNewChat(): void {
    // Focus a fresh draft. Background conversations keep their live state (and
    // any in-flight stream) in `convStates` — Fresh is pure focus change.
    resetViewState(null)
    _currentConvId.value = null
    rememberFocus(null)
  }

  /**
   * Rebinds a live Hub conversation that main migrated into `spaceId`'s SQLite DB:
   * drops Hub tracking, resets hydration so the persisted handoff separator loads cleanly,
   * binds it to `spaceId` with `projectPath` as its cwd, and focuses it.
   */
  async function adoptMovedHubConversation(
    conversationId: string,
    spaceId: SpaceId,
    projectPath: string
  ): Promise<void> {
    window.api.claudeStreamEnd(conversationId, 'fafo-change')
    persistentStreamConvIds.delete(conversationId)
    hubConvIds.delete(conversationId)
    convSpace.set(conversationId, spaceId)
    if (_hubConvId.value === conversationId) {
      _hubConvId.value = null
    }
    const existing = convStates.get(conversationId)
    if (existing) {
      existing.hydrated = false
      existing.cwd = projectPath
      existing.chatSession.claudeSessionId = undefined
      existing.chatSession.sessionIds = {}
      existing.streamingTurnTerminalId = null
      existing.activeTerminalId = null
    }
    await loadConversations()
    await switchConversation(conversationId)
  }

  return {
    ensureConversation,
    createConversation,
    toggleSidebar,
    setSidebarOpen,
    carriedOverIds,
    loadConversations,
    renameConversation,
    togglePin,
    deleteConversation,
    switchConversation,
    startNewChat,
    adoptMovedHubConversation
  }
}

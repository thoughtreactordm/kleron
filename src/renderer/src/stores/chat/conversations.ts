// Conversation create, load, rename, pin, delete and switch (WS47-6).

import type { ChatScope, ConversationOrigin, ConversationSummary } from '@shared/chatDb'
import { atHub } from '../../composables/hubState'
import { computed, toRef } from 'vue'
import { shownSpaceId } from '../../composables/spaceScope'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { SpaceId } from '@shared/spaces'
import { useAppStore } from '@renderer/stores/app'
import { useUsageStore } from '@renderer/stores/usage'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import { dockviewApi, useLayoutStore } from '../layout'
import { chatPanelId } from '@shared/panelId'
import { clampTitle, DEFAULT_CHAT_TITLE, DRAFT_KEY } from './shared'
import type { ConversationsContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createConversations(c: ConversationsContext) {
  const {
    _currentConvId,
    _hubConvId,
    _spaceConvId,
    agentActivity,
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

  // ── Conversation persistence ────────────────────────────────────────────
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

    // Pin the working directory at creation: a composer override on the draft
    // wins, else the live default (active repo per chat.defaultCwd; none in the
    // Hub). Persisted so a later Picker switch never redirects this
    // conversation (WS19-14).
    const pinnedCwd = draft.cwd ?? (scope === 'hub' ? null : resolveDefaultCwd())
    draft.cwd = pinnedCwd

    await window.api.chatCreateConversation(
      {
        id,
        title,
        agentIcon,
        composerSelection: { agentId: draft.agentId, effort: draft.effort },
        cwd: pinnedCwd
      },
      scope
    )
    if (scope === 'hub') hubConvIds.add(id)

    // Adopt the draft thread (any messages already sent) as this conversation's
    // state by re-keying it, then start a fresh draft for the next new chat.
    // Memory is authoritative here (it may hold not-yet-persisted messages), so
    // mark it hydrated to keep a later hydrate from clobbering it with the DB.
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
      /** Seed the brand-keyed resume slots, e.g. a session to fork (see `resumeSessionFor`). */
      sessionIds?: Record<string, string>
      /**
       * Create it in this live space, shown or not, instead of the shown one: a
       * Hub dispatch (spec-hub H35). Pass its `cwd` too, since the default is
       * the shown space's.
       */
      spaceId?: SpaceId
      /** Create it in the Hub's db, with no pinned cwd: a Familiar's thread (spec-familiar-squad R25). */
      hub?: boolean
      origin?: ConversationOrigin
      /** Keep `title` as given: auto-titling leaves it alone. */
      fixedTitle?: boolean
    } = {}
  ): Promise<string> {
    const id = opts.id ?? crypto.randomUUID()
    const sticky = stickyComposerSelection()
    const agentId = opts.agentId ?? sticky.agentId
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
        composerSelection: { agentId, effort: sticky.effort },
        cwd: pinnedCwd,
        ...(opts.sessionIds && { sessionIds: opts.sessionIds }),
        ...(opts.origin && { origin: opts.origin }),
        ...(opts.fixedTitle && { titleManuallySet: true })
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

  /**
   * Threads left open across a PM-root change. Their rows stay in the old root's
   * chat.db and main keeps routing their writes there, but while they are open
   * their summaries stay in the list: the tab title, header, rename, pin, the
   * per-message summary patch and PanelHost's re-add check all look them up
   * there. Once a thread is no longer held, the next reload drops it and it is
   * found under its own root again.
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

  /** Fetch one db's summaries, pruning it to `chat.maxConversations` first. */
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
    // Tear down any live stream/terminal session for this conversation.
    const state = convStates.get(conversationId)
    if (state) {
      if (state.streamingTurnTerminalId) {
        window.api.claudeStreamEnd(conversationId)
      }
      if (state.activeTerminalId) {
        window.api.terminalKill({ id: state.activeTerminalId })
      }
    }
    if (persistentStreamConvIds.has(conversationId)) {
      window.api.claudeStreamEnd(conversationId)
      persistentStreamConvIds.delete(conversationId)
    }
    for (const [term, key] of terminalOwner) {
      if (key === conversationId) terminalOwner.delete(term)
    }
    convStates.delete(conversationId)
    useContextCardsStore().dropTray(conversationId)
    sessionEndStates.delete(conversationId)
    agentActivity.delete(conversationId)
    conversationTasks.delete(conversationId)
    // Otherwise the deleted session's `sessionStartedAt` lingers in the usage
    // store and the HUD timer keeps ticking from it under a fresh chat.
    useUsageStore().clearForConversation(conversationId)

    // Deleting the chat zone's own conversation closes its panel, which is the
    // one layout event that can hand the zone role (history sidebar) to another
    // group — see chatZoneTrace.ts. Record the delete before anything moves.
    traceChatZone({
      event: 'deleteConversation',
      api: dockviewApi.value,
      zoneConv: useLayoutStore().chatZoneConvId,
      data: {
        conv: conversationId,
        wasFocused: conversationId === _currentConvId.value,
        panelGroup: dockviewApi.value?.getPanel(chatPanelId(conversationId))?.group.api.id ?? null
      }
    })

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

    // The chat zone must never empty: closing its only chat drops the group and
    // the zone role (history sidebar) lands on another one. Put the replacement
    // in first; that swap also removes the deleted chat's panel. An open chat is
    // never taken over, so with every other conversation open this is a new one.
    const layout = useLayoutStore()
    if (layout.chatZoneConvId === conversationId) {
      const next = layout.unmountedConversationId() ?? (await createConversation())
      await layout.replaceChatZoneConversation(next)
    }
    closeConversationView(conversationId)
  }

  /**
   * Close the mounted view for a conversation without stopping its stream —
   * used after delete. A popped-out window is closed too. Repair-on-restore
   * already prunes snapshots whose conversation no longer exists.
   */
  function closeConversationView(conversationId: string): void {
    const id = chatPanelId(conversationId)
    const layout = useLayoutStore()
    if (layout.isPoppedOut(id)) {
      window.api.popoutClose(id).catch((err: unknown) => {
        console.warn('[chat:delete] could not close the popped-out chat window', err, { id })
      })
      layout.handlePopoutClosed(id)
    }
    const panel = dockviewApi.value?.getPanel(id)
    panel?.api.close()
  }

  /** Set of conversation IDs that currently have active streams or persistent sessions. */
  const streamingConversationIds = computed(() => {
    const ids = new Set<string>()
    for (const [key, state] of convStates) {
      if (key === DRAFT_KEY) continue
      if (state.activeTerminalId !== null || state.streamingTurnTerminalId !== null) ids.add(key)
    }
    for (const convId of persistentStreamConvIds) {
      ids.add(convId)
    }
    return ids
  })

  async function switchConversation(conversationId: string): Promise<void> {
    if (conversationId === _currentConvId.value) return

    // If the target already has live state (it was open / streaming in the
    // background) just refocus it — its messages and stream pointers are intact.
    await hydrateConversation(conversationId)

    _currentConvId.value = conversationId
    notifyScroll()
    rememberFocus(conversationId)
    // A focus flip during the await (going to the Hub from a space) sweeps
    // `evictStaleConversations` before this target is anyone's focus, so a
    // thread only a popover had loaded can be dropped mid-switch. Now that it
    // is focused it's safe from the sweep: load it again if it went.
    if (!convStates.get(conversationId)?.hydrated) await hydrateConversation(conversationId)
  }

  function startNewChat(): void {
    // Focus a fresh draft. Background conversations keep their live state (and
    // any in-flight stream) in `convStates` — Fresh is pure focus change.
    resetViewState(null)
    _currentConvId.value = null
    rememberFocus(null)
  }

  return {
    ensureConversation,
    createConversation,
    toggleSidebar,
    carriedOverIds,
    withCarriedOver,
    fetchSummaries,
    loadConversations,
    renameConversation,
    togglePin,
    deleteConversation,
    closeConversationView,
    streamingConversationIds,
    switchConversation,
    startNewChat
  }
}

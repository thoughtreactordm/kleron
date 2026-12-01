// Store init and space lifecycle hooks (WS47-6).

import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { catalogBrands } from '@shared/httpAgentic'
import { useCatalogModels } from '@renderer/composables/useCatalogModels'
import { ANTIGRAVITY_AGENT_PREFIX } from '@renderer/composables/useAgentConfig'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useUsageStore } from '@renderer/stores/usage'
import { useAppStore } from '@renderer/stores/app'
import { watch } from 'vue'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { isExecutorSessionId } from '@shared/executors'
import { perfSpan } from '../../utils/perfMarks'
import { useProjectLifecycle } from '../../composables/useProjectLifecycle'
import { shownSpaceId } from '../../composables/spaceScope'
import { DRAFT_KEY } from './shared'
import type { ChatLifecycleContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createChatLifecycle(c: ChatLifecycleContext) {
  const {
    _spaceConvId,
    agentActivity,
    bumpSpaceEpoch,
    cancelIdleStreamingFlush,
    carriedOverIds,
    closedSpaceConvIds,
    completeAgentMessage,
    convSpace,
    convStates,
    conversationTasks,
    dropPermission,
    ensureConvState,
    ensureModelsForAgent,
    hubConvIds,
    hydrateConversation,
    loadConversations,
    loadSlashCommands,
    newConversationState,
    notifyScroll,
    pendingParts,
    persistentStreamConvIds,
    recordSessionEnd,
    sessionEndStates,
    spaceSlotsByChat,
    stickyComposerSelection,
    terminalOwner
  } = c

  // ── App-level initialization (called once from App.vue) ────────────────
  let _initialized = false

  /**
   * Run `fn` once the browser is idle after first paint (WS20-11). Used to keep
   * the deferred boot-hydrate off the startup critical path. Prefers
   * `requestIdleCallback` (with a hard deadline so it can't be starved
   * indefinitely) and falls back to a short timer where it's unavailable.
   */
  function scheduleIdle(fn: () => void): void {
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      }
    ).requestIdleCallback
    if (typeof ric === 'function') ric(fn, { timeout: 2000 })
    else setTimeout(fn, 200)
  }

  async function init(): Promise<void> {
    if (_initialized) return
    _initialized = true

    useOllamaModels().listInstalled()
    for (const brand of catalogBrands()) useCatalogModels(brand).listModels()
    // Antigravity discovery is lazy by default (avoiding a ~120MB LS spawn on startup),
    // but if the user's sticky composer selection is an Antigravity agent, load eagerly.
    const sticky = stickyComposerSelection()
    ensureModelsForAgent(sticky.agentId)
    // Otherwise only probe the install, so pickers can reserve the slot.
    if (!sticky.agentId?.startsWith(ANTIGRAVITY_AGENT_PREFIX)) {
      void useAntigravityModels().checkInstalled()
    }
    loadSlashCommands()

    // Populate conversation summaries up front so anything that derives from
    // them (e.g. the Agents panel's run titles) works even if the chat sidebar
    // has never mounted. Not awaited — init() should not block on it.
    loadConversations()

    // Clean up persistent stream state when a session ends via idle timeout.
    // Finalize the turn regardless of focus so a backgrounded stream can't leave
    // a stuck spinner.
    window.api.onStreamIdleEnd((payload) => {
      const { conversationId, terminalId } = payload
      if (closedSpaceConvIds.has(conversationId)) return
      const state = convStates.get(conversationId)
      if (state && state.streamingTurnTerminalId === terminalId) {
        completeAgentMessage(terminalId, true, 'idle-timeout')
      } else {
        persistentStreamConvIds.delete(conversationId)
        recordSessionEnd(conversationId, 'idle-timeout')
        // Backgrounded idle session (no active turn to finalize) — still stop
        // its lifetime timer so a refocus doesn't show a dead session ticking.
        useUsageStore().endSessionTimer(terminalId)
      }
    })

    // A blocking Kleron MCP interaction (kleron_ask_user etc.) timed out or
    // was cancelled main-side — drop the dead question card so it doesn't
    // linger awaiting an answer the agent will never receive.
    window.api.onKleronMcpInteractionCancelled(({ conversationId, requestId }) => {
      dropPermission(conversationId, requestId)
    })

    const appStore = useAppStore()
    watch(
      () => appStore.currentProject?.path,
      () => loadSlashCommands()
    )

    // A PM-root change re-scopes the chat db in main. Show the new root's
    // chats, keeping the threads open right now, which carry on saving to
    // their own root.
    useWorkspaceStore().onPmRootChange(() => {
      for (const convId of convStates.keys()) {
        if (convId === DRAFT_KEY || isExecutorSessionId(convId) || hubConvIds.has(convId)) continue
        carriedOverIds.add(convId)
      }
      void loadConversations()
    })

    // Only the space's focus is restored, and only with a project open. The Hub
    // chat always starts on a fresh blank slate; its threads are in its sidebar.
    if (appStore.currentProject) {
      const lastId = (await window.api.storeGet('chat.lastConversationId')) as string | null
      if (lastId) {
        try {
          const conv = await window.api.chatGetConversation(lastId)
          if (conv) {
            // WS20-11: focus the thread now so the panel paints its warm
            // skeleton (title + last-message preview from the already-loaded
            // summary), but defer the windowed history read to the next idle
            // tick. Keeps time-to-interactive shell independent of the last
            // conversation's size and stops the SQLite message read from
            // contending with boot IPC. (`chatGetConversation` above is a cheap
            // single-row read — kept so a deleted thread never paints a ghost.)
            _spaceConvId.value = lastId
            ensureConvState(lastId).hydrating = true
            notifyScroll()
            scheduleIdle(() => {
              // Focus may have moved before idle fired (fresh chat, another
              // thread opened) — only hydrate if this thread is still focused;
              // otherwise clear the skeleton flag and leave it for its own open.
              if (_spaceConvId.value !== lastId) {
                const s = convStates.get(lastId)
                if (s && !s.hydrated) s.hydrating = false
                return
              }
              const endBoot = perfSpan('chat:bootHydrate')
              void hydrateConversation(lastId).finally(endBoot)
            })
          }
        } catch {
          // Conversation may have been deleted — ignore
        }
      }
    }
  }

  // Register space lifecycle handling (WS35-11). A switch keeps every space's
  // threads: a hidden space's turns keep streaming into their own states.
  const lifecycle = useProjectLifecycle()
  // Repopulate summaries on every open and show so derived views (Agents panel
  // titles) are correct without depending on the chat sidebar mounting. Hub
  // chats stay in the Hub's db when a space opens (spec-hub, open question 2);
  // moving one into a space will be an explicit action.
  lifecycle.onSpaceOpen(() => loadConversations())
  lifecycle.onSpaceShow((next) => {
    if (next) void loadConversations()
  })
  lifecycle.onSpaceClose((spaceId) => {
    // A DB write that started before this close is an expected teardown drop.
    bumpSpaceEpoch()
    // The Hub chat and the other spaces outlive it: drop only its threads.
    const owned = (key: string): boolean => convSpace.get(key) === spaceId
    // A tab left showing one of its chats stays read-only until it reopens
    // (`loadConversations` clears the mark).
    for (const [key, sid] of convSpace) if (sid === spaceId) closedSpaceConvIds.add(key)
    for (const [key, state] of [...convStates]) {
      if (!owned(key)) continue
      // Main ended its agent sessions (WS35-15). A turn on a PTY is killed here.
      if (state.activeTerminalId) window.api.terminalKill({ id: state.activeTerminalId })
      convStates.delete(key)
    }
    for (const [term, key] of [...terminalOwner]) {
      if (!owned(key)) continue
      terminalOwner.delete(term)
      pendingParts.delete(term)
    }
    cancelIdleStreamingFlush()
    for (const key of [...persistentStreamConvIds]) {
      if (owned(key)) persistentStreamConvIds.delete(key)
    }
    for (const map of [sessionEndStates, agentActivity, conversationTasks]) {
      for (const key of [...map.keys()]) if (owned(key)) map.delete(key)
    }
    if (!convStates.has(DRAFT_KEY)) convStates.set(DRAFT_KEY, newConversationState())
    if (shownSpaceId.value === null) carriedOverIds.clear()
    spaceSlotsByChat.drop(spaceId)
  })

  return {
    _initialized,
    scheduleIdle,
    init,
    lifecycle
  }
}

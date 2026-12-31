import { useCommandRegistry } from '../useCommandRegistry'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useUsageStore } from '@renderer/stores/usage'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { agentBrandLabel } from '@shared/agentBrands'
import {
  CHAT_DENSITIES,
  CHAT_VERBOSITY_MODES,
  type ChatDensity,
  type ChatVerbosityMode
} from '@shared/settings/schema'
import { listRoutingProfiles } from '@shared/delegate/route'
import { useSpeech, speakableText } from '../useSpeech'
import { useKiroModels } from '../useKiroModels'
import { useMuseTrust } from '../useMuseTrust'
import { openSettingsAt } from '../openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'
import { useSpeechToText } from '../useSpeechToText'
import { useClearRunHistory } from '../useClearRunHistory'
import { useChatSpinOff } from '../useChatSpinOff'
import { useChatRewind } from '../useChatRewind'
import { useChatSend } from '../useChatSend'
import { useAutoContinueToggle } from '../useAutoContinue'
import { useFocusedChatRetry } from '../useChatRetry'
import { answerSwitchBlocked, canSwitchAnswer, switchAnswer } from '../useAnswerVersions'
import { useChatDistill } from '../useChatDistill'
import { useChatHandoff } from '../useChatHandoff'
import { atHub } from '../hubState'
import type { ChatGroup } from '@shared/chatDb'

const DENSITY_CYCLE = CHAT_DENSITIES
const DENSITY_TOAST: Record<ChatDensity, { label: string; icon: string }> = {
  tight: { label: 'Chat density: Tight (1x)', icon: 'i-tabler-fold' },
  cozy: { label: 'Chat density: Cozy (1.5x)', icon: 'i-tabler-layout-rows' },
  spacious: { label: 'Chat density: Spacious (2x)', icon: 'i-tabler-arrows-vertical' }
}

const VERBOSITY_CYCLE = CHAT_VERBOSITY_MODES
const VERBOSITY_TOAST: Record<ChatVerbosityMode, { label: string; icon: string }> = {
  quiet: { label: 'Chat verbosity: Quiet', icon: 'i-tabler-eye-off' },
  compact: { label: 'Chat verbosity: Compact', icon: 'i-tabler-arrows-minimize' },
  default: { label: 'Chat verbosity: Standard', icon: 'i-tabler-list-tree' },
  verbose: { label: 'Chat verbosity: Verbose', icon: 'i-tabler-brain' }
}

export function useAgentCommands(): void {
  const { registerAction } = useCommandRegistry()
  const chatStore = useChatStore()
  const layout = useLayoutStore()
  const settingsStore = useSettingsStore()
  const backgroundTasksStore = useBackgroundTasksStore()
  const { speak, stop } = useSpeech()
  const dictation = useSpeechToText()
  const { requestClearHistory } = useClearRunHistory()
  const toast = useToast()
  const spinOff = useChatSpinOff()
  const rewind = useChatRewind()
  const { compactConversation, continueTurn } = useChatSend()
  const toggleAutoContinue = useAutoContinueToggle()
  const museTrust = useMuseTrust()
  const { retryLastMessage } = useFocusedChatRetry()
  const { distillToWiki } = useChatDistill()
  const { previewHandoff } = useChatHandoff()

  // Global chat shortcuts target the visibly active chat panel. When none is active, do not act on
  // the last-focused conversation, which would be an invisible target. Open or focus the
  // conversation launcher and bail, so the next keypress has a visible target.
  function requireActiveChat(): boolean {
    if (layout.activePanelIsChat) return true
    void layout.launchConversation()
    toast.add({
      title: 'No chat panel focused',
      description: 'Opened a conversation — try again.',
      icon: 'i-tabler-message'
    })
    return false
  }

  const MODE_TOAST: Record<'default' | 'auto' | 'plan', { label: string; icon: string }> = {
    default: {
      label: 'Permission mode: Default — prompt per tool',
      icon: 'i-tabler-shield-check'
    },
    auto: {
      label: 'Permission mode: Auto — tools run without prompting',
      icon: 'i-tabler-bolt'
    },
    plan: {
      label: 'Permission mode: Plan — present a plan first',
      icon: 'i-tabler-clipboard-list'
    }
  }

  registerAction('chat:permission-allow', () => {
    if (!requireActiveChat()) return
    const tool = chatStore.allowFocusedPermission()
    if (tool) toast.add({ title: `Allowed ${tool}`, icon: 'i-tabler-check', color: 'success' })
    else toast.add({ title: 'No tool awaiting approval', icon: 'i-tabler-info-circle' })
  })

  registerAction('chat:permission-deny', () => {
    if (!requireActiveChat()) return
    const tool = chatStore.denyFocusedPermission()
    if (tool) toast.add({ title: `Denied ${tool}`, icon: 'i-tabler-x', color: 'warning' })
    else toast.add({ title: 'No tool awaiting approval', icon: 'i-tabler-info-circle' })
  })

  registerAction('chat:permission-allow-always', () => {
    if (!layout.isCommandOffered('chat:permission-allow-always') || !requireActiveChat()) return
    chatStore.allowFocusedAlways()
    toast.add({ title: MODE_TOAST.auto.label, icon: MODE_TOAST.auto.icon })
  })

  registerAction('chat:permission-cycle-mode', () => {
    if (!requireActiveChat()) return
    const mode = chatStore.cyclePermissionMode()
    toast.add({ title: MODE_TOAST[mode].label, icon: MODE_TOAST[mode].icon })
  })

  registerAction('chat:select-agent', () => {
    if (!requireActiveChat()) return
    chatStore.requestAgentPicker(chatStore.currentConversationId)
  })

  registerAction('chat:attach', () => {
    if (!requireActiveChat()) return
    useContextCardsStore().requestAttachPicker(chatStore.currentConversationId)
  })

  registerAction('chat:spin-off', () => {
    if (!layout.isCommandOffered('chat:spin-off') || !requireActiveChat()) return
    // spinOffFromChat reports its own failures and empty cases.
    void spinOff.spinOffFromChat(chatStore.currentConversationId)
  })

  registerAction('chat:rewind', () => {
    if (!layout.isCommandOffered('chat:rewind') || !requireActiveChat()) return
    void rewind.rewindToLast(chatStore.currentConversationId)
  })

  function cycleEffort(step: 1 | -1): void {
    if (!layout.isCommandOffered('chat:effort-increase') || !requireActiveChat()) return
    const result = chatStore.cycleEffort(step)
    if (!result) {
      toast.add({ title: 'Selected agent has no adjustable effort', icon: 'i-tabler-brain' })
      return
    }
    toast.add({ title: `Effort: ${result.label}`, icon: 'i-tabler-brain' })
  }

  registerAction('chat:effort-increase', () => cycleEffort(1))
  registerAction('chat:effort-decrease', () => cycleEffort(-1))

  registerAction('chat:toggle-fafo', () => {
    if (!layout.isCommandOffered('chat:toggle-fafo') || !requireActiveChat()) return
    const on = chatStore.toggleFafo()
    toast.add({
      title: on ? 'FAFO ON — next kickoff runs on the current branch, no worktree' : 'FAFO off',
      icon: 'i-tabler-bomb',
      color: on ? 'warning' : 'neutral'
    })
  })

  registerAction('chat:refresh-usage', () => {
    const brands = useUsageStore().refreshAll()
    toast.add({
      title: brands.length
        ? `Refreshing plan usage for ${brands.map(agentBrandLabel).join(', ')}`
        : 'No provider usage loaded yet — send a message first',
      icon: 'i-tabler-gauge',
      color: brands.length ? 'primary' : 'neutral'
    })
  })

  registerAction('chat:cycle-density', () => {
    const current = settingsStore.get('chat.density') as ChatDensity
    const idx = DENSITY_CYCLE.indexOf(current)
    const next = DENSITY_CYCLE[(idx + 1) % DENSITY_CYCLE.length]
    void settingsStore.set('chat.density', next)
    toast.add({ title: DENSITY_TOAST[next].label, icon: DENSITY_TOAST[next].icon })
  })

  registerAction('chat:cycle-verbosity', () => {
    const current = settingsStore.get('chat.verbosityMode') as ChatVerbosityMode
    const idx = VERBOSITY_CYCLE.indexOf(current)
    const next = VERBOSITY_CYCLE[(idx + 1) % VERBOSITY_CYCLE.length]
    void settingsStore.set('chat.verbosityMode', next)
    toast.add({ title: VERBOSITY_TOAST[next].label, icon: VERBOSITY_TOAST[next].icon })
  })

  function setAllSubagentsExpanded(expanded: boolean): void {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId) return
    const hasAny = (backgroundTasksStore.subagentsByConversation.get(convId)?.size ?? 0) > 0
    if (!hasAny) {
      toast.add({ title: 'No subagents in this conversation', icon: 'i-tabler-info-circle' })
      return
    }
    backgroundTasksStore.setAllSubagentsExpanded(convId, expanded)
    toast.add({
      title: expanded ? 'Expanded all subagents' : 'Collapsed all subagents',
      icon: expanded ? 'i-tabler-arrows-vertical' : 'i-tabler-fold'
    })
  }

  registerAction('chat:expand-all-subagents', () => setAllSubagentsExpanded(true))
  registerAction('chat:collapse-all-subagents', () => setAllSubagentsExpanded(false))

  registerAction('chat:toggle-subagent-drawer', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId) return
    const subagents = backgroundTasksStore.subagentsFor(convId)
    if (subagents.length === 0) {
      toast.add({ title: 'No subagents in this conversation', icon: 'i-tabler-info-circle' })
      return
    }
    backgroundTasksStore.toggleSubagentDrawer(convId)
  })

  registerAction('chat:show-earlier', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!chatStore.hasMoreOlderFor(convId)) {
      toast.add({ title: 'No earlier messages to load', icon: 'i-tabler-info-circle' })
      return
    }
    chatStore.requestShowEarlier(convId)
  })

  registerAction('chat:rolodex-toggle', () => {
    const on = settingsStore.get('chat.rolodex.enabled') === false
    void settingsStore.set('chat.rolodex.enabled', on)
    toast.add({
      title: on ? 'Chat Rolodex on' : 'Chat Rolodex off',
      icon: 'i-tabler-versions'
    })
  })

  registerAction('chat:rolodex-next', () => {
    if (!requireActiveChat()) return
    chatStore.requestRolodexStep(chatStore.currentConversationId, 1)
  })

  registerAction('chat:rolodex-previous', () => {
    if (!requireActiveChat()) return
    chatStore.requestRolodexStep(chatStore.currentConversationId, -1)
  })

  registerAction('chat:stop-turn', () => {
    if (!requireActiveChat()) return
    // stopCurrentTurn returns the prompt to reinstate, which is '' for a turn
    // that had none — so ask the store whether anything is running instead.
    if (!chatStore.isStreamingFor(chatStore.currentConversationId)) {
      toast.add({ title: 'No turn in progress', icon: 'i-tabler-info-circle' })
      return
    }
    // Same as the Stop button: restores the prompt and marks the turn.
    chatStore.stopCurrentTurn(undefined, { reason: 'user' })
    toast.add({ title: 'Turn stopped', icon: 'i-tabler-square' })
  })

  registerAction('chat:stop-background-tasks', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId || !chatStore.stopBackgroundTasks(convId)) {
      toast.add({ title: 'No background tasks to stop', icon: 'i-tabler-info-circle' })
    }
  })

  registerAction('chat:stop-delegates', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId || !backgroundTasksStore.hasDelegates(convId)) {
      toast.add({ title: 'No delegates running', icon: 'i-tabler-info-circle' })
      return
    }
    void backgroundTasksStore.stopDelegates(convId)
  })

  registerAction('chat:run-delegates-again', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    const lost = backgroundTasksStore.lostDelegates(convId)
    if (!convId || !lost.length) {
      toast.add({ title: 'No interrupted delegates', icon: 'i-tabler-info-circle' })
      return
    }
    void backgroundTasksStore.runAgain(convId, lost)
  })

  registerAction('chat:continue-turn', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    const cutOff = chatStore.cutOffFor(convId)
    if (!convId || !cutOff) {
      toast.add({ title: 'The last turn was not cut off', icon: 'i-tabler-info-circle' })
      return
    }
    continueTurn(convId, cutOff.reason).catch((error) =>
      notifyError({ title: "Couldn't continue the turn", error })
    )
  })

  registerAction('chat:toggle-auto-continue', () => {
    if (requireActiveChat()) toggleAutoContinue()
  })

  registerAction('chat:retry-turn', () => {
    if (!requireActiveChat()) return
    if (chatStore.isStreamingFor(chatStore.currentConversationId)) {
      toast.add({
        title: 'The agent is still answering',
        description: 'Stop it first, then retry.',
        icon: 'i-tabler-info-circle'
      })
      return
    }
    retryLastMessage().catch((error) => notifyError({ title: 'Retry failed', error }))
  })

  function stepAnswer(by: 1 | -1): void {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    const blocked = answerSwitchBlocked(convId)
    if (blocked || !canSwitchAnswer(convId, by)) {
      toast.add({
        title: by === 1 ? 'No later answer to show' : 'No earlier answer to show',
        description: blocked ?? 'A question gets a second answer when you press Retry.',
        icon: 'i-tabler-info-circle'
      })
      return
    }
    void switchAnswer(convId, by)
  }
  registerAction('chat:earlier-answer', () => stepAnswer(-1))
  registerAction('chat:later-answer', () => stepAnswer(1))

  registerAction('chat:push-queued', () => {
    if (!requireActiveChat()) return
    if (chatStore.requestQueuePush()) return
    toast.add({ title: 'No queued messages', icon: 'i-tabler-info-circle' })
  })

  registerAction('chat:clear-queue', () => {
    if (!requireActiveChat()) return
    const cleared = chatStore.getQueueFor(chatStore.currentConversationId).length
    if (!cleared) {
      toast.add({ title: 'No queued messages', icon: 'i-tabler-info-circle' })
      return
    }
    chatStore.clearQueue(chatStore.currentConversationId)
    chatStore.setQueuePaused(chatStore.currentConversationId, false)
    toast.add({
      title: `Discarded ${cleared} queued message${cleared === 1 ? '' : 's'}`,
      icon: 'i-tabler-playlist-x',
      color: 'warning'
    })
  })

  // `/compact` with no focus; the composer takes `/compact <focus>`.
  registerAction('chat:compact-context', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId) {
      toast.add({ title: 'Nothing to compact yet', icon: 'i-tabler-info-circle' })
      return
    }
    compactConversation(convId).catch((err) =>
      notifyError({ title: "Couldn't compact context", error: err })
    )
  })

  // Distill the active chat into a wiki doc, with a preview first.
  registerAction('chat:distill-to-wiki', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId) {
      toast.add({ title: 'Nothing to distill yet', icon: 'i-tabler-info-circle' })
      return
    }
    distillToWiki({ conversationId: convId }).catch((err) =>
      notifyError({ title: "Couldn't distill to Wiki", error: err })
    )
  })

  // Preview the exact context block the next mid-chat agent handoff would inject (§6.3).
  registerAction('chat:preview-handoff', () => {
    if (!requireActiveChat()) return
    const convId = chatStore.currentConversationId
    if (!convId) {
      toast.add({
        title: 'Nothing to preview yet',
        description: 'Start a conversation first to preview its next handoff context.',
        icon: 'i-tabler-info-circle'
      })
      return
    }
    previewHandoff(convId).catch((err) =>
      notifyError({ title: "Couldn't preview handoff context", error: err })
    )
  })

  registerAction('agents:toggle-codex-multiturn', () => {
    const next = !(settingsStore.get('chat.codexMultiTurn') as boolean)
    void settingsStore.set('chat.codexMultiTurn', next)
    toast.add({
      title: `Codex multi-turn chat ${next ? 'enabled' : 'disabled'}`,
      icon: next ? 'i-tabler-messages' : 'i-tabler-message-2-off',
      color: next ? 'success' : 'neutral'
    })
  })

  registerAction('agents:toggle-delegator-routing', () => {
    const next = !(settingsStore.get('agents.delegator.router.enabled') as boolean)
    void settingsStore.set('agents.delegator.router.enabled', next)
    toast.add({
      title: `Delegator smart routing ${next ? 'enabled' : 'disabled'}`,
      description:
        next && !(settingsStore.get('agents.delegator.enabled') as boolean)
          ? 'The Delegator itself is off — enable it in Settings → Delegation.'
          : undefined,
      icon: 'i-tabler-route',
      color: next ? 'success' : 'neutral'
    })
  })

  // Cycles the default routing profile; the Smart Routing page edits them.
  registerAction('agents:next-routing-profile', () => {
    const profiles = listRoutingProfiles(settingsStore.get('agents.delegator.router.profiles'))
    const current = profiles.findIndex(
      (e) => e.id === settingsStore.get('agents.delegator.router.activeProfile')
    )
    const next = profiles[(current + 1) % profiles.length]
    void settingsStore.set('agents.delegator.router.activeProfile', next.id)
    toast.add({
      title: `Default routing profile: ${next.profile.name}`,
      description:
        profiles.length === 1
          ? 'This is the only profile — add more in Settings → Smart Routing.'
          : undefined,
      icon: 'i-tabler-route',
      color: 'neutral'
    })
  })

  const showTrustedFolders = (): void =>
    openSettingsAt({ section: 'providers', item: 'muse', key: 'muse.trustedFolders' })

  registerAction('muse:open-trusted-folders', showTrustedFolders)

  registerAction('muse:trust-folder', () => {
    if (!layout.isCommandOffered('muse:trust-folder')) return
    const id = chatStore.currentConversationId
    if (!id || !chatStore.placementFor(id)?.cwd || chatStore.conversationBrand(id) !== 'muse') {
      showTrustedFolders()
      return
    }
    void museTrust.requestTrust(id)
  })

  // Kiro has no list command: this re-runs main's throwaway-session discovery.
  registerAction('agents:refresh-kiro-models', async () => {
    const kiro = useKiroModels()
    await kiro.listModels(true)
    const health = kiro.health.value
    if (health.state === 'degraded') {
      notifyError({
        title: "Couldn't refresh Kiro models",
        description: health.detail,
        actions: health.retryable
          ? [{ label: 'Retry', onClick: () => void kiro.listModels(true) }]
          : undefined
      })
      return
    }
    const count = kiro.catalog.value.models.length
    toast.add({
      title: `Kiro models refreshed: ${count} available`,
      icon: 'i-tabler-refresh',
      color: 'success'
    })
  })

  // Confirms first; the modal mounts at the app root, so no Agents panel needed.
  registerAction('agents:clear-run-history', () => {
    void requestClearHistory()
  })

  registerAction('agents:clear-always-allowed', () => {
    const cleared = chatStore.clearAlwaysAllowTools()
    toast.add({
      title: cleared
        ? `Cleared ${cleared} always-allowed tool${cleared === 1 ? '' : 's'}`
        : 'No always-allowed tools to clear',
      icon: 'i-tabler-shield-x',
      color: cleared ? 'success' : 'neutral'
    })
  })

  registerAction('chat:speak-last', () => {
    const enabled =
      (settingsStore.get('chat.speech.enabled') as boolean) &&
      (settingsStore.get('chat.speech.tts.enabled') as boolean)
    if (!enabled) {
      toast.add({ title: 'Speech is disabled in Settings → Voice', icon: 'i-tabler-volume-off' })
      return
    }
    const agentMsgs = chatStore.messages.filter((m) => m.role === 'agent')
    const last = agentMsgs[agentMsgs.length - 1]
    if (!last) {
      toast.add({ title: 'No assistant message to speak', icon: 'i-tabler-info-circle' })
      return
    }
    void speak(speakableText(last.content), last.id)
  })

  registerAction('chat:stop-speech', () => {
    stop()
  })

  registerAction('chat:toggle-dictation', () => {
    if (!dictation.isEnabled()) {
      toast.add({
        title: 'Dictation is disabled in Settings → Voice',
        icon: 'i-tabler-microphone-off'
      })
      return
    }
    void dictation.toggle()
  })

  registerAction('chat:download-stt-model', () => {
    const sttOn = settingsStore.get('chat.speech.stt.provider') === 'whisper'
    if (!sttOn) {
      toast.add({ title: 'Whisper engine is not selected', icon: 'i-tabler-info-circle' })
      return
    }
    toast.add({ title: 'Downloading speech-to-text model…', icon: 'i-tabler-download' })
    void dictation
      .ensureModelInstalled()
      .then(() =>
        toast.add({
          title: 'Speech-to-text model ready',
          icon: 'i-tabler-check',
          color: 'success'
        })
      )
      .catch((e) => notifyError({ title: 'Model download failed', error: e }))
  })

  registerAction('agents:bridge-status', () => {
    void window.api
      .kleronMcpStatus()
      .then((status) => {
        if (!status.running) {
          toast.add({
            title: 'Kleron bridge idle',
            description: 'The MCP server starts with the next agent session.',
            icon: 'i-tabler-plug-connected'
          })
          return
        }
        const bound = status.sessions.filter((s) => s.bound).length
        toast.add({
          title: `Kleron bridge running on 127.0.0.1:${status.port}`,
          description: `${status.sessions.length} session(s), ${bound} bound`,
          icon: 'i-tabler-plug-connected',
          color: 'success'
        })
      })
      .catch((e) => notifyError({ title: 'Bridge status unavailable', error: e }))
  })

  registerAction('agents:bridge-restart', () => {
    void window.api
      .kleronMcpRestart()
      .then(() =>
        toast.add({
          title: 'Kleron bridge stopped',
          description: 'All sessions revoked — it restarts with the next agent session.',
          icon: 'i-tabler-rotate'
        })
      )
      .catch((e) => notifyError({ title: 'Bridge restart failed', error: e }))
  })

  registerAction('chat:toggle-sidebar', () => {
    chatStore.toggleSidebar()
  })

  registerAction('chat:new-group', async () => {
    try {
      const { default: NewChatGroupModal } =
        await import('@renderer/components/chat/NewChatGroupModal.vue')
      const result = (await useOverlay()
        .create(NewChatGroupModal, { destroyOnClose: true })
        .open()) as
        import('@renderer/components/chat/NewChatGroupModal.vue').NewChatGroupResult | null
      if (!result?.name.trim()) return
      const scope = atHub.value ? 'hub' : 'space'
      const created = await chatStore.createGroup(
        {
          name: result.name.trim(),
          iconKind: result.iconKind,
          iconValue: result.iconValue,
          color: result.color
        },
        scope
      )
      if (created) {
        toast.add({
          title: `Created group "${created.name}"`,
          icon: 'i-tabler-folder-plus',
          color: 'success'
        })
      }
    } catch (e) {
      notifyError({ title: "Couldn't create chat group", error: e })
    }
  })

  registerAction('chat:open-group', async () => {
    try {
      if (atHub.value) {
        toast.add({
          title: 'Open a space to dock a chat group',
          icon: 'i-tabler-folder-open',
          color: 'neutral'
        })
        return
      }
      const items = chatStore.chatGroups.map((group) => ({
        group,
        count: chatStore.conversationsInGroup(group.id).length
      }))
      if (items.length === 0) {
        toast.add({
          title: 'No chat groups yet',
          description: 'Run "Chat: New Group" to create one.',
          icon: 'i-tabler-folder',
          color: 'neutral'
        })
        return
      }
      const { default: OpenChatGroupModal } =
        await import('@renderer/components/chat/OpenChatGroupModal.vue')
      const picked = (await useOverlay()
        .create(OpenChatGroupModal, { destroyOnClose: true, props: { groups: items } })
        .open()) as ChatGroup | null
      if (!picked) return
      const opened = await layout.openChatGroup(picked.id)
      if (opened.length === 0 && chatStore.conversationsInGroup(picked.id).length === 0) {
        toast.add({
          title: `No chats in "${picked.name}"`,
          icon: 'i-tabler-folder',
          color: 'neutral'
        })
      }
    } catch (e) {
      notifyError({ title: "Couldn't open chat group", error: e })
    }
  })
}

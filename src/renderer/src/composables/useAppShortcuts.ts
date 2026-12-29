import { isLinux } from '@shared/platform'
import { SHORTCUT_COMMAND_MAP } from '@shared/commands'
import {
  SHORTCUT_DEFAULTS,
  getShortcutScope,
  normalizeShortcutSegment,
  type ShortcutAction
} from '@shared/shortcuts'
import { useAppStore } from '@renderer/stores/app'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { PRIMARY_TERMINAL_GROUP_ID, useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useChecksStore } from '@renderer/stores/checks'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import {
  isModifierOnlyEvent,
  isTextInputTarget,
  matchesNuxtShortcut
} from '@renderer/utils/shortcutMatch'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { useShortcuts } from './useShortcuts'
import { useCommandRegistry } from './useCommandRegistry'
import { COMMAND_PALETTE_MODES, useCommandPaletteShortcuts } from './useCommandPaletteShortcuts'
import { useDialog } from './useDialog'
import { useProjectPicker } from './useProjectPicker'
import { useSpeech, speakableText } from './useSpeech'
import { useSpeechToText } from './useSpeechToText'
import { useChatSend } from './useChatSend'
import { useAutoContinueToggle } from './useAutoContinue'
import { useFocusedChatRetry } from './useChatRetry'
import { canSwitchAnswer, switchAnswer } from './useAnswerVersions'
import { useChatSpinOff } from './useChatSpinOff'
import { useChatRewind } from './useChatRewind'
import { resolvedColorMode } from './useThemeSync'
import { openSettingsAt, toggleSettings } from './openSettingsAt'
import { resolvePreviewRoot } from './usePreviewRoot'
import { useSpacesStrip } from './useSpacesStrip'
import { openFindInFiles, revealActiveInExplorer, runExplorerCommand } from './useExplorerState'
import { addFolderToWorkspace } from './commands/useWorkspaceCommands'
import { EDITOR_NAV_COMMANDS } from './commands/useEditorCommands'

/**
 * A capture-phase binding. `run` returning `false` declines the key: it isn't
 * swallowed and the bindings after it still get a look (used where the action
 * only applies sometimes, e.g. Allow with no pending request).
 */
type CaptureBinding = readonly [ShortcutAction, () => boolean | void]

const PERMISSION_MODE_TOAST: Record<'default' | 'auto' | 'plan', { label: string; icon: string }> =
  {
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

const CHORD_TIMEOUT_MS = 1500

const PALETTE_ACTIONS = new Set<ShortcutAction>(COMMAND_PALETTE_MODES.map(([action]) => action))

/** Actions owned by dedicated global dispatchers outside the command-registry fallback. */
export const DIRECT_GLOBAL_SHORTCUT_ACTIONS: ReadonlySet<ShortcutAction> = new Set<ShortcutAction>([
  ...PALETTE_ACTIONS,
  'settings.toggle',
  'terminal.newPanel',
  'panel.addToGroup',
  'preview.togglePicker',
  'preview.toggleCapture',
  'settings.openMcp',
  'explorer.toggleIgnoredFiles',
  'widgets.toggleDevMode',
  'explorer.newFile',
  'explorer.newFolder',
  'explorer.collapseAll',
  'explorer.refresh',
  'explorer.revealActive',
  'projectPicker.open',
  'workspace.addFolder',
  'checks.run',
  'spaces.goToHub',
  'spaces.backToLast',
  'spaces.toggleStrip',
  'spaces.suspendSpace',
  'spaces.closeSpace',
  'contextCards.clearAll',
  'contextCards.pinSelection',
  'editor.goToDefinition',
  'editor.findReferences',
  'chat.permission.allow',
  'chat.permission.deny',
  'chat.permission.allowAlways',
  'chat.permissionMode.cycle',
  'chat.agent.select',
  'chat.attach',
  'chat.spinOff',
  'chat.rewind',
  'chat.effort.increase',
  'chat.effort.decrease',
  'chat.fafo.toggle',
  'chat.queue.pushNext',
  'chat.stopBackgroundTasks',
  'chat.stopDelegates',
  'chat.runDelegatesAgain',
  'chat.continueTurn',
  'chat.autoContinue.toggle',
  'chat.retryTurn',
  'chat.earlierAnswer',
  'chat.laterAnswer',
  'chat.speech.speakMessage',
  'chat.speech.stop',
  'chat.speech.dictate',
  'preview.reload',
  'preview.hardReload',
  'preview.zoomIn',
  'preview.zoomOut',
  'preview.zoomReset',
  'panel.nextTab',
  'panel.previousTab',
  'panel.nextGroup',
  'panel.previousGroup',
  'terminal.toggle',
  'checks.toggle',
  'fileExplorer.toggle',
  'fileExplorer.toggleAlt',
  'agents.toggle',
  'git.toggle',
  'history.toggle',
  'prose.toggle',
  'editor.toggle',
  'preview.toggle',
  'insights.toggle',
  'explorer.findInFiles',
  'project.open',
  'project.openAlt',
  'preset.orchestration',
  'preset.minimal',
  'preset.writing',
  'preset.designer',
  'preset.agentic',
  'preset.reset',
  'layout.toggleMode',
  'widgets.reload',
  'widgets.openFolder',
  'appearance.noctaliaSettings',
  'appearance.toggleColorMode'
])

/**
 * Global shortcut actions dispatched via the command registry (`SHORTCUT_COMMAND_MAP`)
 * when bound — covers `git.*`, `kanban.*`, `widgets.*`, `artifacts.*`, and any
 * future palette command action without adding a bespoke handler.
 */
export const COMMAND_FALLBACK_SHORTCUT_ACTIONS: readonly ShortcutAction[] = (
  Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]
).filter(
  (action) =>
    getShortcutScope(action) === 'global' &&
    !DIRECT_GLOBAL_SHORTCUT_ACTIONS.has(action) &&
    Boolean(SHORTCUT_COMMAND_MAP[action])
)

interface ChordCandidate {
  first: string
  second: string
  action: ShortcutAction
}

export interface AppShortcuts {
  /** Document capture-phase keydown: every app shortcut, chords included. */
  handleCaptureKeydown: (e: KeyboardEvent) => void
  /** Document bubble-phase keydown: shortcuts a focused panel may claim first. */
  handleBubbleKeydown: (e: KeyboardEvent) => void
  /** Ctrl+W / Cmd+W, forwarded by main over IPC (it never reaches the DOM). */
  handleCloseTabShortcut: () => void
}

/**
 * Every shortcut (capture, chord, bubble and command-registry fallback) routes through
 * `shortcutMatch.ts`, so macOS primary modifier normalization, `raw_ctrl` and Option dead keys
 * (`e.code` fallback) behave the same everywhere.
 */
export function useAppShortcuts(): AppShortcuts {
  const store = useAppStore()
  const chatStore = useChatStore()
  const backgroundTasks = useBackgroundTasksStore()
  const { continueTurn } = useChatSend()
  const toggleAutoContinue = useAutoContinueToggle()
  const { retryLastMessage } = useFocusedChatRetry()
  const terminalStore = useTerminalStore()
  const layoutStore = useLayoutStore()
  const previewSessionsStore = usePreviewSessionsStore()
  const settingsStore = useSettingsStore()
  const settingsNavigation = useSettingsNavigationStore()
  const contextCardsStore = useContextCardsStore()
  const chatSpinOff = useChatSpinOff()
  const chatRewind = useChatRewind()
  const codeStore = useCodeStore()
  const spacesStrip = useSpacesStrip()
  const palette = useCommandPaletteStore()
  const speech = useSpeech()
  const dictation = useSpeechToText()
  const toast = useToast()
  const { openFolder } = useDialog()
  const { resolve } = useShortcuts()
  const { commands } = useCommandRegistry()
  const { handleKeydown: handlePaletteKeydown } = useCommandPaletteShortcuts()

  async function handleOpenFolder(): Promise<void> {
    const project = await openFolder()
    if (!project) return
    try {
      const opened = await store.openProject(project)
      if (!opened.ok) notifyClaimRefused(project.name, opened.holder)
    } catch (error) {
      notifyError({ title: `Couldn't open ${project.name}`, error })
    }
  }

  // "New widget…" and "Customize view" open a modal, so set up here.

  function stepAnswer(by: 1 | -1): boolean {
    const convId = chatStore.currentConversationId
    if (!canSwitchAnswer(convId, by)) return false
    void switchAnswer(convId, by)
    return true
  }

  function toggleSetting(
    key: 'preview.captureScreenshots' | 'explorer.hideIgnoredFiles' | 'widgets.devMode'
  ): void {
    settingsStore.set(key, !(settingsStore.get(key) as boolean))
  }

  // Space-separated bindings (e.g. "ctrl_k ctrl_p"). The first key arms `chordPending`; the next
  // key fires. These actions also work when the user rebinds them to a single key.

  const chordActionHandlers: Partial<Record<ShortcutAction, () => void>> = {
    'terminal.newPanel': () => layoutStore.addTerminalGroupPanel(),
    'panel.addToGroup': () => layoutStore.requestPanelPicker(),
    'preview.togglePicker': () => {
      const previewStore = usePreviewStore()
      if (previewStore.pickerActive) previewStore.exitPickerMode()
      else previewStore.enterPickerMode()
    },
    'preview.toggleCapture': () => toggleSetting('preview.captureScreenshots'),
    'settings.openMcp': () => settingsNavigation.open('bridge'),
    'explorer.toggleIgnoredFiles': () => toggleSetting('explorer.hideIgnoredFiles'),
    'widgets.toggleDevMode': () => toggleSetting('widgets.devMode'),
    'explorer.newFile': () => runExplorerCommand('new-file'),
    'explorer.newFolder': () => runExplorerCommand('new-folder'),
    'explorer.collapseAll': () => runExplorerCommand('collapse-all'),
    'explorer.refresh': () => runExplorerCommand('refresh'),
    'explorer.revealActive': () => void revealActiveInExplorer(),
    'projectPicker.open': () => useProjectPicker().toggleProjectPicker(),
    'workspace.addFolder': () => void addFolderToWorkspace(),
    // Reports its own failures.
    'checks.run': () => void useChecksStore().runAndReport(),
    // Spaces: single keys by default, here so a chord rebinding works too. Straight to the
    // destination, in the Hub as in a space.
    'spaces.goToHub': () => spacesStrip.toggleHub(),
    'spaces.backToLast': () => spacesStrip.backToLast(),
    'spaces.toggleStrip': () => spacesStrip.toggle(),
    // The space on screen, as the Spaces menu's items (no-ops in the Hub).
    'spaces.suspendSpace': () => spacesStrip.runMenuAction('spaces:suspend'),
    'spaces.closeSpace': () => spacesStrip.runMenuAction('spaces:close')
  }

  function cycleEffort(step: 1 | -1): void {
    const result = chatStore.cycleEffort(step)
    toast.add({
      title: result ? `Effort: ${result.label}` : 'Selected agent has no adjustable effort',
      icon: 'i-tabler-brain'
    })
  }

  function zoomPreview(direction: 'in' | 'out' | 'reset'): void {
    const projectRoot = resolvePreviewRoot()
    const session = projectRoot ? previewSessionsStore.sessionForProject(projectRoot) : null
    if (!session) return
    if (direction === 'reset') previewSessionsStore.setZoom(session.id, 1)
    else previewSessionsStore.stepZoom(session.id, direction)
  }

  /** Panel navigation and toggles only apply once the dock exists. */
  function inDock(fn: () => void): () => boolean {
    return () => {
      if (!dockviewApi.value) return false
      fn()
      return true
    }
  }

  const togglePanel = (panelId: string): (() => boolean) =>
    inDock(() => layoutStore.togglePanel(panelId))

  /** Gated on the matching palette command being offered in this mode. */
  const ifOffered =
    (commandId: string, fn: () => void): (() => boolean) =>
    () => {
      if (!layoutStore.isCommandOffered(commandId)) return false
      fn()
      return true
    }

  /** Code navigation only while the editor has focus, so the key passes through elsewhere. */
  const inEditor =
    (command: 'go:definition' | 'go:references'): (() => boolean) =>
    () => {
      if (!codeStore.activeEditorHasFocus()) return false
      codeStore.runEditorCommand(EDITOR_NAV_COMMANDS[command])
      return true
    }

  const CAPTURE_BINDINGS: readonly CaptureBinding[] = [
    // Context cards — capture phase so they work inside the editor/xterm.
    ['contextCards.clearAll', () => contextCardsStore.clearAll()],
    ['contextCards.pinSelection', () => contextCardsStore.pinCurrentSelection()],

    ['editor.goToDefinition', inEditor('go:definition')],
    ['editor.findReferences', inEditor('go:references')],

    // Chat tool-permission decisions — a quick allow/deny works even while focus
    // is in the composer, the editor, or a terminal. Allow/Deny only swallow the
    // key when a gated request was actually pending.
    [
      'chat.permission.allow',
      () => {
        const tool = chatStore.allowFocusedPermission()
        if (!tool) return false
        toast.add({ title: `Allowed ${tool}`, icon: 'i-tabler-check', color: 'success' })
        return true
      }
    ],
    [
      'chat.permission.deny',
      () => {
        const tool = chatStore.denyFocusedPermission()
        if (!tool) return false
        toast.add({ title: `Denied ${tool}`, icon: 'i-tabler-x', color: 'warning' })
        return true
      }
    ],
    [
      'chat.permission.allowAlways',
      ifOffered('chat:permission-allow-always', () => {
        chatStore.allowFocusedAlways()
        toast.add({
          title: PERMISSION_MODE_TOAST.auto.label,
          icon: PERMISSION_MODE_TOAST.auto.icon
        })
      })
    ],
    [
      'chat.permissionMode.cycle',
      () => {
        const mode = chatStore.cyclePermissionMode()
        toast.add({
          title: PERMISSION_MODE_TOAST[mode].label,
          icon: PERMISSION_MODE_TOAST[mode].icon
        })
      }
    ],

    // Composer selection — agent picker, effort cycle, FAFO toggle. All
    // use ctrl+alt combos, so they never collide with typing into an input.
    ['chat.agent.select', () => chatStore.requestAgentPicker(chatStore.currentConversationId)],
    ['chat.attach', () => contextCardsStore.requestAttachPicker(chatStore.currentConversationId)],
    [
      'chat.spinOff',
      ifOffered('chat:spin-off', () => {
        // spinOffFromChat reports its own failures and empty cases.
        void chatSpinOff.spinOffFromChat(chatStore.currentConversationId)
      })
    ],
    [
      'chat.rewind',
      ifOffered('chat:rewind', () => {
        void chatRewind.rewindToLast(chatStore.currentConversationId)
      })
    ],
    ['chat.effort.increase', ifOffered('chat:effort-increase', () => cycleEffort(1))],
    ['chat.effort.decrease', ifOffered('chat:effort-decrease', () => cycleEffort(-1))],
    [
      'chat.fafo.toggle',
      ifOffered('chat:toggle-fafo', () => {
        const on = chatStore.toggleFafo()
        toast.add({
          title: on ? 'FAFO ON — next kickoff runs on the current branch, no worktree' : 'FAFO off',
          icon: 'i-tabler-bomb',
          color: on ? 'warning' : 'neutral'
        })
      })
    ],
    // Push the next queued message past the running turn; free when nothing is queued.
    ['chat.queue.pushNext', () => chatStore.requestQueuePush()],
    // Free when nothing the chat could stop runs in the background.
    [
      'chat.stopBackgroundTasks',
      () => {
        const convId = chatStore.currentConversationId
        return !!convId && chatStore.stopBackgroundTasks(convId)
      }
    ],
    // Free when the chat has no delegates.
    [
      'chat.stopDelegates',
      () => {
        const convId = chatStore.currentConversationId
        if (!convId || !backgroundTasks.hasDelegates(convId)) return false
        void backgroundTasks.stopDelegates(convId)
        return true
      }
    ],
    // Free when no delegate of the chat was interrupted.
    [
      'chat.runDelegatesAgain',
      () => {
        const convId = chatStore.currentConversationId
        const lost = backgroundTasks.lostDelegates(convId)
        if (!convId || !lost.length) return false
        void backgroundTasks.runAgain(convId, lost)
        return true
      }
    ],
    ['chat.autoContinue.toggle', () => toggleAutoContinue()],
    // Free when the last turn was not cut off.
    [
      'chat.continueTurn',
      () => {
        const convId = chatStore.currentConversationId
        const cutOff = chatStore.cutOffFor(convId)
        if (!convId || !cutOff) return false
        continueTurn(convId, cutOff.reason).catch((error) =>
          notifyError({ title: "Couldn't continue the turn", error })
        )
        return true
      }
    ],
    // Free while the agent answers, and in a chat with nothing to ask again.
    [
      'chat.retryTurn',
      () => {
        const convId = chatStore.currentConversationId
        if (chatStore.isStreamingFor(convId) || !chatStore.lastTurnFor(convId)) return false
        retryLastMessage().catch((error) => notifyError({ title: 'Retry failed', error }))
        return true
      }
    ],
    ['chat.earlierAnswer', () => stepAnswer(-1)],
    ['chat.laterAnswer', () => stepAnswer(1)],

    // Speech: each only swallows the key when it has something to do.
    [
      'chat.speech.speakMessage',
      () => {
        const speechOn =
          (settingsStore.get('chat.speech.enabled') as boolean) &&
          (settingsStore.get('chat.speech.tts.enabled') as boolean)
        const last = speechOn
          ? chatStore.messages.filter((m) => m.role === 'agent').at(-1)
          : undefined
        if (!last) return false
        void speech.speak(speakableText(last.content), last.id)
        return true
      }
    ],
    [
      'chat.speech.stop',
      () => {
        if (!speech.isSpeaking()) return false
        speech.stop()
        return true
      }
    ],
    [
      'chat.speech.dictate',
      () => {
        if (!dictation.isEnabled()) return false
        void dictation.toggle()
        return true
      }
    ],

    // Preview reload and page zoom. When the embedded page itself has focus,
    // main handles these on the view directly.
    [
      'preview.reload',
      () => {
        const projectRoot = resolvePreviewRoot()
        const session = projectRoot ? previewSessionsStore.sessionForProject(projectRoot) : null
        if (session?.status === 'ready') {
          void window.api.previewSendCommand(session.id, 'Page.reload').catch((err) => {
            notifyError({ title: "Couldn't reload the Browser", error: err })
          })
        }
      }
    ],
    [
      'preview.hardReload',
      () => {
        const projectRoot = resolvePreviewRoot()
        const session = projectRoot ? previewSessionsStore.sessionForProject(projectRoot) : null
        if (session?.status === 'ready') {
          void window.api
            .previewSendCommand(session.id, 'Page.reload', { ignoreCache: true })
            .catch((err) => {
              notifyError({ title: "Couldn't hard reload the Browser", error: err })
            })
        }
      }
    ],
    ['preview.zoomIn', () => zoomPreview('in')],
    ['preview.zoomOut', () => zoomPreview('out')],
    ['preview.zoomReset', () => zoomPreview('reset')],

    // Panel navigation & toggles — capture phase so they work inside the editor/xterm/inputs.
    ['panel.nextTab', inDock(() => layoutStore.cycleTab(1))],
    ['panel.previousTab', inDock(() => layoutStore.cycleTab(-1))],
    ['panel.nextGroup', inDock(() => layoutStore.cycleGroup(1))],
    ['panel.previousGroup', inDock(() => layoutStore.cycleGroup(-1))],
    [
      'terminal.toggle',
      inDock(() => {
        const opening = !layoutStore.isPanelOpen('terminal')
        layoutStore.togglePanel('terminal')
        if (!opening) return
        // Extra terminals put away with another layout do not fill this one.
        if (!terminalStore.getGroup(PRIMARY_TERMINAL_GROUP_ID)?.panes.length) {
          terminalStore.openTab({
            cwd: terminalStore.resolveNewTerminalCwd(),
            groupId: PRIMARY_TERMINAL_GROUP_ID,
            pending: true
          })
        } else {
          terminalStore.pendingFocusTabId = terminalStore.activeTabId
        }
      })
    ],
    ['fileExplorer.toggle', togglePanel('explorer')],
    ['checks.toggle', togglePanel('checks')],
    ['fileExplorer.toggleAlt', togglePanel('explorer')],
    ['agents.toggle', togglePanel('agents')],
    ['git.toggle', togglePanel('git')],
    ['history.toggle', togglePanel('history')],
    ['prose.toggle', togglePanel('prose')],
    ['editor.toggle', togglePanel('editor')],
    ['preview.toggle', togglePanel('preview')],
    ['insights.toggle', togglePanel('insights')]
  ]

  const BUBBLE_BINDINGS: readonly (readonly [ShortcutAction, () => void, (() => boolean)?])[] = [
    ['project.open', () => void handleOpenFolder()],
    ['project.openAlt', () => void handleOpenFolder()],
    ['preset.orchestration', () => layoutStore.applyPreset('Orchestration')],
    ['preset.minimal', () => layoutStore.applyPreset('Minimal')],
    ['preset.writing', () => layoutStore.applyPreset('Writing')],
    ['preset.designer', () => layoutStore.applyPreset('Designer')],
    ['preset.agentic', () => layoutStore.applyPreset('Agentic')],
    ['preset.reset', () => void layoutStore.resetActivePreset()],
    [
      'layout.toggleMode',
      () => void layoutStore.toggleWorkspaceMode(),
      () => layoutStore.editorModeAllowed
    ],
    ['widgets.reload', () => void useWidgetStore().reloadExternalWidgets()],
    ['widgets.openFolder', () => void useWidgetStore().openWidgetsFolder()],
    [
      'appearance.noctaliaSettings',
      () => openSettingsAt({ section: 'appearance', query: 'color source' }),
      isLinux
    ],
    [
      'appearance.toggleColorMode',
      () =>
        void settingsStore.set(
          'appearance.colorMode',
          resolvedColorMode.value === 'dark' ? 'light' : 'dark'
        )
    ]
  ]

  function runCommandFallback(action: ShortcutAction): boolean {
    const commandId = SHORTCUT_COMMAND_MAP[action]
    if (!commandId || !layoutStore.isCommandOffered(commandId)) return false
    const cmd = commands.value.find((c) => c.id === commandId)
    if (!cmd) return false
    cmd.action()
    return true
  }

  /** Run any chord-eligible action (chord-family, capture, bubble, or command fallback). */
  function runChordAction(action: ShortcutAction): boolean {
    const chordHandler = chordActionHandlers[action]
    if (chordHandler) {
      chordHandler()
      return true
    }
    const capture = CAPTURE_BINDINGS.find(([a]) => a === action)
    if (capture) return capture[1]() !== false
    const bubble = BUBBLE_BINDINGS.find(([a]) => a === action)
    if (bubble) {
      if (bubble[2] && !bubble[2]()) return false
      bubble[1]()
      return true
    }
    if (action === 'explorer.findInFiles') {
      openFindInFiles()
      return true
    }
    // The palette and Settings take single keys through their own listeners.
    const paletteMode = COMMAND_PALETTE_MODES.find(([a]) => a === action)
    if (paletteMode) {
      palette.open(paletteMode[1])
      return true
    }
    if (action === 'settings.toggle') {
      toggleSettings()
      return true
    }
    if (COMMAND_FALLBACK_SHORTCUT_ACTIONS.includes(action)) {
      return runCommandFallback(action)
    }
    return false
  }

  let chordPending: {
    candidates: ChordCandidate[]
    timeout: ReturnType<typeof setTimeout>
  } | null = null

  function getChordEntries(): ChordCandidate[] {
    const entries: ChordCandidate[] = []
    for (const action of Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]) {
      const binding = resolve(action)
      if (!binding || !binding.includes(' ')) continue
      const parts = binding.trim().split(/\s+/)
      if (parts.length !== 2) continue
      entries.push({ first: parts[0], second: parts[1], action })
    }
    return entries
  }

  function clearChord(): void {
    if (!chordPending) return
    clearTimeout(chordPending.timeout)
    chordPending = null
  }

  // Ctrl+W / Cmd+W arrives as an IPC (main swallows the keydown to stop window
  // close), so the DOM chord path never sees it. If a chord leader is pending
  // and its second key resolves to `ctrl_w`, fire that action.
  function handleCloseTabShortcut(): void {
    if (!chordPending) return
    const candidates = chordPending.candidates
    clearChord()
    const hit = candidates.find((c) => normalizeShortcutSegment(c.second) === 'ctrl_w')
    if (hit) runChordAction(hit.action)
  }

  /** Run the first matching binding; returns whether it took the key. */
  function runFirstMatch(e: KeyboardEvent, bindings: Iterable<CaptureBinding>): boolean {
    for (const [action, run] of bindings) {
      const key = resolve(action)
      if (!key || key.includes(' ') || !matchesNuxtShortcut(e, key)) continue
      if (run() === false) continue
      e.preventDefault()
      e.stopPropagation()
      return true
    }
    return false
  }

  function handleCaptureKeydown(e: KeyboardEvent): void {
    if (isModifierOnlyEvent(e)) return

    // A pending chord takes the next non-modifier key, whatever it is.
    if (chordPending) {
      const candidates = chordPending.candidates
      clearChord()
      const hit = candidates.find((c) => matchesNuxtShortcut(e, c.second))
      if (hit && runChordAction(hit.action)) {
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }

    // Palette open shortcuts first (shared with pop-outs, see the composable).
    if (handlePaletteKeydown(e)) return
    // Chord-family actions the user has rebound to a single key.
    const chordFamily = Object.entries(chordActionHandlers) as [ShortcutAction, () => void][]
    if (runFirstMatch(e, chordFamily)) return
    if (runFirstMatch(e, CAPTURE_BINDINGS)) return

    // Chord leader, checked after every single-key capture shortcut.
    const matchingChords = getChordEntries().filter((c) => matchesNuxtShortcut(e, c.first))
    if (matchingChords.length > 0) {
      e.preventDefault()
      e.stopPropagation()
      chordPending = {
        candidates: matchingChords,
        timeout: setTimeout(() => {
          chordPending = null
        }, CHORD_TIMEOUT_MS)
      }
    }
  }

  // Ctrl+Shift+F goes to the Prose navigator's search when Prose claims it with preventDefault,
  // else Find in Files. Bubble-phase and bound command-registry fallback actions run after that,
  // all through `matchesNuxtShortcut` so macOS Cmd/Option/raw_ctrl work.
  function handleBubbleKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented || isModifierOnlyEvent(e)) return

    const findKey = resolve('explorer.findInFiles')
    if (findKey && !findKey.includes(' ') && matchesNuxtShortcut(e, findKey)) {
      e.preventDefault()
      openFindInFiles()
      return
    }

    // Unmodified or Shift-only shortcuts must not hijack typing in text inputs.
    const hasModifier = e.ctrlKey || e.metaKey || e.altKey
    if (!hasModifier && isTextInputTarget(e.target)) return

    for (const [action, run, when] of BUBBLE_BINDINGS) {
      const key = resolve(action)
      if (!key || key.includes(' ') || !matchesNuxtShortcut(e, key)) continue
      if (when && !when()) continue
      e.preventDefault()
      run()
      return
    }

    for (const action of COMMAND_FALLBACK_SHORTCUT_ACTIONS) {
      const key = resolve(action)
      if (!key || key.includes(' ') || !matchesNuxtShortcut(e, key)) continue
      if (runCommandFallback(action)) {
        e.preventDefault()
        return
      }
    }
  }

  return { handleCaptureKeydown, handleBubbleKeydown, handleCloseTabShortcut }
}

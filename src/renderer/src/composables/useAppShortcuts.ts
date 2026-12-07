import { computed } from 'vue'
import { isLinux, isPrimaryModifier } from '@shared/platform'
import { SHORTCUT_DEFAULTS, type ShortcutAction } from '@shared/shortcuts'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { useShortcuts } from './useShortcuts'
import { useCommandPaletteShortcuts } from './useCommandPaletteShortcuts'
import { useDialog } from './useDialog'
import { useProjectPicker } from './useProjectPicker'
import { useSpeech, speakableText } from './useSpeech'
import { useSpeechToText } from './useSpeechToText'
import { resolvedColorMode } from './useThemeSync'
import { openSettingsAt } from './openSettingsAt'
import { resolvePreviewRoot } from './usePreviewRoot'
import { useSpacesStrip } from './useSpacesStrip'
import { openFindInFiles, revealActiveInExplorer, runExplorerCommand } from './useExplorerState'
import { addFolderToWorkspace } from './commands/useWorkspaceCommands'
import { EDITOR_NAV_COMMANDS } from './commands/useEditorCommands'
import { openInspector } from './useInspectorPanel'
import { useWidgetCreation } from './useWidgetCreation'

/**
 * A capture-phase binding. `run` returning `false` declines the key: it isn't
 * swallowed and the bindings after it still get a look (used where the action
 * only applies sometimes, e.g. Allow with no pending request).
 */
type CaptureBinding = readonly [ShortcutAction, () => boolean | void]

const PERMISSION_MODE_TOAST: Record<'default' | 'auto' | 'plan', { label: string; icon: string }> =
  {
    default: { label: 'Permission mode: Default — prompt per tool', icon: 'i-lucide-shield-check' },
    auto: { label: 'Permission mode: Auto — tools run without prompting', icon: 'i-lucide-zap' },
    plan: { label: 'Permission mode: Plan — present a plan first', icon: 'i-lucide-clipboard-list' }
  }

/** How long a chord leader waits for its second key. */
const CHORD_TIMEOUT_MS = 1500

function eventToBinding(e: KeyboardEvent): string {
  const key = e.key.toLowerCase()
  if (['control', 'shift', 'alt', 'meta'].includes(key)) return ''
  const parts: string[] = []
  if (isPrimaryModifier(e)) parts.push('ctrl')
  if (e.shiftKey) parts.push('shift')
  if (e.altKey) parts.push('alt')
  parts.push(key === ' ' ? 'space' : key)
  return parts.join('_')
}

export interface AppShortcuts {
  /** Document capture-phase keydown: every app shortcut, chords included. */
  handleCaptureKeydown: (e: KeyboardEvent) => void
  /** Document bubble-phase keydown: shortcuts a focused panel may claim first. */
  handleBubbleKeydown: (e: KeyboardEvent) => void
  /** Ctrl+W, forwarded by main over IPC (it never reaches the DOM). */
  handleCloseTabShortcut: () => void
}

/**
 * The main window's keyboard layer. Nuxt UI's `defineShortcuts` listens in the
 * bubble phase, so embedded widgets (CodeMirror, xterm) consume keys before it
 * sees them; the capture-phase handler here intercepts first and also detects
 * chords ("ctrl_k ctrl_p"). Bindings are tried in table order, first match wins.
 * The bubble-phase `defineShortcuts` map is registered here too.
 */
export function useAppShortcuts(): AppShortcuts {
  const store = useAppStore()
  const chatStore = useChatStore()
  const terminalStore = useTerminalStore()
  const layoutStore = useLayoutStore()
  const previewSessionsStore = usePreviewSessionsStore()
  const settingsStore = useSettingsStore()
  const settingsNavigation = useSettingsNavigationStore()
  const contextCardsStore = useContextCardsStore()
  const codeStore = useCodeStore()
  const spacesStrip = useSpacesStrip()
  const speech = useSpeech()
  const dictation = useSpeechToText()
  const toast = useToast()
  const { openFolder } = useDialog()
  const { resolve } = useShortcuts()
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

  // WS3-22: "New widget…" and "Customize view" open a modal, so set up here.
  const widgetCreation = useWidgetCreation()

  function toggleSetting(
    key: 'preview.captureScreenshots' | 'explorer.hideIgnoredFiles' | 'widgets.devMode'
  ): void {
    settingsStore.set(key, !(settingsStore.get(key) as boolean))
  }

  // ── Chords ───────────────────────────────────────────────────────────────
  // Space-separated bindings (e.g. "ctrl_k ctrl_p"). The first key arms
  // `chordPending`; the next key fires. These actions also work when the user
  // rebinds them to a single key.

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
    // Spaces (WS35-8): single keys by default, here so a chord rebinding works too.
    // Straight to the destination, in the Hub as in a space.
    'spaces.goToHub': () => spacesStrip.toggleHub(),
    'spaces.backToLast': () => spacesStrip.backToLast(),
    'spaces.toggleStrip': () => spacesStrip.toggle(),
    // WS35-15: the space on screen, as the Spaces menu's items (no-ops in the Hub).
    'spaces.suspendSpace': () => spacesStrip.runMenuAction('spaces:suspend'),
    'spaces.closeSpace': () => spacesStrip.runMenuAction('spaces:close')
  }

  let chordPending: { firstKey: string; timeout: ReturnType<typeof setTimeout> } | null = null

  function getChordMap(): Map<string, Map<string, ShortcutAction>> {
    const map = new Map<string, Map<string, ShortcutAction>>()
    for (const action of Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]) {
      const parts = resolve(action)?.split(' ') ?? []
      if (parts.length !== 2) continue
      const [first, second] = parts as [string, string]
      if (!map.has(first)) map.set(first, new Map())
      map.get(first)!.set(second, action)
    }
    return map
  }

  /** Consume the armed chord with `secondKey`; returns whether an action ran. */
  function resolveChord(secondKey: string): boolean {
    if (!chordPending) return false
    clearTimeout(chordPending.timeout)
    const secondMap = getChordMap().get(chordPending.firstKey)
    chordPending = null
    const handler = secondMap && chordActionHandlers[secondMap.get(secondKey) as ShortcutAction]
    if (!handler) return false
    handler()
    return true
  }

  // Ctrl+W arrives as an IPC (main swallows the keydown to stop the window close),
  // so the DOM chord path never sees it. If a chord leader is pending and its
  // second key resolves to `ctrl_w`, fire that action; otherwise it's a bare
  // Ctrl+W with no bound close-tab behavior today — a no-op.
  function handleCloseTabShortcut(): void {
    resolveChord('ctrl_w')
  }

  // ── Capture-phase single keys ────────────────────────────────────────────

  function cycleEffort(step: 1 | -1): void {
    const result = chatStore.cycleEffort(step)
    toast.add({
      title: result ? `Effort: ${result.label}` : 'Selected agent has no adjustable effort',
      icon: 'i-lucide-brain'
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

  /** Gated on the matching palette command being offered in this mode (WS24-2/3). */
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

    // Editor code navigation.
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
        toast.add({ title: `Allowed ${tool}`, icon: 'i-lucide-check', color: 'success' })
        return true
      }
    ],
    [
      'chat.permission.deny',
      () => {
        const tool = chatStore.denyFocusedPermission()
        if (!tool) return false
        toast.add({ title: `Denied ${tool}`, icon: 'i-lucide-x', color: 'warning' })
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

    // Composer selection — agent picker, effort cycle, FAFO/Fresh toggles. All
    // use ctrl+alt combos, so they never collide with typing into an input.
    ['chat.agent.select', () => chatStore.requestAgentPicker(chatStore.currentConversationId)],
    ['chat.effort.increase', ifOffered('chat:effort-increase', () => cycleEffort(1))],
    ['chat.effort.decrease', ifOffered('chat:effort-decrease', () => cycleEffort(-1))],
    [
      'chat.fafo.toggle',
      ifOffered('chat:toggle-fafo', () => {
        const on = chatStore.toggleFafo()
        toast.add({
          title: on ? 'FAFO ON — next kickoff runs on the current branch, no worktree' : 'FAFO off',
          icon: 'i-lucide-bomb',
          color: on ? 'warning' : 'neutral'
        })
      })
    ],
    [
      'chat.freshMode.toggle',
      () => {
        const on = chatStore.toggleFresh()
        toast.add({
          title: on ? 'Fresh Mode ON — every send starts a new conversation' : 'Fresh Mode off',
          icon: 'i-lucide-sparkles',
          color: on ? 'primary' : 'neutral'
        })
      }
    ],
    // Push the next queued message past the running turn; free when nothing is queued.
    ['chat.queue.pushNext', () => chatStore.requestQueuePush()],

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
        if (session?.status === 'ready') window.api.previewSendCommand(session.id, 'Page.reload')
      }
    ],
    ['preview.zoomIn', () => zoomPreview('in')],
    ['preview.zoomOut', () => zoomPreview('out')],
    ['preview.zoomReset', () => zoomPreview('reset')],

    // Inspector (WS3-16), hidden with its panel like the palette commands.
    [
      'inspector.open',
      ifOffered('inspector:open', () => {
        openInspector({ view: 'table' })
      })
    ],
    [
      'inspector.inspectType',
      ifOffered('inspector:inspect-type', () => useCommandPaletteStore().open('inspector'))
    ],
    [
      'inspector.customizeView',
      ifOffered('inspector:customize-view', () => widgetCreation.customizeInspectorView())
    ],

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
        if (terminalStore.allTabs.length === 0) {
          terminalStore.openTab({ cwd: terminalStore.resolveNewTerminalCwd(), pending: true })
        } else {
          terminalStore.pendingFocusTabId = terminalStore.activeTabId
        }
      })
    ],
    ['fileExplorer.toggle', togglePanel('explorer')],
    ['fileExplorer.toggleAlt', togglePanel('explorer')],
    ['agents.toggle', togglePanel('agents')],
    ['git.toggle', togglePanel('git')],
    ['history.toggle', togglePanel('history')],
    ['prose.toggle', togglePanel('prose')],
    ['editor.toggle', togglePanel('editor')],
    ['preview.toggle', togglePanel('preview')],
    ['insights.toggle', togglePanel('insights')]
  ]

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
    const binding = eventToBinding(e)
    if (!binding) return

    // A pending chord takes the next key, whatever it is.
    if (chordPending) {
      if (resolveChord(binding)) {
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

    // Chord leader, checked after every single-key shortcut.
    if (getChordMap().has(binding)) {
      e.preventDefault()
      e.stopPropagation()
      chordPending = {
        firstKey: binding,
        timeout: setTimeout(() => {
          chordPending = null
        }, CHORD_TIMEOUT_MS)
      }
    }
  }

  // ── Bubble phase ─────────────────────────────────────────────────────────

  // After panels: Ctrl+Shift+F means the Prose navigator's search inside Prose
  // (which claims it with preventDefault), Find in Files elsewhere.
  function handleBubbleKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented) return
    const findKey = resolve('explorer.findInFiles')
    if (findKey && matchesNuxtShortcut(e, findKey)) {
      e.preventDefault()
      openFindInFiles()
    }
  }

  const BUBBLE_BINDINGS: readonly (readonly [ShortcutAction, () => void, (() => boolean)?])[] = [
    ['project.open', () => void handleOpenFolder()],
    ['project.openAlt', () => void handleOpenFolder()],
    ['preset.orchestration', () => layoutStore.applyPreset('Orchestration')],
    ['preset.minimal', () => layoutStore.applyPreset('Minimal')],
    ['preset.writing', () => layoutStore.applyPreset('Writing')],
    ['preset.designer', () => layoutStore.applyPreset('Designer')],
    ['preset.agentic', () => layoutStore.applyPreset('Agentic')],
    [
      'layout.toggleMode',
      () => void layoutStore.toggleWorkspaceMode(),
      () => layoutStore.editorModeAllowed
    ],
    ['widgets.reload', () => void useWidgetStore().reloadExternalWidgets()],
    ['widgets.openFolder', () => void useWidgetStore().openWidgetsFolder()],
    ['widgets.newWidget', () => widgetCreation.newWidget()],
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

  defineShortcuts(
    computed(() => {
      const map: Record<string, () => void> = {}
      for (const [action, run, when] of BUBBLE_BINDINGS) {
        const key = resolve(action)
        if (key && (!when || when())) map[key] = run
      }
      return map
    })
  )

  return { handleCaptureKeydown, handleBubbleKeydown, handleCloseTabShortcut }
}

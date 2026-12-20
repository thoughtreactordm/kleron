<template>
  <UContextMenu
    :items="terminalContextItems"
    class="terminal-tab relative h-full w-full min-h-0 overflow-hidden"
    :data-terminal-tab="tabId"
    :style="{ padding: termPadding + 'px' }"
  >
    <!-- Single wrapper = the ContextMenuTrigger as-child target. Reka clones this
         vnode and injects its OWN ref onto it; a template ref placed directly here
         gets merged into that clone and fails to re-resolve on incremental (added-
         tab) mount, which left every terminal after the first with a null container.
         Keep containerRef on a plain nested div Vue renders normally. -->
    <div class="relative h-full w-full min-h-0">
      <div
        ref="containerRef"
        class="h-full w-full min-h-0"
        @contextmenu="onTerminalContextMenu"
      />
      <!-- Pending overlay (WS19-14): the PTY hasn't spawned, so the cwd is still
           retargetable. Clicking anywhere here starts the shell, pinning it. -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- mouse shortcut; the Start terminal button is the keyboard control -->
      <div
        v-if="isPending"
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-default/95 cursor-pointer"
        @click="startTerminal"
      >
        <UIcon
          name="i-tabler-terminal-2"
          class="size-8 text-muted"
        />
        <div
          class="flex items-center gap-2"
          @click.stop
        >
          <span class="text-xs text-muted">Opens in</span>
          <WorkspaceRootPicker
            :roots="pendingRoots"
            :selected-path="pendingCwd"
            :label="pendingCwdLabel"
            :tooltip="pendingCwd || 'home directory'"
            variant="soft"
            content-align="center"
            @select="terminalStore.setTabCwd(props.tabId, $event)"
          />
        </div>
        <UButton
          label="Start terminal"
          icon="i-tabler-player-play"
          size="xs"
          color="primary"
          variant="soft"
          @click.stop="startTerminal"
        />
        <p class="type-micro text-muted">Click anywhere to start</p>
      </div>
      <!-- Drag-to-chat handle: appears when terminal text is selected -->
      <div
        v-if="hasSelection"
        draggable="true"
        class="terminal-drag-handle"
        @dragstart="onDragStart"
      >
        <UIcon
          name="i-tabler-grip-horizontal"
          class="text-xs"
        />
        <span class="text-xs">Drag to chat</span>
      </div>
    </div>
  </UContextMenu>
</template>

<script lang="ts">
/** One GPU-failure toast until the user turns the setting off. Shared by every tab. */
let gpuFailureNotified = false
</script>

<script setup lang="ts">
import { isWindows } from '@shared/platform'
import { ref, watch, watchEffect, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useChecksStore } from '@renderer/stores/checks'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import {
  currentXtermTheme,
  registerTerminal,
  unregisterTerminal
} from '@renderer/composables/useThemeSync'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { copyToClipboard, readFromClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import WorkspaceRootPicker from './shared/WorkspaceRootPicker.vue'
import type { ContextMenuItem } from '@nuxt/ui'

import '@xterm/xterm/css/xterm.css'

const props = defineProps<{
  tabId: string
}>()

const terminalStore = useTerminalStore()
const settingsStore = useSettingsStore()
const appStore = useAppStore()
const workspaceStore = useWorkspaceStore()
const contextCardsStore = useContextCardsStore()
const containerRef = ref<HTMLElement | null>(null)
const hasSelection = ref(false)

// ── Pending state (WS19-14): a not-yet-spawned terminal, cwd still retargetable
const currentTab = computed(() => terminalStore.allTabs.find((t) => t.id === props.tabId) ?? null)
const isPending = computed(() => currentTab.value?.status === 'pending')
const pendingCwd = computed(() => currentTab.value?.cwd ?? '')
const pendingCwdLabel = computed(() => {
  const p = pendingCwd.value
  return p
    ? p
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() || p
    : 'home'
})
const pendingRoots = computed(() => workspaceStore.displayRoots)
function startTerminal(): void {
  terminalStore.startTab(props.tabId)
}

// Reactive padding for the CSS wrapper (triggers fit via ResizeObserver when it changes)
const termPadding = computed(() => settingsStore.get('terminal.padding') as number)

/** The grid's veil (spec-hub H21); outside a grid (a popout) nothing veils it. */
const gridVeiled = useSpaceGrid()?.veiled ?? ref(false)

/** The tab v-show actually paints: the active tab of its pane. Hidden tabs stay mounted. */
const shownInPane = computed(() => {
  for (const group of terminalStore.groups) {
    for (const pane of group.panes) {
      if (pane.activeTabId === props.tabId) return true
    }
  }
  return false
})

// Sanity-check bounds for FitAddon output. xterm + FitAddon will happily
// compute pathologically small dimensions when the container is mid-transition
// (zero/partial size), and the resulting (cols≈9, rows≈2) gets pushed to the
// PTY, which then wraps every line to ~9 chars until the next real resize.
// Reject anything below these bounds and wait for the next fit cycle.
const MIN_FIT_COLS = 20
const MIN_FIT_ROWS = 5

let term: Terminal | null = null
let fitAddon: FitAddon | null = null
let dataUnsub: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let focusWatcherStop: (() => void) | null = null
let settingsWatcherStop: (() => void) | null = null
let activeTabWatcherStop: (() => void) | null = null
let panelOpenWatcherStop: (() => void) | null = null
let startWatcherStop: (() => void) | null = null
let selectionChangeDisposable: { dispose: () => void } | null = null
let resizeThrottleTimer: ReturnType<typeof setTimeout> | null = null
let lastSentCols = 0
let lastSentRows = 0
let webglAddon: WebglAddon | null = null
let webglGaveUp = false
let webglAttaching = false

function containerHasSize(): boolean {
  const el = containerRef.value
  if (!el) return false
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function detachWebgl(): void {
  const addon = webglAddon
  webglAddon = null
  if (!addon) return
  try {
    addon.dispose()
  } catch {
    // Context loss can dispose the renderer before we do.
  }
}

function notifyGpuFailure(kind: 'start' | 'lost', error?: unknown): void {
  if (gpuFailureNotified) return
  gpuFailureNotified = true
  const turnOff = (): void => {
    useSettingsStore().set('terminal.gpuAcceleration', false)
  }
  if (kind === 'start') {
    notifyError({
      title: "Couldn't turn on terminal GPU rendering",
      error,
      description: 'WebGL2 is not available, so this terminal is using the standard renderer.',
      actions: [{ label: 'Turn off', onClick: turnOff }]
    })
    return
  }
  notifyError({
    title: 'Terminal GPU rendering stopped',
    description:
      'The graphics context was lost, so this terminal is using the standard renderer. Turn GPU rendering off and on to try again.',
    actions: [{ label: 'Turn off', onClick: turnOff }]
  })
}

/**
 * Attach the WebGL renderer only while this tab is visible and the setting is on.
 * Each attachment holds a WebGL2 context, and Chromium drops the oldest once it
 * has too many — hidden tabs (display:none, still mounted) must not keep one.
 * Disposing the addon hands drawing back to xterm's DOM renderer.
 */
function syncWebgl(): void {
  const enabled = settingsStore.get('terminal.gpuAcceleration')
  if (!enabled) {
    webglGaveUp = false
    gpuFailureNotified = false
    detachWebgl()
    return
  }
  if (!term || !shownInPane.value || gridVeiled.value || !containerHasSize() || webglGaveUp) {
    detachWebgl()
    return
  }
  if (webglAddon || webglAttaching) return

  webglAttaching = true
  let addon: WebglAddon | null = null
  try {
    addon = new WebglAddon()
    webglAddon = addon
    addon.onContextLoss(() => {
      if (webglAddon !== addon) return
      detachWebgl()
      webglGaveUp = true
      notifyGpuFailure('lost')
    })
    term.loadAddon(addon)
  } catch (error) {
    if (webglAddon === addon) webglAddon = null
    try {
      addon?.dispose()
    } catch {
      // activate threw before the addon finished registering
    }
    webglGaveUp = true
    notifyGpuFailure('start', error)
  } finally {
    webglAttaching = false
  }
}

function fit(): void {
  if (!fitAddon || !term || !containerRef.value) return
  // Bail if the container hasn't laid out yet — fit() against a zero-size
  // element produces garbage dimensions that get committed to the PTY.
  // A hidden tab also reports 0×0; drop its WebGL context so it is not one of
  // the page's limited contexts.
  const rect = containerRef.value.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    detachWebgl()
    return
  }
  try {
    fitAddon.fit()
  } catch {
    // fit can throw if container has zero size
    return
  }
  syncWebgl()
  const { cols, rows } = term
  if (cols < MIN_FIT_COLS || rows < MIN_FIT_ROWS) return
  if (cols === lastSentCols && rows === lastSentRows) return
  lastSentCols = cols
  lastSentRows = rows
  // A log tab has no PTY to tell (K27).
  if (!currentTab.value?.log) window.api.terminalResize({ id: props.tabId, cols, rows })
}

function throttledFit(): void {
  if (resizeThrottleTimer) return
  resizeThrottleTimer = setTimeout(() => {
    resizeThrottleTimer = null
    fit()
  }, 100)
}

// Retry fit until the container has a real size. New tabs and panel-open
// transitions can mount the component before flexbox has assigned dimensions;
// a single rAF isn't always enough. Caps at ~30 frames (~500ms) to avoid
// unbounded retries on permanently-hidden tabs.
function fitWhenReady(attempts = 0): void {
  if (!term || !containerRef.value) return
  const rect = containerRef.value.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    fit()
    return
  }
  if (attempts > 30) return
  requestAnimationFrame(() => fitWhenReady(attempts + 1))
}

// Build and attach the xterm instance + all its listeners. Deferred for a
// pending tab (WS19-14) until its shell starts, so a not-yet-spawned terminal
// shows the retarget placeholder instead of a live prompt.
function initXterm(): void {
  const tab = terminalStore.allTabs.find((t) => t.id === props.tabId)
  if (!tab || !containerRef.value || term) return

  // windowsPty enables xterm's ConPTY-aware reflow heuristics. Without it,
  // ConPTY's CUP-based redraws are misinterpreted as raw cursor moves, which
  // produces the "input shifted left / overlapping prompt prefix" class of
  // bug under PowerShell + PSReadLine. Build number is sourced from the
  // preload at module init.
  term = new Terminal({
    cursorBlink: settingsStore.get('terminal.cursorBlink'),
    cursorStyle: settingsStore.get('terminal.cursorStyle'),
    fontSize: settingsStore.get('terminal.fontSize'),
    fontFamily: settingsStore.get('terminal.fontFamily'),
    scrollback: settingsStore.get('terminal.scrollback'),
    allowProposedApi: true,
    // A check run's log (K27): read-only, and its text has bare \n line ends.
    ...(tab.log && { disableStdin: true, convertEol: true, cursorInactiveStyle: 'none' as const }),
    ...(isWindows() && {
      windowsPty: {
        backend: 'conpty' as const,
        buildNumber: window.api.windowsBuild
      }
    }),
    theme: currentXtermTheme()
  })

  fitAddon = new FitAddon()
  term.loadAddon(fitAddon)

  term.open(containerRef.value)
  registerTerminal(props.tabId, term, () => fitWhenReady())
  fitWhenReady()

  // Watch terminal settings and apply to xterm at runtime. Also re-registers
  // the custom key handler so shiftEnterNewline changes take effect immediately.
  // watchEffect re-runs whenever any accessed settingsStore reactive dep changes.
  const localTerm = term
  const localTabId = props.tabId
  settingsWatcherStop = watchEffect(() => {
    localTerm.options.fontFamily = settingsStore.get('terminal.fontFamily')
    localTerm.options.fontSize = settingsStore.get('terminal.fontSize')
    localTerm.options.cursorBlink = settingsStore.get('terminal.cursorBlink')
    localTerm.options.cursorStyle = settingsStore.get('terminal.cursorStyle')
    localTerm.options.scrollback = settingsStore.get('terminal.scrollback')

    const shiftEnter = settingsStore.get('terminal.shiftEnterNewline')
    localTerm.attachCustomKeyEventHandler((event) => {
      if (shiftEnter && event.type === 'keydown' && event.key === 'Enter' && event.shiftKey) {
        window.api.terminalInput({ id: localTabId, data: '\x1b[13;2~' })
        return false
      }
      if (event.type === 'keydown' && event.key === '.' && event.ctrlKey && event.shiftKey) {
        pinSelectionToChat()
        return false
      }
      return true
    })
  })

  // copyOnSelect: copy selection to clipboard when enabled.
  // Also drives the drag-to-chat handle visibility.
  selectionChangeDisposable = localTerm.onSelectionChange(() => {
    const sel = localTerm.getSelection()
    hasSelection.value = sel.length > 0
    if (settingsStore.get('terminal.copyOnSelect')) {
      if (sel) void copyToClipboard(sel)
    }
  })

  // Focus when pendingFocusTabId matches this tab. immediate: true handles new
  // tabs spawned via keyboard shortcut (App.vue calls openTab directly, bypassing
  // TerminalPanel's setTimeout path). The watcher also covers panel re-open with
  // existing tabs. For button-spawned tabs, TerminalPanel's setTimeout(0) fires
  // later and wins over the nextTick here, defeating Reka's ARIA focus steal.
  focusWatcherStop = watch(
    () => terminalStore.pendingFocusTabId,
    (id) => {
      if (id === props.tabId && term) {
        nextTick(() => {
          term?.focus()
          terminalStore.pendingFocusTabId = null
        })
      }
    },
    { immediate: true }
  )

  // Fit-on-show: re-fit when this tab becomes active (activeTabId is the compat getter after pane refactor)
  activeTabWatcherStop = watch(
    () => terminalStore.activeTabId,
    (newId) => {
      if (newId === props.tabId) {
        nextTick(() => fitWhenReady())
      }
    }
  )

  // Fit-on-show: re-fit when the terminal panel is opened
  panelOpenWatcherStop = watch(
    () => appStore.isTerminalPanelOpen,
    (isOpen) => {
      if (isOpen && terminalStore.activeTabId === props.tabId) {
        nextTick(() => fitWhenReady())
      }
    }
  )

  if (tab.log) {
    // No PTY: the check run's log, appended as it grows. No cursor to show.
    term.write('\x1b[?25l')
    dataUnsub = useChecksStore().followLog(tab.log.pmRoot, tab.log.runId, {
      write: (text) => localTerm.write(text),
      reset: () => {
        localTerm.reset()
        localTerm.write('\x1b[?25l')
      }
    })
  } else {
    term.onData((data) => {
      window.api.terminalInput({ id: props.tabId, data })
    })

    if (tab.outputBuffer) {
      term.write(tab.outputBuffer)
    }

    dataUnsub = window.api.onTerminalData((payload) => {
      if (payload.id !== props.tabId || !term) return
      term.write(payload.data)
    })
  }

  resizeObserver = new ResizeObserver(() => throttledFit())
  resizeObserver.observe(containerRef.value)
}

const stopGpuSettingWatch = watch(
  () => settingsStore.get('terminal.gpuAcceleration'),
  () => syncWebgl()
)

const stopShownWatch = watch(shownInPane, (shown) => {
  if (!term) return
  if (!shown) {
    detachWebgl()
    return
  }
  nextTick(() => fitWhenReady())
})

// A grid that is hidden, behind the Hub or mid-switch gives its WebGL2
// contexts back. Sync, so the context goes before the hidden grid's freeze
// would hold this watcher; showing it again re-fits, which reattaches.
const stopVeilWatch = watch(
  gridVeiled,
  (veiled) => {
    if (!term) return
    if (veiled) {
      detachWebgl()
      return
    }
    nextTick(() => fitWhenReady())
  },
  { flush: 'sync' }
)

onMounted(() => {
  // A pending tab has no PTY yet — hold xterm init until its shell starts, then
  // build it and tear down the watcher (WS19-14).
  if (isPending.value) {
    startWatcherStop = watch(isPending, (pending) => {
      if (!pending) {
        startWatcherStop?.()
        startWatcherStop = null
        nextTick(initXterm)
      }
    })
    return
  }
  initXterm()
})

onUnmounted(() => {
  if (resizeThrottleTimer) clearTimeout(resizeThrottleTimer)
  stopGpuSettingWatch()
  stopShownWatch()
  stopVeilWatch()
  startWatcherStop?.()
  focusWatcherStop?.()
  settingsWatcherStop?.()
  activeTabWatcherStop?.()
  panelOpenWatcherStop?.()
  selectionChangeDisposable?.dispose()
  dataUnsub?.()
  resizeObserver?.disconnect()
  unregisterTerminal(props.tabId)
  detachWebgl()
  term?.dispose()
  term = null
  fitAddon = null
})

defineExpose({ focus: () => term?.focus() })

/** The selected output as a context card; null with nothing selected. */
function selectionCard(): ContextCard | null {
  const selectedText = term?.getSelection()
  if (!selectedText) return null

  const tab = terminalStore.allTabs.find((t) => t.id === props.tabId)
  const title = tab?.title || 'Terminal'
  const summary = selectedText.length > 80 ? selectedText.slice(0, 80) + '...' : selectedText

  return {
    id: crypto.randomUUID(),
    type: 'terminal-output',
    title,
    summary,
    content: selectedText,
    source: {
      panelId: 'terminal',
      metadata: { tabId: props.tabId }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

function pinSelectionToChat(): void {
  const card = selectionCard()
  if (card) contextCardsStore.add(card)
}

// Settings → Terminal → Right-Click Paste: right-click pastes instead of opening
// the menu. Stopping the event here keeps it from reaching the UContextMenu
// trigger; Shift+right-click still opens the menu.
function onTerminalContextMenu(event: MouseEvent): void {
  if (currentTab.value?.log) return
  if (!settingsStore.get('terminal.rightClickPaste') || event.shiftKey) return
  event.preventDefault()
  event.stopPropagation()
  void pasteFromClipboard()
}

async function pasteFromClipboard(): Promise<void> {
  const text = await readFromClipboard()
  if (text) window.api.terminalInput({ id: props.tabId, data: text })
}

const terminalContextItems = computed<ContextMenuItem[][]>(() => {
  const items: ContextMenuItem[][] = []
  if (hasSelection.value) {
    items.push([
      {
        label: 'Pin to Chat',
        icon: 'i-tabler-pin',
        onSelect: pinSelectionToChat
      },
      {
        label: 'Copy',
        icon: 'i-tabler-copy',
        onSelect: () => {
          const sel = term?.getSelection()
          if (sel) void copyToClipboard(sel)
        }
      }
    ])
  }
  // A log tab is read-only (K27): nothing to paste into.
  if (currentTab.value?.log) return items
  items.push([
    {
      label: 'Paste',
      icon: 'i-tabler-clipboard-text',
      onSelect: pasteFromClipboard
    }
  ])
  return items
})

function onDragStart(e: DragEvent): void {
  if (!e.dataTransfer) return
  const card = selectionCard()
  if (!card) return

  e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  e.dataTransfer.setData('text/plain', card.content as string)
  e.dataTransfer.effectAllowed = 'copy'
}
</script>

<style scoped>
.terminal-drag-handle {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 50;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 9999px;
  background: color-mix(in srgb, var(--ui-bg-elevated) 80%, transparent);
  backdrop-filter: blur(4px);
  color: var(--ui-text-muted);
  cursor: grab;
  user-select: none;
  transition: opacity 0.15s ease;
}

.terminal-drag-handle:active {
  cursor: grabbing;
}
</style>

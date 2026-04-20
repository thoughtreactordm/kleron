<template>
  <div
    class="terminal-tab h-full w-full min-h-0 overflow-hidden"
    :data-terminal-tab="tabId"
    :style="{ padding: termPadding + 'px' }"
  >
    <div
      ref="containerRef"
      class="h-full w-full min-h-0"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, watchEffect, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { Terminal } from 'xterm'
import { FitAddon } from '@xterm/addon-fit'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import {
  buildXtermTheme,
  registerTerminal,
  unregisterTerminal
} from '@renderer/composables/useThemeSync'

import 'xterm/css/xterm.css'

const props = defineProps<{
  tabId: string
}>()

const terminalStore = useTerminalStore()
const settingsStore = useSettingsStore()
const appStore = useAppStore()
const containerRef = ref<HTMLElement | null>(null)

// Reactive padding for the CSS wrapper (triggers fit via ResizeObserver when it changes)
const termPadding = computed(() => settingsStore.get('terminal.padding') as number)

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
let contextMenuHandler: ((e: MouseEvent) => void) | null = null
let selectionChangeDisposable: { dispose: () => void } | null = null
let resizeThrottleTimer: ReturnType<typeof setTimeout> | null = null
let lastSentCols = 0
let lastSentRows = 0

function fit(): void {
  if (!fitAddon || !term || !containerRef.value) return
  // Bail if the container hasn't laid out yet — fit() against a zero-size
  // element produces garbage dimensions that get committed to the PTY.
  const rect = containerRef.value.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  try {
    fitAddon.fit()
  } catch {
    // fit can throw if container has zero size
    return
  }
  const { cols, rows } = term
  if (cols < MIN_FIT_COLS || rows < MIN_FIT_ROWS) return
  if (cols === lastSentCols && rows === lastSentRows) return
  lastSentCols = cols
  lastSentRows = rows
  window.api.terminalResize({ id: props.tabId, cols, rows })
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

onMounted(() => {
  const tab = terminalStore.allTabs.find((t) => t.id === props.tabId)
  if (!tab || !containerRef.value) return

  // windowsPty enables xterm's ConPTY-aware reflow heuristics. Without it,
  // ConPTY's CUP-based redraws are misinterpreted as raw cursor moves, which
  // produces the "input shifted left / overlapping prompt prefix" class of
  // bug under PowerShell + PSReadLine. Build number is sourced from the
  // preload at module init.
  const isWindows = window.api.platform === 'win32'
  term = new Terminal({
    cursorBlink: settingsStore.get('terminal.cursorBlink'),
    cursorStyle: settingsStore.get('terminal.cursorStyle'),
    fontSize: settingsStore.get('terminal.fontSize'),
    fontFamily: settingsStore.get('terminal.fontFamily'),
    scrollback: settingsStore.get('terminal.scrollback'),
    allowProposedApi: true,
    ...(isWindows && {
      windowsPty: {
        backend: 'conpty' as const,
        buildNumber: window.api.windowsBuild
      }
    }),
    theme: buildXtermTheme(
      settingsStore.get('appearance.terminalAnsiPalette'),
      settingsStore.get('appearance.neutralColor'),
      settingsStore.get('appearance.primaryColor'),
      settingsStore.get('appearance.oledMode') && !settingsStore.get('appearance.dimMode'),
      settingsStore.get('appearance.dimMode')
    )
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
      return true
    })
  })

  // copyOnSelect: copy selection to clipboard when enabled.
  selectionChangeDisposable = localTerm.onSelectionChange(() => {
    if (settingsStore.get('terminal.copyOnSelect')) {
      const sel = localTerm.getSelection()
      if (sel) navigator.clipboard.writeText(sel).catch(() => undefined)
    }
  })

  // rightClickPaste: paste clipboard text into terminal on right-click.
  contextMenuHandler = (e: MouseEvent) => {
    if (!settingsStore.get('terminal.rightClickPaste')) return
    e.preventDefault()
    navigator.clipboard
      .readText()
      .then((text) => {
        if (text) window.api.terminalInput({ id: props.tabId, data: text })
      })
      .catch(() => undefined)
  }
  containerRef.value.addEventListener('contextmenu', contextMenuHandler)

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

  resizeObserver = new ResizeObserver(() => throttledFit())
  resizeObserver.observe(containerRef.value)
})

onUnmounted(() => {
  if (resizeThrottleTimer) clearTimeout(resizeThrottleTimer)
  focusWatcherStop?.()
  settingsWatcherStop?.()
  activeTabWatcherStop?.()
  panelOpenWatcherStop?.()
  selectionChangeDisposable?.dispose()
  if (contextMenuHandler && containerRef.value) {
    containerRef.value.removeEventListener('contextmenu', contextMenuHandler)
  }
  dataUnsub?.()
  resizeObserver?.disconnect()
  unregisterTerminal(props.tabId)
  term?.dispose()
  term = null
  fitAddon = null
})

defineExpose({ focus: () => term?.focus() })
</script>

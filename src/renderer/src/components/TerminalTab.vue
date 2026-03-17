<template>
  <div
    ref="containerRef"
    class="terminal-tab h-full w-full min-h-0 overflow-hidden"
    :data-terminal-tab="tabId"
  />
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { Terminal } from 'xterm'
import { FitAddon } from '@xterm/addon-fit'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useSettingsStore } from '@renderer/stores/settings'

import 'xterm/css/xterm.css'

const props = defineProps<{
  tabId: string
}>()

const terminalStore = useTerminalStore()
const settingsStore = useSettingsStore()
const containerRef = ref<HTMLElement | null>(null)

let term: Terminal | null = null
let fitAddon: FitAddon | null = null
let dataUnsub: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let focusWatcherStop: (() => void) | null = null

function fit(): void {
  if (fitAddon && term) {
    try {
      fitAddon.fit()
      const { cols, rows } = term
      window.api.terminalResize({ id: props.tabId, cols, rows })
    } catch {
      // fit can throw if container has zero size
    }
  }
}

onMounted(() => {
  const tab = terminalStore.tabs.find((t) => t.id === props.tabId)
  if (!tab || !containerRef.value) return

  term = new Terminal({
    cursorBlink: true,
    fontSize: settingsStore.get('editor.fontSize'),
    fontFamily: settingsStore.get('editor.fontFamily'),
    theme: {
      background: 'var(--color-elevated, #1a1a1a)',
      foreground: 'var(--color-default, #e5e5e5)',
      cursor: 'var(--color-primary, #6366f1)',
      cursorAccent: 'var(--color-elevated, #1a1a1a)'
    }
  })

  fitAddon = new FitAddon()
  term.loadAddon(fitAddon)

  term.open(containerRef.value)
  fit()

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

  resizeObserver = new ResizeObserver(() => fit())
  resizeObserver.observe(containerRef.value)
})

onUnmounted(() => {
  focusWatcherStop?.()
  dataUnsub?.()
  resizeObserver?.disconnect()
  term?.dispose()
  term = null
  fitAddon = null
})

defineExpose({ focus: () => term?.focus() })
</script>

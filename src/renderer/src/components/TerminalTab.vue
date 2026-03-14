<template>
  <div
    ref="containerRef"
    class="terminal-tab h-full w-full min-h-0 overflow-hidden"
    :data-terminal-tab="tabId"
  />
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { Terminal } from 'xterm'
import { FitAddon } from '@xterm/addon-fit'
import { useTerminalStore } from '@renderer/stores/terminal'

import 'xterm/css/xterm.css'

const props = defineProps<{
  tabId: string
}>()

const terminalStore = useTerminalStore()
const containerRef = ref<HTMLElement | null>(null)

let term: Terminal | null = null
let fitAddon: FitAddon | null = null
let dataUnsub: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null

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
    fontSize: 13,
    fontFamily: '"Space Mono", monospace',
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
  dataUnsub?.()
  resizeObserver?.disconnect()
  term?.dispose()
  term = null
  fitAddon = null
})
</script>

<template>
  <div class="flex flex-col h-full overflow-hidden bg-elevated font-mono text-sm">
    <!-- Panel header with tabs and controls -->
    <div class="flex items-center justify-between border-b border-default px-2 shrink-0">
      <!-- Tab strip -->
      <div class="flex items-center gap-0.5 min-w-0 flex-1">
        <button
          v-for="tab in terminalStore.tabs"
          :key="tab.id"
          type="button"
          class="flex items-center gap-1.5 px-3 py-1.5 text-xs border-b-2 min-w-0 max-w-32 shrink-0 transition-colors"
          :class="
            tab.id === terminalStore.activeTabId
              ? 'border-primary text-default bg-elevated'
              : 'border-transparent text-muted hover:text-default hover:bg-muted/50'
          "
          @click="terminalStore.setActive(tab.id)"
        >
          <span class="truncate">{{ tab.title }}</span>
          <span
            v-if="tab.status === 'exited'"
            class="shrink-0 text-[10px] px-1 rounded bg-muted text-muted"
            :title="`Exit code: ${tab.exitCode ?? '?'}`"
          >
            {{ tab.exitCode ?? '?' }}
          </span>
          <UButton
            icon="i-lucide-x"
            size="2xs"
            variant="ghost"
            color="neutral"
            class="shrink-0 -mr-1"
            title="Close tab"
            @click.stop="terminalStore.closeTab(tab.id)"
          />
        </button>
      </div>

      <!-- Controls -->
      <div class="flex items-center gap-1 shrink-0">
        <UButton
          icon="i-lucide-plus"
          size="xs"
          variant="ghost"
          color="neutral"
          title="New terminal"
          @click="handleNewTerminal"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Close panel"
          @click="appStore.toggleTerminalPanel()"
        />
      </div>
    </div>

    <!-- Terminal body: show active tab or placeholder -->
    <div class="flex-1 min-h-0 flex flex-col relative">
      <template v-for="tab in terminalStore.tabs" :key="tab.id">
        <div
          v-show="tab.id === terminalStore.activeTabId"
          class="absolute inset-0 w-full h-full"
          :class="{ 'opacity-60': tab.status === 'exited' }"
        >
          <TerminalTab :tab-id="tab.id" />
        </div>
      </template>
      <div
        v-if="terminalStore.tabs.length === 0"
        class="flex-1 flex items-center justify-center text-muted"
      >
        <div class="text-center">
          <UIcon name="i-lucide-terminal" class="size-8 mx-auto mb-2 text-neutral-600" />
          <p class="text-xs">Click + to open a new terminal</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAppStore } from '@renderer/stores/app'
import { useTerminalStore } from '@renderer/stores/terminal'
import TerminalTab from './TerminalTab.vue'

const appStore = useAppStore()
const terminalStore = useTerminalStore()

function handleNewTerminal(): void {
  // Main process falls back to process.cwd() when cwd is empty
  const cwd = appStore.currentProject?.path ?? ''
  terminalStore.openTab({ cwd })
}
</script>
